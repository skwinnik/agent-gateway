# Proposal

## Why

Operators need to check a daemon command before running it, especially when it can install a service or consume a single-use token. The existing host CLI contract leaves command help and the handling of malformed arguments unspecified.

## What Changes

- List the eight public operations when the operator requests help or provides no command. Show usage and options for each command through `<command> --help`.
- Let operators inspect help and the installed version without reading local credentials, contacting the gateway or changing service state.
- Keep the service manager's startup command out of the public command list. Preserve its existing installation ID and saved configuration.
- Reject invalid command syntax before performing the requested operation. Reject duplicate `--url` and `--token` options, keep `--header` repeatable and avoid echoing sensitive values in errors.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `system/daemon-service` — Define the public help surface, the internal service invocation and safe rejection of invalid arguments.

## Impact

Operators can inspect `run --help` and `setup --help` before enrollment. Help formatting and argument error messages change. Existing gateway commands, successful command output, saved credentials and installed service definitions remain compatible.

The change covers the CLI, dependencies, tests and standalone build in `apps/daemon`. The current working tree already contains the implementation. Review it against this contract and update `public-docs/daemon-setup.md` with help examples and the rules for repeated options. Gateway provisioning, the connection protocol and release automation stay unchanged.
