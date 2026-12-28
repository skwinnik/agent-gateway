# Publish the gateway

Contributors need Linux x64, Node 24, Bash, curl, tar, Python 3.11+ and Git.
Delivery helpers require Bash, Python 3.11+, curl, tar and the GNU coreutils
tools at their standard `/usr/bin` paths, including `realpath`, `sha256sum`,
`stat`, `date`, `mkdir`, `rm` and `chmod`.
Bootstrap the verified pnpm 12.23.0 executable into a new, absent directory
with `bash devops/bootstrap-pnpm.sh <absolute-directory>` and add its `bin` directory to your
shell's PATH. The bootstrap does not require pnpm or Corepack.
The destination must be a canonical absolute path with an existing parent.

From the repository root, run `pnpm install --frozen-lockfile`, `pnpm check`,
`pnpm test`, then `pnpm build`. Installation enforces a strict 1440-minute
minimum release age without exclusions. Tests run before build output exists.
The gateway package builds with local `vp pack`.

Run `bash devops/package.sh <new-context-directory>` after the
build. It packs the actual gateway package, checks the exact two regular-file
members and packed manifest even when Python optimization is enabled, then
copies only `index.mjs` and the Dockerfile into a new context. The command
leaves both files after success and rejects existing or linked destinations.
For full package acceptance, run
`node tests/fixtures/verify-storage-package.mjs --keep-context`. That helper
prints the absolute accepted context path only after successful verification,
cleans state, and retains the same two files it verified for the image build.
CI runs `bash devops/verify-package-context.sh "$RUNNER_TEMP/context"` once.
The wrapper accepts the helper's exact success output and canonical two-file
directory, then moves that verified directory to the Buildx input path. It
stops on verifier failure, unexpected output or changed context shape.
Without `--keep-context`, or on failure, the helper removes its temporary
context.
The Dockerfile contains the full source revision and uses a pinned Node 24 base
with its matching runtime libraries in a scratch final image.

## Review inputs before activation

Review immutable action, executable, builder and base-image pins and their
release dates at least 24 hours before activation. Preserve lockfile integrity
and frozen installation. Unknown release dates block activation. The current
reviewed inputs are recorded below; exact pins live in the workflow, `devops/`
modules and Dockerfile.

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
in that environment, with no repository or organization fallback. Give the token
ordinary registry pull,push access for the intended repository. The publisher
requires both effective grants from Docker Hub's token response; a successful
token response alone does not establish access. Pending environment setup blocks
the first push; workflow conditions do not replace these external restrictions.

Docker Hub can [create a repository on the first real image push](https://docs.docker.com/docker-hub/settings/).
The publisher needs no management/admin access, precreated repository, dummy
image or mandatory immutable-tag configuration. Auto-creation does not prove
public access: publication succeeds only after anonymous verification.

PRs and every main push run checks, tests, build, actual packed-entry acceptance and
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

The workflow invokes checked `devops/` modules as one-line commands. The fresh
publisher resolves only `$/devops/prepare` and `$/devops/publish` from the exact
workflow commit using GitHub.com self-repository actions on a hosted runner
supporting version 2.336.0 or later. Each composite action names its regular
helper files explicitly under its quoted `GITHUB_ACTION_PATH`. The publisher
does not check out the repository or take executable code from the producer
artifact. It imports the archive only as data into a separate temporary layout.
If self-repository action resolution is unavailable, the job stops without a
fallback. Only the final publish action receives environment credentials.

Publication targets `DOCKERHUB_USERNAME/agent-gateway:sha-<full-source-sha>`.
One stable concurrency group serializes participating publishers across commits
and attempts with active cancellation disabled. Actions does not guarantee FIFO
ordering or execution of every pending run.

The publisher requests a token from `auth.docker.io/token` for service
`registry.docker.io` and exactly the intended repository's `pull,push` scope.
It checks the returned JWT's effective repository grants before reading the raw
authenticated `registry-1.docker.io/v2/<namespace>/agent-gateway/tags/list`
response. These HTTPS requests use fixed hosts and refuse redirects.
HTTP 404 with a single structured `NAME_UNKNOWN` error means uncreated for this
exact authenticated request. The fixed path and verified grants establish the
repository identity; optional error `detail` may contain any JSON value. Explicit
`name` or `Name` fields in the error must match the repository, including fields
nested in arrays or objects. HTTP 200 with matching identity and `tags: []` or
`tags: null` means existing-empty. A complete valid nonempty listing without the exact target also
permits copy. Authentication failures, unavailable state, malformed or ambiguous
responses and any pagination `Link` header fail before copy. Paginated listings
are deliberately unsupported rather than treated as complete.

Only the full-SHA target can be written. An identical existing digest skips copy;
a known conflicting digest fails without copy. Pinned regctl copies the original
checked OCI content, then the publisher verifies the tag's digest. Both copied
and identical-existing paths require anonymous raw manifest readback of the exact
tag and checked digest reference, with bytes hashing to the producer's digest.
Anonymous reads use an isolated environment and fresh registry configuration,
with [Docker credential loading and the default helper disabled](https://regclient.org/cli/regctl/config/set/).
They receive no publisher credentials or inherited credential helpers. Temporary authentication is removed
on success, failure and handled termination; tool diagnostics and references
containing the namespace are suppressed.

Consume `docker.io/<namespace>/agent-gateway@sha256:<checked-digest>` after
verification, replacing the placeholders with the published namespace and checked
digest. Serialization coordinates only participating publishers. Checks and copy
are not atomic against external writers, who can race between operations or
change a tag after readback. Detected mismatches fail publication; server-side
immutable tags remain optional additional protection, not an absolute guarantee
provided by this workflow.

A copy can succeed before verification fails. Publication then remains incomplete.
Correct the cause and rerun the entire workflow; stale producer attempts are
rejected. Do not force an overwrite or delete the image as a recovery step.

Local validation does not complete external setup or live publication. Verify
the first main-push Actions run, matching registry digest and anonymous readback
of both references, and confirm the
PR path cannot publish. Later work will build selected packages, inspect their
actual tarballs and publish them to public npm. No npm release occurs now.
