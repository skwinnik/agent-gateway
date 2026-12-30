# Tasks

The working tree already contains the CLI refactor. Verify it against the [daemon service delta](specs/system/daemon-service/spec.md) and close any gaps before marking tasks complete.

## 1. Command discovery and invocation

- [x] 1.1 Check the explicit Commander registry against `docs/architecture.md` and the command files. Verify root help with and without `--help` lists all eight public operations and omits `service`.
- [x] 1.2 Extend `apps/daemon/src/cli.spec.ts` to cover help for all six local controls alongside `run` and `setup`. Assert each command shows its own usage, skips account lookup and performs no action.
- [x] 1.3 Verify the Awilix lifecycle in the CLI tests. Confirm `--version` prints only the package version without account lookup and a failed launch disposes resolved dependencies and removes signal listeners.
- [x] 1.4 Use the public-docs skill to update `public-docs/daemon-setup.md` with root help, command help and version examples. Check the examples against the daemon executable without credentials.

## 2. Launch flags and error handling

- [x] 2.1 Check the shared parser and preflight tests for both launch modes. Assert duplicate `--url` and `--token` options identify the repeated flag in either syntax, distinct headers retain their order and omitted headers reuse saved values.
- [x] 2.2 Verify unknown commands, unknown flags, missing values and extra arguments fail before dispatch in `cli.spec.ts`. Check the executable exits nonzero, writes a diagnostic to stderr and keeps test token and header values out of both streams.
- [x] 2.3 Use the public-docs skill to update `public-docs/daemon-setup.md` with the single-value rules for `--url` and `--token`. Verify the proxy example uses one `--header` per distinct field and only placeholder credentials.

## 3. Installed service compatibility

- [x] 3.1 Verify the CLI and service tests accept exactly one UUIDv4 installation ID, reject launch flags and preserve the arguments generated for launchd and systemd. Check that the launch and setup tests cover saved credentials and matching the live installation ID.
- [x] 3.2 Run `pnpm check`, `pnpm test` and `pnpm build` from the workspace root. Confirm all pass and `apps/daemon/dist/index.mjs` is the only file needed for installation.
- [x] 3.3 Exercise the staged file outside the workspace with an isolated account and test gateway. Confirm service mode registers with saved credentials, reports the supplied installation ID in local status and releases its lock on termination.
