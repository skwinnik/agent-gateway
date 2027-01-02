# Choose a release

Use `latest` for the most recent stable pair. Use `canary` to try changes
from a verified merge before the next stable release. Pin a specific build
when you need the same gateway and daemon again.

| Selection                             | npm version or tag   | Docker Hub tag      |
| ------------------------------------- | -------------------- | ------------------- |
| Current stable                        | `latest`             | `latest`            |
| Stable build                          | `0.1.0`              | `0.1.0`             |
| Stable patch updates within one minor | Use an exact version | `0.1`               |
| Current preview                       | `canary`             | `canary`            |
| Canary build                          | `0.1.1-canary.42`    | `sha-<full-commit>` |

The versions above are examples. Substitute a published version.

The [GitHub Release](https://github.com/skwinnik/agent-gateway/releases)
can appear before npm shows both packages. If the gateway and daemon
resolve to different versions on the same channel, try again later or
pin both packages to the same previous version.

## Check npm packages

Use Node.js 24 and npm. Check the version before starting either CLI.
Avoid installing from `staging-stable`, `staging-canary` or older
`staging-<sha>` tags. These tags can point to an incomplete pair while
the gateway and daemon are being published.

```sh
npx -y @skwinnik/agent-gateway@latest --version
npx -y @skwinnik/agent-gateway-daemon@latest --version
npx -y @skwinnik/agent-gateway@canary --version
npx -y @skwinnik/agent-gateway-daemon@canary --version
```

For repeatable runs, use the same exact version for both packages.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 --help
npx -y @skwinnik/agent-gateway-daemon@0.1.0 --help
npx -y @skwinnik/agent-gateway@0.1.1-canary.42 --help
npx -y @skwinnik/agent-gateway-daemon@0.1.1-canary.42 --help
```

## Check Docker Hub images

Both images support Linux on AMD64 and ARM64. Pull a moving tag again to
check its current version. A cached image can still point to an older build.

```sh
docker run --pull=always --rm 'skwinnik/gateway:latest' --version
docker run --pull=always --rm 'skwinnik/daemon:latest' --version
docker run --pull=always --rm 'skwinnik/gateway:canary' --version
docker run --pull=always --rm 'skwinnik/daemon:canary' --version
```

Pin stable images by version. For a canary, replace `<full-commit>` with
the complete 40-character source SHA for that build. You can look it up
from the exact npm package.

```sh
npm view @skwinnik/agent-gateway-daemon@0.1.1-canary.42 agentGatewayCommit
docker run --rm 'skwinnik/gateway:0.1.0' --help
docker run --rm 'skwinnik/daemon:0.1.0' --help
docker run --rm 'skwinnik/gateway:sha-<full-commit>' --help
docker run --rm 'skwinnik/daemon:sha-<full-commit>' --help
```

## Check the built-in runtime

Releases include the built-in runtime, dependencies and notices inside the daemon package and image. They use the existing two public packages. You can list and check **Built-in** before configuring [Providers](providers.md). With the daemon CLI installed, run both commands from the daemon account.

```sh
agent-gateway-daemon runtimes list
agent-gateway-daemon runtimes check builtin:pi
```

Look for `builtin:pi` and a successful ACP v1 check. A successful check does not verify model access. Start a [Web chat](chats.md#start-a-web-chat) to verify the selected model. Sending a message may incur charges.

## Connect or replace a daemon

[Set up the daemon](daemon-setup.md) with the command the running
gateway prints. It pins the paired version even if a channel advances
before you use the token. If the token expires, request a replacement
for the same ID.

A tag change leaves installed services and running containers alone.
Restarting a service uses its staged daemon executable. To change versions, run
setup with the chosen package version or replace the container with the
chosen image. Keep the saved configuration and state volume. Existing
daemons can reconnect across product versions that support the same
`agent-gateway.v1` protocol.

Keep the daemon’s entire data directory, including its private session files. A replacement container needs the same volume at `/home/node/.agent-gateway`. No additional runtime mount is needed. Release checks exercise offline installation, streaming and session recovery after container replacement on both supported architectures.

## Upgrade and roll back

Back up the stopped gateway’s data directory with its matching `providers.key` and `telegram.key` files if present. Preserve the daemon’s state separately. Upgrade Gateway and daemons in either order. Forward [all registration offers](daemon-setup.md#start-the-gateway) through the proxy before upgrading.

To choose a model for **Built-in** from a list, upgrade both peers and allow `agent-gateway.v1.sessions.assistants.models`. If they negotiate `agent-gateway.v1.sessions.assistants`, **Built-in** and chat instructions still work. Keep the saved model or enter an ID manually. Older peers can still run external chats with a host path and no Gateway instructions.

For rollback, stop new work on **Built-in**, let active turns settle and preserve the current gateway and daemon data. Roll back daemons first. If you also need an earlier gateway backup, reconcile later messages and Telegram receipts before restoring it with its original keys. Restoring an old database can lose new messages or repeat Telegram deliveries.
