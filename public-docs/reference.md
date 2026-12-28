# Reference

## Telegram commands

These commands are proposed and may change before release.

| Command     | Purpose                                       |
| ----------- | --------------------------------------------- |
| `/agents`   | Choose an agent available in this chat.       |
| `/new`      | Start a conversation with the selected agent. |
| `/sessions` | Find existing conversations.                  |
| `/attach`   | Show an existing conversation in a topic.     |
| `/pending`  | Review unanswered requests.                   |

See the [guides](guides.md) for examples of how to use these commands.

## Gateway image identity

Live image publication is still pending verification. Once an image is verified,
use `docker.io/<namespace>/agent-gateway@sha256:<checked-digest>`, replacing the
placeholders with its published namespace and verified digest. The digest selects
the checked content even if a tag later changes.

The publisher uses ordinary registry pull,push access and supports Docker Hub
creating the repository with the first real image push. Precreation and
server-side immutable tags are not required. Success requires anonymous manifest
readback of both the full-SHA tag and digest reference. Participating publishers
serialize across commits, but external writers can still race; immutable tags
are optional additional protection.

## Local application commands

See [local development](local-development.md) for independent build, start and probe
commands. With all administrative settings absent, the gateway serves only
`GET /healthz` and `GET /revision` on port 8080; other requests that reach the
request handler return `404`. Node's HTTP parser can reject malformed requests
before they reach the handler, with different status codes or headers.
The opt-in [administrative boundary](access.md#exact-routes-and-denials) adds
per-request authorization checks for five exact GET routes.
The [protected status walkthrough](local-development.md#protected-gateway-status)
covers the page, its three assets, the same-origin API, both read-only status
fields and Refresh failure recovery.

Agent Host and Telegram provide offline usage with no arguments or `--help`.
Their explicit `check --gateway <origin>` command validates both gateway probes
within one five-second check deadline, with a 1 KiB limit per body. See the
[diagnostic commands](local-development.md#agent-host-and-telegram-diagnostics)
for origin syntax, examples and failure behavior.

Gateway Admin uses loopback port 5173 for development and 4173 for preview.
See the [standalone admin entry](local-development.md#standalone-admin-entry)
for commands and scaffold limitations. This standalone application has no
administrative privileges or gateway API requests. The Telegram commands above
describe future chat functionality.

## Administrative settings

These four environment settings apply only when the gateway starts serving.
Leaving all four absent disables administration. Any explicit empty value,
incomplete combination or invalid value prevents startup before storage opening
or listening:
exit `1`, with only `gateway: administrative configuration invalid` on stderr.
Values are not trimmed or silently normalized. To disable administration, remove
all four settings before the next start; removing only some prevents startup.

| Setting                 | Accepted value                                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GATEWAY_ADMIN_HOST`    | A lowercase DNS name without a port, scheme or trailing dot, such as `console.example.test`.                                                                                                                   |
| `GATEWAY_ACCESS_ISSUER` | Exactly `https://<team>.cloudflareaccess.com`, where `<team>` is one lowercase DNS label. No credentials, port, trailing slash, path, query or fragment.                                                       |
| `GATEWAY_ACCESS_AUD`    | Exactly 64 lowercase hexadecimal characters (`0`–`9`, `a`–`f`). This is the gateway's locally supported audience profile, not a guarantee about all Cloudflare audience formats.                               |
| `GATEWAY_ADMIN_EMAIL`   | One ASCII mailbox, 1–254 characters in total, with exactly one `@`, a dot-atom local part of at most 64 characters and a DNS domain. The entire signed email must match exactly, including case in both parts. |

DNS names have at most 253 characters. Each nonempty label has 1–63 ASCII letters,
digits or hyphens, beginning and ending with a letter or digit. Empty labels,
underscores, trailing dots and IP literals are rejected. Email domains may use
uppercase letters; the host and issuer may not.

The mailbox local part consists of nonempty atoms separated by single dots.
Each atom may contain ASCII letters, digits and these punctuation characters:

```text
!#$%&'*+/=?^_`{|}~-
```

Leading, trailing or consecutive dots are invalid. Quoted local parts, display
names, address lists, whitespace, control characters and non-ASCII characters
are rejected.

See [required human claims](access.md#required-human-assertion),
[cache and revocation limits](access.md#signing-key-cache-and-access-delays) and
[external prerequisites](access.md#external-prerequisites) before configuring
administrative access.

### Check a local denial without credentials

As the local administrator, use an isolated development machine with no external
inbound access: the gateway binds to `0.0.0.0:8080`. You need Node 24, an already
built gateway containing this boundary, and a free port 8080. Run from the
repository root. These values are fictional; the audience is a fixed synthetic
value of 64 `a` characters.

In one terminal, start diskless serving with all four settings:

```sh
GATEWAY_ADMIN_HOST=console.example.test \
GATEWAY_ACCESS_ISSUER=https://fictional-team.cloudflareaccess.com \
GATEWAY_ACCESS_AUD=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa \
GATEWAY_ADMIN_EMAIL=operator@example.test \
pnpm --filter '@agent-gateway/gateway' run start
```

In another terminal, send only this local request, without an assertion:

```sh
curl -q --noproxy '*' --max-time 5 --include \
  --header 'Host: console.example.test' \
  http://127.0.0.1:8080/api/admin/status
```

Expect HTTP `403`, `Cache-Control: no-store` and an empty body, with no redirect
or authentication challenge. Missing assertions are rejected before key retrieval,
so this check needs no external service. The numeric loopback URL avoids DNS;
`-q` ignores curl configuration and `--noproxy '*'` bypasses proxies. Stop the
gateway with Ctrl+C. This checks only a local denial, not external Access policy.

### Offline gateway commands

Gateway `--help`, malformed argument handling and `storage init/status` dispatch
before administrative configuration is read. They do not listen or retrieve
signing keys, even with partial or invalid administrative settings. Help and
argument rejection do not open storage; storage commands retain their existing
[storage behavior and results](#process-storage-commands).

For example, with the same built gateway, this deliberately empty setting does
not prevent offline help:

```sh
GATEWAY_ADMIN_HOST= pnpm --filter '@agent-gateway/gateway' run start --help
```

The application prints gateway usage and exits `0`. It does not report an
administrative configuration error. Pnpm may add its own script output.

## Process storage commands

Run commands from the repository root with Node 24 and built applications.
Each entrypoint fixes its role; there is no role override. Use a distinct
protected directory for each role. Set `state_parent` to an existing protected
parent as described in [local store setup](local-development.md#initialize-separate-local-stores).

```sh
state_parent=/home/example/private-process-state
pnpm --filter '@agent-gateway/gateway' run start storage init --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/gateway' run start storage status --state-dir "$state_parent/gateway"
pnpm --filter '@agent-gateway/agent-host' run start storage init --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/agent-host' run start storage status --state-dir "$state_parent/agent-host"
pnpm --filter '@agent-gateway/telegram' run start storage init --state-dir "$state_parent/telegram"
pnpm --filter '@agent-gateway/telegram' run start storage status --state-dir "$state_parent/telegram"
```

`init` exclusively creates a missing store. On an existing valid same-role store,
it validates writable use and commits a metadata update without resetting identity
or schema. `status` never creates missing state and leaves original database and
sidecar files unchanged. Both commands are offline and require no credentials.
Storage currently contains metadata only; there are no business records, generic
SQL/KV commands or browser database access.

The gateway uses storage only when explicitly configured after initialization:

```sh
pnpm --filter '@agent-gateway/gateway' run start --state-dir "$state_parent/gateway"
```

It opens the existing writable store before listening on port 8080. Without
`--state-dir`, serving remains diskless. Gateway help, Agent Host and Telegram
default/help commands, and their explicit `check --gateway <origin>` commands
remain storage-free. Configured gateway startup and cleanup failures exit `1`;
storage failure prints `gateway: storage unavailable`, a bind failure prints
`gateway: listener unavailable`, and cleanup failure prints
`gateway: storage cleanup failed`.

### Storage command results

These are application outputs; pnpm may add script output and Node may emit a
SQLite experimental warning. `<role>` is `gateway`, `agent-host` or `telegram`.

| Result                                                                                               | Output                                                                                        | Exit |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---- |
| Init committed and closed                                                                            | `<role>: storage initialized` on stdout                                                       | `0`  |
| Status validated                                                                                     | One JSON line on stdout, shown below                                                          | `0`  |
| Init: missing parent directory                                                                       | `<role>: storage missing` on stderr                                                           | `1`  |
| Status: missing directory or database, with no orphan sidecars                                       | `<role>: storage missing` on stderr                                                           | `1`  |
| Unsafe, busy, incompatible, corrupt or otherwise inaccessible storage; write, flush or close failure | `<role>: storage unavailable` on stderr                                                       | `1`  |
| Invalid storage arguments                                                                            | `Invalid arguments. Usage: storage <init\|status> --state-dir <absolute-directory>` on stderr | `1`  |

Successful gateway status prints exactly this JSON line followed by a newline:

```text
{"role":"gateway","schemaVersion":1,"journalMode":"wal","validation":"valid"}
```

Agent Host and Telegram replace only the role with `agent-host` and `telegram`.
Identity and generation are not exposed. Status does not prove successful writes,
future writable durability or absence of conflicting locks on the original.
It needs a writable state directory and free scratch space to inspect a private
copy of the database and WAL; that copy is removed afterward.

Missing, duplicate, unknown or extra arguments are rejected. Use the exact
`--state-dir <directory>` form, not `--state-dir=<directory>`. Malformed path
syntax is rejected before storage access. Storage errors reveal no paths or
database internals and do not automatically repair rejected files. Writes use
zero busy timeout, with no retry or fallback location. See
[recovery](local-development.md#recover-after-a-storage-failure) before retrying
after a failure or missing acknowledgement.

### Storage location requirements

- Use a canonical absolute `stateDir` of at most **466 UTF-8 bytes**, leaving
  room for generated SQLite and inspection paths. Empty or relative paths,
  `/`, trailing or repeated slashes, `.`/`..` components, control characters,
  memory/URI forms and temporary pseudo-locations are rejected. Use persistent
  local storage, not a disposable temporary directory.
- The state directory must belong to the effective user with mode `0700`.
  `state.sqlite` and any `-wal`, `-shm` or `-journal` sidecars must be regular,
  singly linked files owned by that user with mode `0600`. Symlink components,
  hardlinks and unsafe existing permissions are rejected rather than repaired.
- All ancestors, including the parent, must be trusted: owned by the effective
  user or root, without group/other write access, except for root-owned sticky
  directories. Ancestors must be traversable. New initialization needs an
  existing readable parent for directory flushing, and parent write access when
  creating the state directory. Existing stores can be reopened beneath a
  trusted traversable parent without parent read/write access.
- Use Linux with readable `/proc/locks` and the same host and lock visibility
  as all store users. Stop every reader and writer before inspection or
  reopening, and keep them stopped throughout. Lock checks cannot exclude later
  activity or users outside that visibility.
- The logical metadata database limit is **8 MiB**, including database pages
  committed only in WAL. This is not a WAL file size limit: WAL history can be
  larger; there is no fixed WAL size cap. The state filesystem must report
  user-available space (`bavail`) of at least
  four times the database-plus-WAL size (each rounded to a filesystem block),
  plus **64 MiB**. Inspection checks this before allocating scratch space.
  Initialization checks it before exclusive database creation, when absent
  database and WAL files count as zero. Every writable open checks it again
  after committing its metadata update and flushing the state directory,
  using the actual current database and WAL sizes. Thus **64 MiB** alone is
  not enough to complete initialization. A late failure returns no writable
  handle or success, but the committed generation remains for reconciliation
  after restoring space. This leaves headroom for rebuilt SHM and working data;
  each check is point-in-time, not a reservation or a guarantee of later
  inspection or writes. It does not enforce quotas or prevent concurrent disk
  use. Allow additional space for recovery copies.
- Inspection assumes an uncompressed local filesystem reporting physical file
  allocation in 512-byte `st_blocks` units. A WAL whose logical length exceeds
  twice its allocated bytes plus **64 KiB** is rejected before copying. SQLite
  normally writes WAL sequentially; sparse or compressed copies may fail this
  conservative check and require separate recovery work. Never delete or
  truncate WAL to bypass it.
- The inspection copy child has a **five-second** deadline, after which it is
  killed with SIGKILL and reaped before scratch cleanup. Slow storage or very
  large WAL history can therefore fail inspection despite sufficient space.
  This is a copy deadline, not an end-to-end command deadline; filesystem calls
  and SQLite validation still depend on a responsive local filesystem.
