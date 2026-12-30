# Design

## Context

The working tree already implements the [proposed CLI](proposal.md). The previous entry point dispatched commands by hand and passed raw arguments to a second parser. The installer copies a single executable to `~/.agent-gateway/bin/daemon.mjs`. Both launchd and systemd invoke that copy with `service <installation>`.

The [daemon service delta](specs/system/daemon-service/spec.md) defines the behavior to verify. The separate release work checks whether the packaged executable runs in a clean environment.

## Goals / Non-Goals

**Goals**

- Make a command's declaration, help and action easy to find from its name.
- Keep parsing and help independent of local account access and daemon startup.
- Preserve one executable for terminal use and service installation.

**Non-goals**

- Change gateway command generation, enrollment, the saved configuration format or service supervision.
- Add a plugin loader or migrate the gateway CLI.

## Decisions

### Register each command explicitly

Use Commander directly. Each file under `apps/daemon/src/commands/` defines one command and its action. The registry in `commands/index.ts` lists the registrations in help order, with the hidden service entry last. This keeps the list searchable and lets Commander generate help from the declarations. A hand-written dispatcher required maintaining separate usage text. Filesystem discovery would also require shipping command modules alongside the installed file.

### Parse launch options once

Share the option definitions in `launch-options.ts` between `run` and `setup`. Reject repeated scalar flags while parsing and collect headers in order. Pass typed options directly to the existing preflight checks in `local.ts`. Rebuilding an argument array for a second parser would introduce another set of parsing rules. Leave omitted headers undefined so preflight can reuse the saved headers.

Use Commander's exit override and suppress its default error writer. Default diagnostics can include raw arguments. Let successful help and version requests return normally. Convert parse failures to safe diagnostics and let the executable set the exit status.

### Resolve services only inside actions

Create a strict Awilix container per invocation in `container.ts`. Register the host account and `DaemonService` as lazy singletons. Accessing the account during command registration would make help depend on OS prerequisites. Resolve the service inside the selected action and dispose the container in `finally`, including on failure.

The NestJS prototype required a larger runtime for the same two dependencies. Awilix supports explicit registration and test overrides without a command framework wrapper. `DaemonService` delegates to the existing launch, setup and control functions. It installs signal handlers only for foreground and supervised runs and removes them when the run ends.

### Preserve standalone service startup

Bundle Commander and the portable `awilix/browser` entry with Vite+ and disable code splitting. Explicit registration avoids loading the filesystem discovery machinery from the default Awilix entry. External runtime dependencies would make the installed copy depend on an npm installation directory.

Keep the installation UUID separate from enrollment options. The service reads saved credentials and reports the UUID through local status so setup can distinguish a new process from its predecessor.

## Risks / Trade-offs

- Parser errors could expose credentials → exercise malformed invocations with sentinel values and inspect both output streams.
- A dependency update could introduce additional runtime files → run a staged copy outside the workspace without access to project dependencies.
- The bundle grows with the CLI libraries → keep module discovery disabled and check the standalone build when upgrading dependencies.

## Migration Plan

Ship the same executable name and service arguments. Existing services keep their staged runtime until setup replaces it. No credential migration is required. To roll back, use the previous CLI package. If the staged runtime also needs reverting, stop the service and run the previous package's `setup` with the saved configuration.
