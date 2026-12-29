# Run the local applications

You need Node 24 and pnpm 12.23.0. Run these commands from the repository root.
Install the locked dependencies first:

```sh
pnpm install --frozen-lockfile
```

Keep build filters quoted: the trailing `...` selects the application and its
shared dependencies without building sibling applications. Start filters omit
`...` to run only that application. For the Agent Host and Telegram diagnostics
below, only the explicit probe checks need a running gateway.

The gateway, Agent Host and Telegram builds include the shared probe and process
storage packages in a single `dist/index.mjs` per application. Run these bundles
with Node 24; they need no installed workspace packages. The gateway also includes
the shared administrative page and assets. The gateway and standalone Gateway
Admin build independently from the same UI sources; the standalone application
has no process storage dependency.

Keep the 24-hour minimum dependency release age in
effect without exclusions. Gateway and Host bundle the pinned `ws`
JavaScript and required license notices; optional native accelerators are not
required. Use the locked versions rather than installing transport packages by
hand. The gateway package retains its two archive members and two-file
image context.

## Verify sources, independent builds and packages

Use an installed checkout, Node 24, pnpm 12.23.0, Bash, Python 3.11+, Git with a valid
`HEAD`, and Linux x64 with readable `/proc/locks`. Delivery helpers require Bash,
Python 3.11+, curl, tar and GNU coreutils at their standard `/usr/bin` paths,
including `realpath`, `sha256sum`, `stat`, `date`, `mkdir`, `rm` and `chmod`.
To bootstrap pnpm, run `bash devops/bootstrap-pnpm.sh <absolute-directory>`
with a new, absent directory at a canonical absolute path whose parent exists,
then add its `bin` directory to your shell's PATH.
The TLS fixtures require `openssl` on PATH. The main checks also require `cc`
with support for `-shared -fPIC`, Linux development headers and libdl (`-ldl`)
to compile the test interposers. Stop local servers; free ports 8080,
5173 and 4173. Use an isolated disposable environment without administrative settings
or credentials. Set `TMPDIR` to an absolute writable directory outside the
checkout, with no `node_modules` in that temporary directory or any ancestor.
Keep `STORAGE_BUNDLES` unset and Git `HEAD` unchanged through build and acceptance.

Start with all application `dist` outputs (`gateway`, `agent-host`, `telegram`,
`gateway-admin`) and shared-package outputs (`gateway-probes`, `process-storage`,
`admin-ui`) absent. Preserve needed outputs elsewhere. From the repository root,
run these commands in order, continuing only after success:

```sh
pnpm check
pnpm test
node tests/fixtures/verify-storage-builds.mjs
pnpm build
pnpm test:storage-bundles
node tests/fixtures/verify-storage-package.mjs --keep-context
```

`pnpm check` checks formatting, lint and types; `pnpm test` tests sources without
build output. The independent-build helper requires outputs still absent, builds
each app with its dependencies, checks documented starts and no sibling outputs,
and reports each app stopped. It removes its outputs even on failure. Standalone
HTML is checked over HTTP, without a browser. Root build then builds dependencies
in order; the bundle suite requires the three Node bundles and tests copied
bundles outside the checkout, including storage, probes and protected resources.

The package helper instead invokes `devops/package.sh <new-context>`
and runs the actual accepted tarball entry outside the checkout without
installed runtime packages.
It checks accepted bytes against the build, served revision against `HEAD`, offline
commands, storage reopen/shutdown, probes, and synthetic administrative routes,
claims, rotation, failures, lifecycle, assets and both status modes. Success exits
zero with `Actual pack accepted`: all cases pass, none pending or errored. It removes
disposable state and retains a report. The runner uses checkout dependencies;
key retrieval uses test-only loopback.

The `--keep-context` invocation above prints the absolute accepted context path
on success. Set `package_context` to that printed path and reuse it for both
browser checks and the image build described in [publication](../docs/publication.md),
without repeating package acceptance. Without this option,
or if verification fails, it removes its temporary context. The acceptance runner
uses `tests/fixtures/package-acceptance.config.ts`.

## Verify agent tunnels

Use the [verification sequence above](#verify-sources-independent-builds-and-packages)
in a disposable environment with synthetic identities, certificates and proxy
values. Tunnel fixtures use local TLS and preserve the public hostname, TLS
server name and signed authority. Keep certificate validation enabled; the
production CLI has no test redirection option.

For focused source checks that use ephemeral loopback ports, run:

```sh
pnpm exec vp test apps/agent-host/src/tunnel-command.test.ts apps/agent-host/src/tunnel-protocol.test.ts apps/agent-host/src/tunnel-supervisor.test.ts apps/agent-host/src/tunnel-connection.test.ts apps/gateway/src/agent-tunnels.test.ts apps/gateway/src/agent-tunnel-wire.test.ts
```

These checks cover the Host CLI and local WSS peer, protocol validation,
retry and pause behavior, and gateway replacement and revocation. They do not
replace combined process and package acceptance. In the full sequence,
`pnpm test` checks source behavior, `pnpm test:storage-bundles` checks copied
bundles outside the checkout, and
`node tests/fixtures/verify-storage-package.mjs --keep-context` checks the entry
from the accepted gateway archive. Build the shared admin UI resources once
before launching source gateway fixtures that need them.

A Host-owned test job can check that tunnel interruption leaves local work
running and that observation recovers from its process-owned state. Such a
fixture does not establish support for runtime drivers, event delivery or
execution recovery after a Host process crash. No production
command starts this test job.

For documentation-only edits, check formatting with
`pnpm exec vp fmt 'public-docs/*.md' --check`. Follow the
[operator walkthrough](guides.md#open-an-agent-tunnel) with a matching CLI build;
`start` remains offline, while `tunnel` explicitly opts into networking.

## Verify session observation

Use Node 24, the installed locked dependencies and the isolated local prerequisites
above. These focused helpers use ephemeral loopback ports; they do not need port
8080, deployed services, credentials or external access. Run from the repository
root. Keep `STORAGE_BUNDLES` unset. Set `TMPDIR` outside the checkout with no
`node_modules` in its ancestry and allow space for temporary artifact copies.
Run modes sequentially in a stable candidate checkout, continuing only after
each command succeeds; do not edit sources or change `HEAD` during a run.

First check the delivery helpers themselves:

```sh
pnpm exec vp test devops/observation-acceptance.test.ts devops/observation-artifacts.test.ts devops/observation-contract.test.ts devops/observation-pack-owned.test.ts devops/observation-process.test.ts devops/observation-registration.test.ts
```

This includes a small build of the actual owned-job fixture, loading its production
imports outside installed dependencies. Registration tests collect callbacks
without executing the live matrix. They require exactly 28 native, 4 Host gateway,
2 lifecycle, 7 Host peer and 15 transport cases in each mode: **56 total**. The
separate parent integration registrar must retain exactly its two lifecycle gates.
Helper success alone is not evidence that the live matrix passed.

The following three inputs are complete JSON documents generated by the shell.
The helper takes the mode as a command argument, not a JSON field. It rejects
unknown fields, abbreviated revisions, missing artifact hashes and filtering
options. Every `reportDirectory` must be a new, absent directory with an existing
parent; do not create it yourself or reuse a previous run's directory.

### Source acceptance

The source mode verifies actual workspace links to erasable TypeScript without
`dist`. By default it prepares shared admin UI resources once before any gateway
child launches. An optional absolute `resourcesFile` can name an already prepared
resource JSON file; omit it to use the normal preparation step below.

```sh
unset STORAGE_BUNDLES
umask 077
evidence=$(mktemp -d "${TMPDIR:?}/observation-evidence.XXXXXX")
revision=$(git rev-parse HEAD)
cat > "$evidence/source.json" <<EOF
{
  "revision": "$revision",
  "reportDirectory": "$evidence/source-report"
}
EOF
node devops/observation-acceptance.ts source "$evidence/source.json"
```

### Copied-bundle acceptance

Use Host and gateway bundles built from the same unchanged candidate. Set
`gateway_bundle` and `host_bundle` to their real absolute `.mjs` paths. The example
uses the standard build outputs; build preparation belongs to the candidate's
build verification, not to this acceptance command. Prepare the real owned-job
module once with the dedicated helper, which requires a new output directory:

```sh
gateway_bundle=$(realpath apps/gateway/dist/index.mjs)
host_bundle=$(realpath apps/agent-host/dist/index.mjs)
node devops/observation-pack-owned.ts "$evidence/owned"
owned_bundle="$evidence/owned/host-tunnel-owned.mjs"
gateway_sha=$(sha256sum "$gateway_bundle" | cut -d ' ' -f 1)
host_sha=$(sha256sum "$host_bundle" | cut -d ' ' -f 1)
owned_sha=$(sha256sum "$owned_bundle" | cut -d ' ' -f 1)
cat > "$evidence/bundles.json" <<EOF
{
  "revision": "$revision",
  "reportDirectory": "$evidence/bundles-report",
  "gateway": { "path": "$gateway_bundle", "sha256": "$gateway_sha" },
  "host": { "path": "$host_bundle", "sha256": "$host_sha" },
  "owned": { "path": "$owned_bundle", "sha256": "$owned_sha" }
}
EOF
node devops/observation-acceptance.ts bundles "$evidence/bundles.json"
```

The helper copies all three artifacts into temporary dependency-free isolation.
It checks exact SHA-256 hashes, self-contained ESM imports, absence of source-map
fallbacks and unchanged artifact bytes. Inputs must be regular files with one
hard link, canonical absolute paths and no embedded absolute checkout paths.
For these shell-generated JSON examples, use paths without quotes, backslashes
or newline characters; otherwise encode the JSON strings correctly yourself.

### Accepted-package acceptance

Reuse the actual accepted gateway context retained by the
[package verification sequence](#verify-sources-independent-builds-and-packages).
Set `package_context` to that helper's printed absolute path. It must contain only
`Dockerfile` and `index.mjs`, outside installed dependencies. Do not substitute a
copied build entry and call it accepted. Keep the matching Host and owned-job
artifacts and shell variables from the preceding example.

```sh
accepted_gateway="${package_context:?}/index.mjs"
accepted_sha=$(sha256sum "$accepted_gateway" | cut -d ' ' -f 1)
cat > "$evidence/accepted.json" <<EOF
{
  "revision": "$revision",
  "reportDirectory": "$evidence/accepted-report",
  "gateway": { "path": "$accepted_gateway", "sha256": "$accepted_sha" },
  "host": { "path": "$host_bundle", "sha256": "$host_sha" },
  "owned": { "path": "$owned_bundle", "sha256": "$owned_sha" }
}
EOF
node devops/observation-acceptance.ts accepted "$evidence/accepted.json"
```

This mode executes the accepted gateway entry in place, checks its exact
revision-stamped Dockerfile, and copies only Host and owned-job artifacts. It
never substitutes a source gateway. The test runner still uses checkout tooling;
the copied artifacts and accepted gateway execute without checkout dependencies.

Each mode runs the same unfiltered 56-case matrix. Success requires exit zero,
all expected assertions passed exactly once in their groups, and no skipped,
pending, todo, failed or runtime-error cases. Inspect `verification.json` and
`evidence.json` under each report directory; command output is in `command.log`
and source preparation output in `resources.log` when preparation was needed.
Evidence records the revision, Node version, artifact hashes, source digests,
commands and deadlines. A revision alone does not identify uncommitted inputs;
retain the recorded digests with the candidate review.

The matrix process has a 30-minute hard deadline, source preparation 35 seconds,
and owned-job packing 60 seconds; child output is capped at 1 MiB per command.
Failure, interruption and timeout clean up owned children and temporary copies;
private reports remain for diagnosis. Treat a failed run as failed even if a
partial test report looks green. These are local or isolated pre-merge gates,
not publication or deployment instructions. Record live results separately for
all three modes; passing helper tests or reviewing these examples does not verify
the matrix. No fixture establishes guaranteed execution after Host process loss.

## Run the accepted gateway package locally

Use the built gateway and prerequisites above. Packaging validates the manifest
and two regular archive members, leaving accepted `index.mjs` and revision-stamped
`Dockerfile`; it does not build. All four
[administrative settings](reference.md#administrative-settings) must be absent:
this example serves public probes only, with administration disabled. Port 8080
may be reachable beyond loopback: use an isolated environment only.

From the repository root, package into an absent child, then run help and start
from the accepted context in the same shell; stop if any command fails:

```sh
package_parent=$(mktemp -d) &&
  package_context="$package_parent/context" &&
  bash devops/package.sh "$package_context" &&
  (cd "$package_context" && node index.mjs --help && node index.mjs)
```

Help prints usage and exits zero offline; startup runs disklessly. In another
terminal, use [Gateway probes](#gateway-probes): expect `ok` and the full lowercase
revision, without trailing newlines. Compare `/revision` with `git rev-parse HEAD`
from the checkout. Press Ctrl+C and wait for exit before another server or storage
inspection. For storage, follow [the storage guide](#initialize-separate-local-stores).

## Optional real-browser checks

Use the prerequisites above, already available Playwright Core and Chromium with
its sandbox enabled. Before any source, dev, preview or accepted-package browser
check, externally isolate the runner, browser and servers to loopback traffic
only. Request observation detects traffic; it does not prevent egress. Neither
helper nor the source/copied-bundle suites run these checks.

From the repository root, replace these fictional paths. `TMPDIR` must be short
(for Chromium sockets), absolute, existing and writable, outside the checkout,
with no `node_modules` in it or any ancestor. Playwright Core's `index.mjs` must
be absolute and readable; Chromium must be an absolute executable file.

```sh
export TMPDIR=/tmp/smoke
export SMOKE_PLAYWRIGHT=/absolute/playwright-core/index.mjs
export SMOKE_CHROMIUM=/absolute/chromium
unset SMOKE_PNG
```

For screenshots, optionally set `SMOKE_PNG` to an absolute writable directory
such as `/absolute/private-smoke-png`. Define this function in the runner shell;
it keeps `TMPDIR` unchanged and creates a private directory only for each retained
JSON report:

```sh
browser_smoke() (
  unset STORAGE_BUNDLES SMOKE_ENTRY SMOKE_REVISION
  d=$(mktemp -d "$TMPDIR/browser-smoke.XXXXXX") || return 1
  export SMOKE_TARGET="$1"
  shift
  printf 'Browser report: %s/verification.json\n' "$d"
  env "$@" pnpm exec vp test run \
    --config tests/fixtures/browser-smoke.config.ts \
    --reporter=json --outputFile="$d/verification.json"
)
```

Stop all application servers for source checks; the fixture starts and stops its
own source gateway and test-only loopback proxy without a built gateway:

```sh
browser_smoke source SMOKE_REVISION="$(git rev-parse HEAD)"
```

Expect 10 passing status cases at 1440×900 and 390×844: diskless/configured storage,
status requests and rendered values, Refresh, denial/expiry clearing,
reload guidance after script denial, keyboard access, no overflow and no unexpected
console/network errors. The proxy injects synthetic assertions upstream, hidden
from the browser.

For dev, keep siblings and preview stopped. In another terminal in the same
isolated network, run from the repository root:

```sh
pnpm --filter '@agent-gateway/gateway-admin' run dev
```

Wait for `http://127.0.0.1:5173`, then run `browser_smoke dev` in the runner shell.
Stop dev with Ctrl+C and wait for exit. For preview, keep siblings stopped and
all application/shared-package `dist` outputs listed above absent; preserve
needed outputs elsewhere first. In the server terminal, build only the standalone
application and dependencies, continuing only on success:

```sh
pnpm --filter '@agent-gateway/gateway-admin...' run build
pnpm --filter '@agent-gateway/gateway-admin' run start
```

Wait for `http://127.0.0.1:4173`, then run `browser_smoke preview` in the runner
shell. Expect 4 passing cases each for dev and preview: both viewports, keyboard
access, no overflow, only local assets/tooling, no credentials or status script/API
calls, and no query or runtime enablement of administration. Stop preview afterward.
Require successful exits and no failed or skipped cases in every JSON report.

Reuse the actual preserved `context/index.mjs` from the `--keep-context` run in
[package acceptance](#verify-sources-independent-builds-and-packages).
Keep `package_context` set to that context's canonical absolute path, with a
readable `index.mjs` and no `node_modules` in the context or any ancestor. In
another runner shell, set `package_context` to that same real path and define
`browser_smoke` above. Do not use the package helper's deleted temporary context
or a copied `dist` bundle. Once the accepted context is preserved, `dist` outputs
are no longer needed; keep Git `HEAD` unchanged from build and acceptance.

Stop the manually started package server and all other application servers and
wait for exit. Keep the same loopback-only isolation for the runner, browser and
servers, with Chromium's sandbox enabled. From the repository root, run:

```sh
browser_smoke package SMOKE_ENTRY="$package_context/index.mjs" SMOKE_REVISION="$(git rev-parse HEAD)"
```

The fixture starts and stops the accepted gateway and test-only proxy, which
injects synthetic assertions upstream, hidden from the browser. Expect 10 passing
cases across both viewports and storage modes, including status requests,
revision/storage values, Refresh, denial/expiry clearing, reload guidance after
script denial, keyboard access, no overflow and no unexpected console/network errors.
Require a successful exit with no failed or skipped cases in the JSON report.
External access prerequisites remain unverified.

The registry browser fixture is separate. Run it in the same isolated browser
environment with synthetic Access assertions and a TLS proxy,
using `tests/fixtures/registry-smoke.config.ts`. Set `SMOKE_TARGET` to `source`
or `package`, provide a private `SMOKE_PRIVATE_DIR`, `SMOKE_REVISION`,
`SMOKE_PLAYWRIGHT` and `SMOKE_CHROMIUM`; package mode also needs `SMOKE_ENTRY`
for the accepted gateway entry. Run from the repository root:

```sh
pnpm exec vp test run --config tests/fixtures/registry-smoke.config.ts
```

Expect 10 registry cases across desktop and mobile viewports: valid operations,
missing or wrong Origin, and wrong or expired Access assertions. The proxy
injects assertions upstream; the browser receives no invitation token in
storage and makes no cross-origin registration request. The standalone dev and
preview checks above remain separate.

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
baked into the build. Neither response ends with a newline. With all four
administrative settings absent, only exact `GET /healthz` and `GET /revision`
succeed at the gateway; other requests reaching its handler return `404`.
These probes remain public at the gateway when administration is enabled.
The opt-in [protected status page](#protected-gateway-status) adds five authorized
GET routes. Runtime environment overrides do not change the port or revision.
Press Ctrl+C to stop the gateway.

Without `--state-dir`, the gateway stays diskless, even if you have initialized
a store. To use storage, initialize it explicitly and pass its directory at
startup as shown below.

The [Telegram commands](reference.md#telegram-commands) remain planned.

## Protected gateway status

This walkthrough is for the designated gateway administrator only. Your running
gateway must already have a private origin, whole-hostname Cloudflare Access
protection and all four [administrative settings](reference.md#administrative-settings)
in place. See the [external prerequisites](access.md#external-prerequisites);
these real external conditions have not been verified here.

1. Open your browser's Network panel, then navigate to `/` on your established
   administrative HTTPS hostname through Access using the designated
   administrator account. The page has the heading
   **Gateway Admin**. When enrollment is configured, it also shows
   **Agent registry** controls.
   This is served by the gateway; no standalone Gateway Admin server is needed.
2. In your browser's Network panel, confirm successful `200` responses for the
   exact GET requests below, all on the same origin. Each response has
   `Cache-Control: no-store`, and each request is authorized separately.

   | Request                 | Response                                                                    |
   | ----------------------- | --------------------------------------------------------------------------- |
   | `GET /`                 | HTML status page (`text/html`).                                             |
   | `GET /assets/admin.css` | Styles (`text/css`).                                                        |
   | `GET /assets/admin.js`  | Admin script (`text/javascript`).                                           |
   | `GET /assets/gate.svg`  | Icon (`image/svg+xml`).                                                     |
   | `GET /api/admin/status` | Exactly `revision` and `storageMode` in a JSON object (`application/json`). |

3. Wait for **Status updated.** Under **Current status**, compare **Revision**
   with the API's `revision`: both must show the same full 40-character lowercase
   hexadecimal revision baked into the running build, also returned by
   `GET /revision`. Compare **Storage mode** with the API's `storageMode` and
   the gateway's startup choice: `diskless` without `--state-dir`, or `configured`
   after startup successfully opened the configured store. `configured` describes
   startup, not current database health. Reading status does not query or change
   the database.
4. Select **Refresh**. The page clears both previous values, shows
   **Checking status…**, and sends another same-origin `GET /api/admin/status`
   with caching disabled. Confirm both fields return with **Status updated.**
   Hiding or leaving the page also clears the values; returning requests fresh
   status instead of restoring old values.

If `GET /` returns HTML `200` but `/assets/admin.js` is denied or fails to load,
the page leaves both fields empty and shows
**Status unavailable. Reload the page after access is restored.** Refresh stays
hidden until the script has attached its click listener, so there is no misleading
active control. Restore access or connectivity, then reload the page through
your established Access entry to load the script and request status.

If the script has loaded but a status request is denied or fails, the page clears
both fields and shows **Status unavailable. Refresh to try again.** It does not retain stale
values or retry automatically. After access or connectivity returns, select
**Refresh** to retry.
If the initial page request is denied, there is no loaded status page or Refresh
button: return to `/` through your established Access entry after access is
restored. See [route and denial behavior](access.md#exact-routes-and-denials).

## Initialize separate local stores

The gateway, Agent Host and Telegram each have their own store. Configured
gateway enrollment adds registry records and a private issuer key; Agent Host
enrollment adds a private host key and identity. Telegram remains metadata only.
No store contains conversations, agent sessions or Telegram messages. Storage
commands need no credentials or network access.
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

The other stores report their own role. Gateway enrollment migrates v1 through
v2 to v3; an existing gateway registry v2 store migrates to v3 on writable
open. Agent Host connection migrates its v1 store to v2. The status command
itself never migrates. Telegram stays v1. The `wal` journal mode uses a write-ahead
log (WAL). Status validates metadata without changing the original database or
sidecars, but uses temporary private inspection space inside the state directory.
The [channel workflow](channel-access.md#configure-separate-roles) adds a
gateway v4 migration on configured writable open.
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

   Require exit `0`, then compare the reported role, schema version (`1` before
   registry initialization, `2` or `3` for an existing registry, or `4` after
   channel initialization), journal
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

The default and help commands are one-shot diagnostics. Agent execution and
Telegram polling are not implemented. You need no credentials or gateway for the default and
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

The standalone Gateway Admin is a nonprivileged local scaffold, distinct from
the same-named [protected gateway status page](#protected-gateway-status).
Its **Administration is not implemented.** message describes this standalone
entry. It requires no credentials and makes no gateway or provider requests.
You can build, develop and preview it with all other applications stopped.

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
It may load local JavaScript assets, but makes no `/api/admin/status` requests.
Query parameters or runtime settings cannot enable administration in this entry.
