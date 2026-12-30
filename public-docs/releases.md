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

The versions above are examples. Substitute a published version and the
publisher's Docker Hub namespace. Before the first stable release, select
a canary explicitly. There is no stable `latest` yet.

## Check npm packages

Use Node.js 24 and npm. Check the version before starting either CLI.

```sh
npx -y @agent-gateway/gateway@latest --version
npx -y @agent-gateway/daemon@latest --version
npx -y @agent-gateway/gateway@canary --version
npx -y @agent-gateway/daemon@canary --version
```

For repeatable runs, use the same exact version for both packages.

```sh
npx -y @agent-gateway/gateway@0.1.0 --help
npx -y @agent-gateway/daemon@0.1.0 --help
npx -y @agent-gateway/gateway@0.1.1-canary.42 --help
npx -y @agent-gateway/daemon@0.1.1-canary.42 --help
```

## Check Docker Hub images

Both images support Linux on AMD64 and ARM64. Pull a moving tag again to
check its current version. A cached image can still point to an older build.

```sh
docker run --pull=always --rm '<namespace>/gateway:latest' --version
docker run --pull=always --rm '<namespace>/daemon:latest' --version
docker run --pull=always --rm '<namespace>/gateway:canary' --version
docker run --pull=always --rm '<namespace>/daemon:canary' --version
```

Pin stable images by version. For a canary, replace `<full-commit>` with
the complete 40-character source SHA for that build. You can look it up
from the exact npm package.

```sh
npm view @agent-gateway/daemon@0.1.1-canary.42 agentGatewayCommit
docker run --rm '<namespace>/gateway:0.1.0' --help
docker run --rm '<namespace>/daemon:0.1.0' --help
docker run --rm '<namespace>/gateway:sha-<full-commit>' --help
docker run --rm '<namespace>/daemon:sha-<full-commit>' --help
```

## Connect or replace a daemon

[Set up the daemon](daemon-setup.md) with the command the running
gateway prints. It pins the paired version even if a channel advances
before you use the token. If the token expires, request a replacement
for the same ID.

A tag change leaves installed services and running containers alone.
Restarting a service uses its staged runtime. To change versions, run
setup with the chosen package version or replace the container with the
chosen image. Keep the saved configuration and state volume. Existing
daemons can reconnect across product versions that support the same
`agent-gateway.v1` protocol.
