# Publish the gateway

Contributors need Linux x64, Node 24, Bash, curl, tar, Python 3 and Git.
Bootstrap the verified pnpm 12.23.0 executable into an empty temporary directory
with `bash scripts/bootstrap.sh <directory>` and add its `bin` directory to your
shell's PATH. The bootstrap does not require pnpm or Corepack.

From the repository root, run `pnpm install --frozen-lockfile`, `pnpm check`,
`pnpm test`, then `pnpm build`. Installation enforces a strict 1440-minute
minimum release age without exclusions. Tests run before build output exists.
The gateway package builds with local `vp pack`.

Run `bash scripts/package.sh <new-context-directory>` after the build. It packs
the actual gateway package, checks the exact two regular-file members and packed
manifest even when Python optimization is enabled, then copies only `index.mjs` and the Dockerfile into a new context.
The Dockerfile contains the full source revision and uses a pinned Node 24 base
with its matching runtime libraries in a scratch final image.

## Review inputs before activation

Review immutable action, executable, builder and base-image pins and their
release dates at least 24 hours before activation. Preserve lockfile integrity
and frozen installation. Unknown release dates block activation. The current
reviewed inputs are recorded below; exact pins live in the workflow, bootstrap
scripts and Dockerfile.

| Input                    | Release date | Release source                                                                                           |
| ------------------------ | ------------ | -------------------------------------------------------------------------------------------------------- |
| Node 24.21.0             | 2026-09-07   | [Node release](https://nodejs.org/download/release/v24.21.0/SHASUMS256.txt)                              |
| pnpm executable 12.23.0  | 2026-11-22   | [Executable package](https://registry.npmjs.org/@pnpm/exe.linux-x64/12.23.0)                             |
| checkout v7.0.1          | 2026-07-20   | [Release](https://github.com/actions/checkout/releases/tag/v7.0.1)                                       |
| setup-node v7.2.0        | 2026-12-02   | [Release](https://github.com/actions/setup-node/releases/tag/v7.2.0)                                     |
| upload-artifact v7.0.2   | 2026-10-07   | [Release](https://github.com/actions/upload-artifact/releases/tag/v7.0.2)                                |
| download-artifact v8.0.2 | 2026-10-07   | [Release](https://github.com/actions/download-artifact/releases/tag/v8.0.2)                              |
| Buildx v0.33.0           | 2026-03-31   | [Official binary](https://github.com/docker/buildx/releases/download/v0.33.0/buildx-v0.33.0.linux-amd64) |
| BuildKit v0.28.0         | 2026-03-03   | [Release](https://github.com/moby/buildkit/releases/tag/v0.28.0)                                         |
| regctl v0.10.0           | 2025-11-09   | [Release](https://github.com/regclient/regclient/releases/tag/v0.10.0)                                   |
| Node base digest         | 2026-10-06   | [Official Node image](https://hub.docker.com/_/node)                                                     |

Buildx v0.33.0 was published at `2026-03-31T15:32:35Z`; its Linux amd64
asset was updated at `2026-03-31T15:26:07Z`. Supplied independent verification
covers the binary bytes and standalone version, create and build help. The
workflow checks SHA-256 `9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f`
before execution and invokes both create and build through the absolute verified
binary path, retaining the pinned BuildKit image.

## Prepare publication

Before the first push, a repository administrator must create and independently
verify the `dockerhub` environment with deployment branches restricted to `main`,
excluding pull-request refs. Put only `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`
in that environment, with no repository or organization fallback. Precreate the
public `agent-gateway` Docker Hub repository; an empty tag list is supported.
Before the first push, a Docker Hub administrator must configure and verify
immutable tags matching `^sha-[0-9a-f]{40}$`. Listing tags and serializing attempts
cannot close the race between checking and publishing; server-enforced
immutability is required. Never overwrite an existing tag.
Give the token push access to that repository. Pending setup blocks the first
push; workflow conditions do not replace these external restrictions.

PRs and every main push run checks, tests, build, actual package validation and
smoke tests of one linux/amd64 image. CI needs Docker and downloads the checksum-pinned standalone Buildx binary. It keeps the
original OCI archive and uploads one artifact. Builds use the commit timestamp
from `git show -s --format=%ct HEAD` as `SOURCE_DATE_EPOCH` and enable
`rewrite-timestamp=true` on OCI export so same-commit retries preserve the digest.
Validation requires a single OCI image manifest. Its actual config digest is
passed to smoke. Before execution, a classic Docker image ID must equal the
approved config digest. For a containerd store ID, smoke saves that candidate ID
to a temporary Docker archive, reads its single `manifest.json` entry, and hashes
the referenced regular Config member's bytes. Missing, ambiguous, duplicate or
mismatched content fails before execution. Smoke runs only the verified local ID
with `--pull=never`; container identity must equal that ID or the approved config
digest. The original archive checksum is captured before import and smoke and
rechecked before smoke and at handoff. The fresh main-push publisher
has no checkout and downloads the exact artifact ID. It verifies the current
run and attempt, source SHA, archive SHA-256 and imported manifest digest before
the publish step receives environment values.

Publication targets `DOCKERHUB_USERNAME/agent-gateway:sha-<full-source-sha>`.
Same-SHA attempts are serialized. An identical existing digest succeeds; a
conflicting tag fails without overwrite. Registry errors fail publication. Temporary regctl and Docker authentication
use separate paths and are removed on exit.
Success requires the registry manifest digest to equal the checked digest.
Rerun the entire workflow after a failure; stale producer attempts are rejected.

Local validation does not complete external setup or live publication. Verify
the first main-push Actions run and matching registry digest, and confirm the
PR path cannot publish. Later work will build selected packages, inspect their
actual tarballs and publish them to public npm. No npm release occurs now.
