# Run the local applications

You need Node 24 and pnpm 12.23.0. Run these commands from the repository root.
Install the locked dependencies first:

```sh
pnpm install --frozen-lockfile
```

Each build includes its shared dependencies without building sibling applications.
The gateway, Agent Host and Telegram builds include the shared probe and process
storage packages in a single `dist/index.mjs` per application. Run these bundles
with Node 24; they need no installed workspace packages. Gateway Admin builds
separately and has no process storage dependency.

To verify changes from the repository root, run source tests before building,
then check the generated bundles:

```sh
pnpm check
pnpm test
pnpm build
pnpm test:storage-bundles
```

The default tests use actual sources and work without generated output. The
separate bundle suite requires all three Node application builds and fails if
any output is missing. It runs copied bundles outside the workspace to verify
commands, gateway lifecycle and diagnostic compatibility.

## Gateway probes

Build and start the gateway:

```sh
pnpm --filter '@agent-gateway/gateway...' run build
pnpm --filter '@agent-gateway/gateway' run start
```

It listens on port 8080. In another terminal, read its two probes:

```sh
curl --fail http://127.0.0.1:8080/healthz
curl --fail http://127.0.0.1:8080/revision
```

The first response is exactly `ok`; the second is the full lowercase Git revision
baked into the build. Neither response ends with a newline. Other routes return 404. Runtime environment overrides do not change the port or revision.
Press Ctrl+C to stop the gateway.

Without `--state-dir`, the gateway stays diskless, even if you have initialized
a store. To use storage, initialize it explicitly and pass its directory at
startup as shown below.

The [Telegram commands](reference.md#telegram-commands) remain planned.

## Initialize separate local stores

The gateway, Agent Host and Telegram each have their own store. These stores
currently contain storage metadata only, not conversations, agent sessions or
Telegram messages. Storage commands need no credentials or network access.
Build the three applications using the build commands on this page first.

Use Linux with readable `/proc/locks` and the same host and lock visibility as
every process using the store. Stop all users of a directory before inspection
or reopening it, and keep them stopped throughout the operation. Lock checks
cannot prevent another process from acquiring a lock afterward.

Choose an existing protected parent on persistent local storage. Replace the
fictional path below with its canonical absolute path, without symlink
components or a trailing slash. For this example, a parent you own with mode
`0700` and read, write and traversal access is recommended, not universally
required. Initialization needs the parent readable to flush its directory
entry. All ancestors must be trusted and traversable.
See [storage location requirements](reference.md#storage-location-requirements)
for exact protections and limits.

```sh
state_parent=/home/example/private-process-state
```

Use three distinct, initially absent child directories. In the same shell,
inspect them before initialization:

```sh
pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/agent-host' run start storage status --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/telegram' run start storage status --state-dir "$state_parent/telegram"
```

Each command should exit `1` and print `<role>: storage missing` to stderr,
using `gateway`, `agent-host` or `telegram` for `<role>`. Nothing is created.
Run these expected failures individually if your shell stops on nonzero exits.
If you see a different result, resolve it before initializing.

Initialize each store, then inspect it:

```sh
pnpm --filter '@agent-gateway/gateway' run start storage init --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/agent-host' run start storage init --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/agent-host' run start storage status --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/telegram' run start storage init --state-dir "$state_parent/telegram"
pnpm --filter '@agent-gateway/telegram' run start storage status --state-dir "$state_parent/telegram"
```

Successful init exits `0` and prints `<role>: storage initialized` only after
committing metadata and closing the store. It creates a `0700` directory with
`state.sqlite` and any required SQLite sidecars protected with mode `0600`.
Initialization checks available capacity before creating the database and again
after committing metadata and flushing the state directory. The latter check
includes the actual database and WAL sizes, so the preliminary 64 MiB minimum
alone is insufficient. Existing writable opens repeat the post-commit check.
These are point-in-time checks, not space reservations or guarantees of later
inspection or writes. A late capacity failure can leave committed metadata;
restore space and follow the recovery procedure before retrying.
Successful status exits `0` and prints one JSON line, for example:

```text
{"role":"gateway","schemaVersion":1,"journalMode":"wal","validation":"valid"}
```

The other stores report their own role. The `wal` journal mode uses a write-ahead
log (WAL). Status validates metadata without changing the original database or
sidecars, but uses temporary private inspection space inside the state directory.
It does not prove that writes will succeed or that the original is free of
conflicting locks. See [storage command results](reference.md#storage-command-results)
for errors and exit codes.

## Start the gateway with storage

Stop any gateway already using port 8080. With the gateway store initialized,
run this in the shell where you set `state_parent`:

```sh
pnpm --filter '@agent-gateway/gateway' run start --state-dir "$state_parent/gateway"
```

The gateway validates and opens the existing store for writing before listening.
Missing, busy, invalid or unwritable storage prints `gateway: storage unavailable`
and exits `1` without listening. Startup never initializes a missing store.
There is no diskless fallback for a failed configured start.

Use the [same probes](#gateway-probes) in another terminal. Their responses and
port remain unchanged. Ctrl+C or SIGTERM stops the listener and closes storage;
a cleanup failure prints `gateway: storage cleanup failed` and exits `1`.
Stop the gateway before running storage status again.

## Recover after a storage failure

An error or missing success acknowledgement does not prove that a write is
absent: a commit may have completed before you received the response. A write
or sync failure retires the affected handle. Follow these steps before retrying:

1. Stop the gateway and every other reader or writer of its directory, including
   automatic restarts. Keep them stopped until the final restart below. A
   successful status result or `/proc/locks` check alone does not ensure this.

2. Preserve the whole stopped directory, including `state.sqlite` and every
   sidecar present. Using the protected `state_parent` from above, create a new
   private destination and copy into it:

   ```sh
   mkdir -m 700 -- "$state_parent/gateway-recovery-01" &&
     cp -a -- "$state_parent/gateway" "$state_parent/gateway-recovery-01/gateway"
   ```

   The destination must not already exist. If either command fails, stop; use a
   new destination for another attempt, never overwrite a previous copy. Confirm
   the copy completed before changing the original. Copying is coherent only
   while all users remain stopped. A copy on the same disk does not protect
   against losing that disk.

3. Resolve the cause: restore free space or storage availability, stop remaining
   users, or restore the documented ownership and permissions on your known
   store. Inspection requires user-available space of at least four times the
   database-plus-WAL size, rounded to filesystem blocks, plus 64 MiB of headroom.
   Allow additional space for the preserved copy. The five-second deadline and
   sparse WAL checks apply to the temporary inspection copy, not to the manual
   backup in step 2. See the [inspection limits](reference.md#storage-location-requirements).
   Never delete WAL files to free space or force recovery. If copying failed
   because of an I/O fault, preserve the original and address the storage fault
   before retrying.

4. Inspect the original afresh:

   ```sh
   pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
   ```

   Require exit `0`, then compare the reported role, schema version `1`, journal
   mode `wal` and validation `valid` with the store's known state. If status
   reports missing or unavailable, stop instead of initializing. The CLI exposes
   neither identity nor generation, so valid status does not prove a particular
   write committed. If its outcome matters and remains unknown, keep the copy
   and investigate separately before retrying.

   Only after you manually confirm that the comparison and any needed
   investigation support proceeding, reopen the validated same-role store with
   `init`, then inspect again:

   ```sh
   pnpm --filter '@agent-gateway/gateway' run start storage init --state-dir "$state_parent/gateway" &&
     pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
   ```

   Each command must exit `0`. Here `init` validates writable use of an existing
   supported store, commits a storage metadata update and closes; it preserves
   identity and schema. It is not a repair or reset command. Corruption,
   incompatible schema, another role's store or ambiguous leftovers from
   interrupted init require a known-good coherent backup or separate recovery
   work. Never overwrite the original, reinitialize incompatible state or edit
   its schema.

5. After all three commands succeed, restart with the configured command:

   ```sh
   pnpm --filter '@agent-gateway/gateway' run start --state-dir "$state_parent/gateway"
   ```

   Check the [gateway probes](#gateway-probes) in another terminal. Keep the
   preserved copy until recovery is resolved. For Agent Host or Telegram, use
   that role's commands and its own directory; their default commands remain
   one-shot diagnostics.

Writers verify SQLite WAL mode and `synchronous=FULL` before committing.
Durability depends on persistent local storage whose filesystem and hardware
honor flushes. File protection checks do not establish that behavior. Process
termination recovery does not promise survival of a physical crash, power loss
or disk loss; maintain coherent backups on independent storage when needed.

## Agent Host and Telegram diagnostics

These are one-shot diagnostic scaffolds. Agent execution and Telegram polling
are not implemented. You need no credentials or gateway for the default and
help commands; both print usage and exit `0` without network requests or storage
access, even after you initialize stores. Explicit probe checks also remain
storage-free.

```sh
pnpm --filter '@agent-gateway/agent-host...' run build
pnpm --filter '@agent-gateway/agent-host' run start
pnpm --filter '@agent-gateway/agent-host' run start --help
pnpm --filter '@agent-gateway/telegram...' run build
pnpm --filter '@agent-gateway/telegram' run start
pnpm --filter '@agent-gateway/telegram' run start --help
```

With the gateway running, explicitly check both probes:

```sh
pnpm --filter '@agent-gateway/agent-host' run start check --gateway http://127.0.0.1:8080
pnpm --filter '@agent-gateway/telegram' run start check --gateway http://127.0.0.1:8080
```

Success prints the application identity and full gateway revision and exits zero.
Use a bare HTTP(S) origin with an optional trailing slash. Credentials, other
paths, queries, fragments and whitespace are rejected before any request.
Missing, duplicate and unknown arguments also fail.

A check sends only `GET /healthz` and `GET /revision`, in order, without retries
or redirects. Both responses must have status 200 and exact probe bodies. Each
body is limited to 1 KiB. One five-second deadline covers connection, headers
and complete body reads for both probes; process startup is separate.

For example, this check exits nonzero when no listener exists on port 1:

```sh
pnpm --filter '@agent-gateway/agent-host' run start check --gateway http://127.0.0.1:1
```

A failed check reports a transport, deadline, status or body error. Confirm the
origin and restart the gateway if needed, then repeat the successful check above.

## Standalone admin entry

Gateway Admin is a nonprivileged local scaffold. Administration is not implemented.
It requires no credentials and makes no gateway or provider requests. You can
use it with all other applications stopped.

For development:

```sh
pnpm --filter '@agent-gateway/gateway-admin' run dev
```

Open `http://127.0.0.1:5173`. To preview a production build, stop development with
Ctrl+C, then run:

```sh
pnpm --filter '@agent-gateway/gateway-admin...' run build
pnpm --filter '@agent-gateway/gateway-admin' run start
```

Open `http://127.0.0.1:4173`. Both servers bind to loopback and fail if their port
is occupied. Stop preview with Ctrl+C. The page shows its scaffold status and
an expandable explanation of the available functionality; it has no dashboard
or configuration forms.
