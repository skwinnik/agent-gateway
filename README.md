# Agent Gateway

- [Project overview](public-docs/overview.md)
- [Architecture](docs/architecture.md)

## Run the gateway locally

Use Node.js 24 and pnpm from the repository root. Install dependencies once
on a fresh checkout.

```sh
pnpm install --frozen-lockfile
```

Start the gateway, API and dashboard in one terminal.

```sh
pnpm dev:gateway
```

Open the dashboard URL printed at startup. In a second terminal at the
same worktree root, start the foreground daemon.

```sh
pnpm dev:daemon
```

The daemon registers automatically on first use and keeps its ID on restart.
Repeat both commands in another worktree to run a second pair. Each gateway
chooses available loopback ports and stores its state under that worktree's
private `.dev/` directory. Press Ctrl+C in each terminal to stop the pair.

The original `dev` script is an alias for `dev:gateway`. See the
[worktree guide](public-docs/daemon-setup.md#use-the-local-daemon-build)
for manual enrollment through **Add daemon**, the standalone UI and reset instructions.

## Preview the dashboard

After installing dependencies, run `pnpm storybook` from the repository root.
Open the printed local URL. No application build, gateway or daemon is needed.
Under **Pages**, choose a dashboard area, a screen and a state, or search for
the screen name. Shared navigation examples live under **Pages / Navigation**
and controls under **UI Kit**. On the default port, try
[Daemons / List / Loading](http://127.0.0.1:6006/?path=/story/pages-daemons-list--loading)
or [Button / Disabled](http://127.0.0.1:6006/?path=/story/ui-kit-button--disabled).

Copy the address bar URL to share a state. Reloading starts it again with
fresh synthetic data. Use **Backend** to interrupt or restore updates and the
viewport menu to compare screen sizes. See the
[dashboard preview walkthrough](docs/architecture.md#dashboard-previews).
