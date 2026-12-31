# Agent Gateway

- [Project overview](public-docs/overview.md)
- [Architecture](docs/architecture.md)

## Run the gateway locally

Use Node.js 24 and pnpm from the repository root. Install dependencies once
on a fresh checkout.

```sh
pnpm install --frozen-lockfile
```

Start the gateway and dashboard together.

```sh
pnpm dev
```

Open the [dashboard](http://127.0.0.1:8080/). The gateway creates a local
TLS certificate automatically. The daemon is built for
[local connections](public-docs/daemon-setup.md#use-the-local-daemon-build)
and starts only when you run its command. Press Ctrl+C to stop the gateway.
