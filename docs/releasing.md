# Releasing Agent Gateway

## Before opening a PR

Use Node.js 24 and the pnpm version in the root `package.json`. Run
`pnpm install --frozen-lockfile` from the root of your clone, then
`pnpm exec vp hooks status`. The Vite+ dispatcher runs formatting and lint
checks on staged files and checks the commit message with commitlint.
Fix the reported files, stage the intended changes again and retry.
Use `pnpm check`, `pnpm test` and `pnpm build` for the full project checks.

Use a Conventional Commit subject for each commit and the PR title.
Include a type, an optional scope, an optional `!` and a short description.
Keep the subject within 100 characters.

```text
fix: retry registration
feat(gateway): add routes
feat(protocol)!: replace a message
chore(main): release 0.1.0
```

The largest applicable change since the preceding stable release wins for both apps.

| Change                                                            | Before 1.0 | From 1.0 |
| ----------------------------------------------------------------- | ---------- | -------- |
| `!` or `BREAKING CHANGE:` footer on any type                      | Minor      | Major    |
| `feat`                                                            | Minor      | Minor    |
| `fix`, `perf`, `revert`                                           | Patch      | Patch    |
| `build`, `chore`, `ci`, `docs`, `refactor`, `style`, `test` alone | None       | None     |

## Verify the packaged pair

Follow [the verification workflow](../.github/workflows/verify.yml) from a full checkout with tags. Run the project checks above. CI stamps the version before the root build for a canary. For a local check, leave the checkout version unchanged. Use Node.js 24, OpenSSL and a non-root account. Run the image steps on both Linux architectures, setting `ARCH` to `amd64` or `arm64` as appropriate.

```sh
RUNNER_TEMP=$(mktemp -d)
GITHUB_SHA=$(git rev-parse HEAD)
ARCH=arm64
export GITHUB_SHA
node scripts/release/pack.ts "$RUNNER_TEMP/packages"
node scripts/release/images.ts "$RUNNER_TEMP/packages" "$ARCH" "$GITHUB_SHA"
DOCKER_NAMESPACE=skwinnik node scripts/release/smoke.ts "$ARCH" "$GITHUB_SHA"
```

Packing checks the two public identities, installs both archives offline with an empty cache and disabled scripts, and measures installed daemon bytes and cold startup. An isolated account home and a local model fixture exercise Pi discovery, initialization, two named keys, streaming with no tools and a separate MCP lookup through the packaged adapter. The model and MCP fixtures run locally.

Both image jobs use those same archives. They compare the CLI, runtime, metadata and notices with the archive, check non-root execution and time a cold Pi check. The smoke test reuses the saved volumes, verifies recovered context and checks logs and daemon storage for synthetic credentials. It also checks registration with the previous stable daemon when a stable tag exists. Investigate failures before promotion. These commands do not publish.

Before rolling back a deployment, stop Pi work and preserve the current database, matching key files and daemon volumes. Roll back daemons first. Coordinate restores with operators to reconcile later writes and Telegram receipts. See [operator rollback steps](../public-docs/releases.md#upgrade-and-roll-back).

## Configure GitHub

Allow only squash merging and set the default squash message to the pull
request title and description. Protect `main` against direct pushes. Require
an up-to-date PR and set required approvals to zero. Require `title`,
`verify / project` and both `verify / images` checks for all PRs, including bot PRs. Check
these names against the checks shown on the first PR. Enable the Linux
AMD64 and ARM64 hosted runners.

Keep the validated title as the squash subject. A footer in an intermediate
commit can disappear during squash. Put `!` in the PR title or copy the
`BREAKING CHANGE:` footer into the PR description after a blank line.
Check that the final squash message includes it before confirming the merge.

## Maintain the Release PR

Install a GitHub App on this repository only. Grant read and write access
to Contents, Pull requests and Issues for the release branch, PR and labels.
Set repository variables `RELEASE_APP_ID` and `RELEASE_BOT` (the exact bot
login including `[bot]`). Store the app key as `RELEASE_APP_PRIVATE_KEY`
in the `release-management` environment. Allow deployments only from `main`.
Use the app to trigger normal PR checks on bot updates. Restrict writes to
`release-please--branches--main` to this app. Review workflow and release
tooling changes before merging. Keep the bot subject to the merge requirements.

The workflow requires a recorded stable version on both the merge commit
and its parent. Check each revision independently. For example, when
`.release-please-manifest.json` contains `{".":"0.1.0"}`, both app versions,
`version.txt` and the newest entry in `CHANGELOG.md` must say `0.1.0`.
That entry must include release notes. An empty record stops publication.
Ordinary merges preserve the release metadata. A Release PR moves the
version forward for both apps.

To request 1.0 explicitly, review a squash message with this footer after
a blank line.

```text
chore: promote product

Release-As: 1.0.0
```

Check the proposed version in both app manifests, `version.txt` and
`.release-please-manifest.json`. Read the new entry in `CHANGELOG.md` as
the public release notes. Resolve any discrepancies before merging.
For example, after `0.2.0`, a gateway fix proposes `0.2.1` for both apps.
A subsequent feature changes the same PR to `0.3.0`. Merge the up-to-date
Release PR only when ready to publish that stable version.

## Choose a channel and retry a build

The Release workflow verifies the squash commit, PR and source tree at
the event SHA. A verified Release PR goes to stable only. Every other
verified merge, including documentation, builds a canary and refreshes the
PR. With a committed `0.2.0`, workflow run 42 builds `0.2.1-canary.42`
even while a PR proposes `0.3.0`. Only the CI build checkout gets the suffix.

Re-run the original workflow run for a retry. Keep its SHA, workflow run
number and saved inputs together. Do not start a new run at the current
branch tip to recover a different merge.

The intermediate `packages`, `amd64` and `arm64` artifacts expire after
one day. The combined `release-<run-id>` artifact uses the repository's
default retention period and contains everything needed for publication.

- If verification failed before saving the combined artifact and the
  intermediate files expired, rerun all jobs of the original run to
  rebuild and verify both packages and images.
- If publication started, use the saved combined artifact even when the
  intermediate files have expired. If that artifact is missing or expired,
  stop and recover the original inputs or issue a corrective release.
  Never replace the published build with a rebuild.

## Set up the registries

1. Create the GitHub environment `publication` and restrict deployments to
   `main`. Only the `publish` job needs `id-token: write`. Keep registry
   credentials out of repository-wide secrets and `release-management`.
2. In the npm settings for both `@skwinnik/agent-gateway` and
   `@skwinnik/agent-gateway-daemon`, add a
   [trusted publisher](https://docs.npmjs.com/trusted-publishers/).
   Select GitHub Actions, owner `skwinnik`, repository `agent-gateway`,
   workflow filename `release.yml` and environment `publication`. Allow
   both `npm publish` and `npm dist-tag`. Complete the first publication
   within two days to activate each connection.
3. Use the npm CLI pinned in the root workspace through `pnpm exec`.
   It exchanges the job's OIDC identity for short-lived credentials.
   No npm secret is required. Keep each package's `repository.url`
   aligned with the GitHub repository for provenance.
4. Create public `daemon` and `gateway` repositories on Docker Hub. Set
   the repository variable `DOCKER_NAMESPACE` to the owning user or organization
   without a registry prefix. The previous-daemon check uses this public value.
   Set `DOCKER_USERNAME` to the publishing account and grant it read and write
   access to both repositories. Protect exact version and commit tags from
   replacement while allowing channel and minor tags to move.
5. Store a dedicated Docker Hub token as the `DOCKER_TOKEN` secret in
   `publication`. For a personal account, choose Read & Write without
   Delete or Cloud Sandboxes. Setting expiration to None avoids scheduled
   renewal. This token can write to all repositories the account can
   access. Replace it if exposed and revoke the old token after verifying
   the replacement. Check the environment restrictions and squash settings
   before enabling the Release workflow.

## Verify and recover a publication

The project job checks the code and installs each packed CLI offline.
The image jobs compare both bundles and exercise enrollment and replacement
with disposable TLS and volumes. They also reconnect the previous stable
daemon using its saved credentials. This check needs full Git history and
anonymous access to the preceding stable daemon image.

Each npm upload uses `staging-stable` or `staging-canary`. These tags
persist across runs and can point to an older or incomplete pair.
Recover by exact version, source commit and artifact digests. Ignore the
staging tags when deciding whether to reuse an upload or advance a channel.

For both channels, the workflow uses the exit status of `npm publish`
and `npm dist-tag add`. A failed command stops the run. After successful
updates, the publisher verifies the Docker tags and a stable run can
create the Git tag and GitHub Release.

npm may still be scanning either package when the run finishes. Check
the public versions and tags separately after scanning. A delay alone
does not require a rerun.

Download the original run's `release-<run-id>` artifact. Retain it through
the recovery window. Compare `manifest.json` with the event SHA, channel,
version, both package integrity values and both multi-platform index
digests. For each app, set `package` to its npm name and `app` to its image
name. Substitute the version and Docker namespace.
Use the exact Docker version for stable or `sha-<full-commit>` for canary.

| `package`                        | `app`     |
| -------------------------------- | --------- |
| `@skwinnik/agent-gateway`        | `gateway` |
| `@skwinnik/agent-gateway-daemon` | `daemon`  |

```sh
npm view "$package@$version" dist.integrity agentGatewayCommit
npm dist-tag ls "$package"
skopeo inspect --raw "docker://docker.io/$namespace/$app:$tag" | sha256sum
```

Check that both images have the expected platforms. Repeat the digest
check for `latest` and the stable minor tag, or for `canary`. Verify
anonymous pulls. Confirm the other channel has not changed. For stable,
check the Git tag's commit, public notes and `autorelease: tagged` label.

If Docker fails after npm succeeds, keep the exact npm versions.
Resolve the cause and rerun the original run.
It downloads the saved inputs, verifies existing content and fills in
missing uploads. If promotion stopped halfway, inspect the reported tag
updates and read both registries before retrying. The retry repairs
missing aliases and completes stable finalization.
An older run skips promotion if a newer commit already owns the channel.

Stop on a digest conflict, unrecognized source or missing original inputs.
Inspect the affected name, tag, digest and source commit. Preserve existing
versions and Git history. Recover the original verified inputs or issue
a corrective release. Never force a fixed tag onto different bytes.

### Optional cleanup of legacy npm tags

Leave legacy tags in place during recovery. For a separate cleanup, pause
publication and wait for all active runs to finish. Review each package
independently. Only remove a tag named `staging-<sha>` with 40 lowercase
hex digits after confirming that the version's `agentGatewayCommit` matches
that SHA and no pending retry needs it. Keep `staging-stable`,
`staging-canary`, every other tag and all published versions.

## Roll back a channel

Pause publishing and wait for active writers to finish. Record all current
targets. From the last verified manifest for this channel, select the prior
npm version and each image's own index digest. Check the fixed tags first.
Authenticate the CLIs with authorized maintainer credentials. Repeat for
each app with `channel` set to `latest` or `canary`.

```sh
npm dist-tag add "$package@$version" "$channel"
skopeo copy --all --preserve-digests \
  "docker://docker.io/$namespace/$app@$digest" \
  "docker://docker.io/$namespace/$app:$channel"
```

For stable, reconcile any affected minor alias with the last verified
digest in that minor line. Verify all targets again. Leave fixed versions,
commit tags and GitHub Releases intact. Existing installations keep their
runtime. Issue a corrective release before resuming normal publication.
