# Run the local applications

You need Node 24 and pnpm 12.23.0. Run these commands from the repository root.
Install the locked dependencies first:

```sh
pnpm install --frozen-lockfile
```

Each build includes its shared dependencies without building sibling applications.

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

The [Telegram commands](reference.md#telegram-commands) remain planned.

## Agent Host and Telegram diagnostics

These are one-shot diagnostic scaffolds. Agent execution and Telegram polling
are not implemented. You need no credentials or gateway for the default and
help commands; both print usage and exit without network requests.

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
