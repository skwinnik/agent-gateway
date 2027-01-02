# Connect a daemon

Choose `run` for a terminal or container. Choose `setup` for automatic
startup at desktop login on macOS or at boot on Linux. Both modes use the
same credentials for one non-root account. You need Node.js 24 or later and npm.
The regular CLI and service share one daemon per account on a host.
[Worktree development](#use-the-local-daemon-build) supports additional
foreground daemons under the same account.

The examples use `0.1.0`. Substitute your [chosen release](releases.md)
of the gateway and daemon.

## Check commands and version

You can check the daemon CLI before connecting to a gateway. Help and
version checks work without credentials or an installed service.

List the available commands.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 --help
```

If the list includes `help [command]`, add `--help` after any command to
inspect its options without running it.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 run --help
npx -y @skwinnik/agent-gateway-daemon@0.1.0 setup --help
```

Print the version of the CLI that npm runs.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 --version
```

## Start the gateway

If you already have a running gateway, skip this step. To start from a
checkout on this computer, [use the local daemon build](#use-the-local-daemon-build).

Management uses a separate HTTP listener on loopback port 8080. It has
no login. Anyone with access can create and permanently delete daemons
and run software as a connected daemon account. Keep this port private
and check that it is available before starting or upgrading. See the
[management guide](management-api.md) for a different port or an SSH tunnel.

Start the HTTPS listener with a certificate and private key in
PEM format. By default it listens on loopback port 8443. Forward WebSocket
upgrades from the public endpoint to that listener over TLS, preserving
the path and the WebSocket subprotocol offers and response. Enrollment uses
`agent-gateway.v1`. Allow replies up to 1 MiB. Forward all registration
offers in the daemon's order of preference.

1. `agent-gateway.v1.sessions.assistants.models.mcp`
2. `agent-gateway.v1.sessions.assistants.models.debug`
3. `agent-gateway.v1.sessions.assistants.models`
4. `agent-gateway.v1.sessions.assistants`
5. `agent-gateway.v1.sessions.steering`
6. `agent-gateway.v1.sessions`
7. `agent-gateway.v1.runtimes`
8. `agent-gateway.v1`

Update the proxy first. Upgrade Gateway and the daemon in either order.
They select the first shared offer on each connection. Keep the existing enrollment.

Upgrade both peers before enabling [MCP tools](mcp.md). Only the first offer
supports Ask or Allow. An all-disabled connection works with earlier peers.
The first two offers support [live Debug](chats.md). The first three support
[listing models](providers.md). With the fourth, enter the model ID manually.
All four support **Built-in**, **None** workspaces and chat instructions.
The first six support external chats with a host path and no Gateway
instructions. The seventh supports remote runtime management only.
The last lets the host register and stay online.

If an online host reports `unsupported_daemon`, check both versions and the
proxy's `Sec-WebSocket-Protocol` request and response headers. Reconnect
after restoring the required offer.

[Transfer canary settings](runtimes.md#transfer-settings-from-a-canary-build)
before adding runtimes on a previously configured host.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 serve --url 'wss://gateway.example.com/daemon/ws' \
  --cert '<certificate-path>' --key '<private-key-path>'
```

For a direct listener, set `--host` and `--port` to the desired interface and
port. Preserve `~/.agent-gateway-server/gateway.db` across gateway restarts.

### Use a development certificate on this computer

Run the gateway and daemon under the same OS account. Bind WSS to loopback
and use the same host and port in the URL. The certificate must be valid
for that host. For example, use a certificate with the IP address
`127.0.0.1` in its subject alternative names for this command.

```sh
gateway serve --host 127.0.0.1 --port 8444 --url 'wss://127.0.0.1:8444/ws' \
  --cert ./cert.pem --key ./key.pem
```

Copy the entire command from the dashboard or CLI. For a self-signed
certificate the npm command includes `NODE_EXTRA_CA_CERTS` for the daemon process.
The gateway keeps a public copy of the server certificate in its private
directory while running. The daemon checks the certificate and hostname
on each connection, including after a gateway restart.

Automatic discovery works with `localhost`, `127.0.0.1` and `[::1]`.
Use matching builds with this feature for service startup and restarts
without flags. The published 0.1.0 daemon needs the certificate environment
variable on every launch. For other hosts, separate containers or a TLS
proxy, use a certificate trusted by the daemon host.

### Use the local daemon build

Run a separate gateway and daemon in each worktree. Use Node.js 24 and
pnpm. Install dependencies once at the root of each fresh checkout.

```sh
pnpm install --frozen-lockfile
```

In the first terminal, start the gateway, API and dashboard.

```sh
pnpm dev:gateway
```

Open the **Dashboard** URL printed by that terminal. The gateway chooses
available loopback ports, generates its own TLS certificate and prints the
daemon command. The original `dev` script is an alias for `dev:gateway`.

In a second terminal at the same worktree root, start the daemon.

```sh
pnpm dev:daemon
```

The first run creates **Local** and registers it automatically. Check that
**Local** shows **Online** on the Daemons page. Repeat the same command after stopping
the daemon to reuse its key, ID and [runtimes](runtimes.md#manage-runtimes-in-a-worktree).
If the gateway restarts on a new port, running daemons find it again.
Open the new dashboard URL if it changed.

Dashboard edits reload automatically. Press Ctrl+C in the relevant terminal
and restart that process after editing the server or daemon. You can run
a separate dashboard against this worktree's gateway.

```sh
pnpm dev:ui
```

Set `GATEWAY_MANAGEMENT_URL` to an explicit management origin to use a
different gateway. Without it, start the gateway in this worktree first.

#### Test manual enrollment

The command contains a private, single-use token. Keep it out of logs and
shared shell history.

1. Open **Daemons** at the printed URL, choose **Add daemon** and enter a name.
2. Choose **Create daemon** and **Copy**. Worktree connections run in the foreground.
3. Run the entire command on this computer within 15 minutes. Its `--dir`
   selects the issuing checkout even from a terminal in another worktree.
4. Check **Daemon registered** and the new ID. The default daemon can stay
   online throughout the test.

To resume a stopped manual daemon, replace the placeholder with its ID and
run this from the issuing worktree.

```sh
pnpm dev:daemon --id '<manual-id>'
```

#### Recover a worktree connection

If the token expires, enrollment is interrupted or a key is rejected,
look up the existing ID in the [daemon records](management-api.md#create-and-inspect-a-daemon). Stop the affected daemon. From the
same worktree, request a replacement and run the new command privately.

```sh
pnpm dev:gateway reconnect '<id>' run
```

If you deleted the record, its ID cannot be recovered. Stop the affected
daemon and move its private `config.json` aside. Restart the default
daemon to enroll again or create a new manual record in the dashboard.

#### Reset one worktree

Each checkout starts empty. It leaves the installed gateway and daemon in
`~/.agent-gateway-server/` and `~/.agent-gateway/` untouched. Inside
`.dev/`, the gateway uses `gateway/`, **Local** uses `daemon/` and each
manual daemon uses `manual/<id>/`. Keep these directories private.

**A full reset discards the database, chats, keys and runtime installations
in this worktree.** Stop its gateway, daemons and standalone dashboard
before removing only this checkout's `.dev/` directory. Start both
applications again for a fresh environment.

#### Test service installation with a built gateway

This workflow uses the regular account storage and service identity.
Stop any conflicting regular installation first. Build the checkout.

```sh
pnpm build
```

Supply your own URL and TLS files, as in the
[local certificate example](#use-a-development-certificate-on-this-computer).

```sh
node apps/gateway/dist/index.mjs serve --dev --host 127.0.0.1 --port 8444 \
  --url 'wss://127.0.0.1:8444/ws' --cert ./cert.pem --key ./key.pem
```

Both `run` and `setup` commands from this gateway use the local
`apps/daemon/dist/index.mjs` build. Check the
[service prerequisites](#install-a-background-service) before installing.

### Start a gateway container

Replace `0.1.0` with your chosen version. Both images run as the `node` user.
Keep the named volumes across replacements. If you use existing directories,
make them private (mode `0700`) and owned by the image user (UID 1000).

Put `cert.pem` and `key.pem` in a local `tls` directory. Allow the image
user to read them and restrict access to the private key. The gateway image
starts the CLI directly. Bind all interfaces inside the container and publish
the port on loopback for a reverse proxy running on the host.

```sh
docker run -d --name gateway -p 127.0.0.1:8443:8443 \
  -v "$PWD/tls:/tls:ro" -v gateway-data:/home/node/.agent-gateway-server \
  'skwinnik/gateway:0.1.0' serve --host 0.0.0.0 \
  --url 'wss://gateway.example.com/daemon/ws' --cert /tls/cert.pem --key /tls/key.pem
```

This example publishes only WSS. To use the dashboard, follow the
[management port mapping example](management-api.md#reach-the-gateway)
when starting the container.

For CLI administration, run the CLI inside the running container as its default
user. Use this form for all gateway commands below. Protect the single-use
token in the output.

```sh
docker exec gateway gateway create 'Build Mac' run
docker exec gateway gateway status '<id>'
```

To replace the gateway, stop and remove its container, then repeat the
start command with the same volume and TLS mount.

```sh
docker stop gateway
docker rm gateway
```

## Add a daemon in the dashboard

Use **All**, **Online**, **Pending** or **Offline** above the table to filter
hosts. Search by name or daemon ID. If two rows have the same name, paste
the full ID and choose **All** to find the right host in any state.

The command contains a private, single-use token. Use a private terminal
on the host and keep the command out of logs and shared shell history.

1. Open the [Daemons page](http://127.0.0.1:8080/) on the gateway host
   or through your SSH tunnel. Choose **Add daemon** above the table and enter a name.
2. Choose **Run in foreground** (`run`) for a terminal or container, or
   **Install as a service** (`setup`) for automatic startup. For a service,
   [check the prerequisites](#install-a-background-service) first.
3. Choose **Create daemon**. Keep the **Waiting for host** dialog open.
4. Choose **Copy** and run the complete command on the host before the
   displayed expiry, 15 minutes after creation. If the browser blocks copying,
   copy the selected text manually.
5. Wait for **Daemon registered** and save the ID. Choose **Done**
   and search for that ID in **Daemons**. Confirm that the row shows
   **Online** with the host OS and version.

Closing the dialog or refreshing the page discards the command. If the
request failed or the command expired, look up the pending ID in the
[daemon records](management-api.md#create-and-inspect-a-daemon) first.
[Get a replacement with the CLI](#check-or-restore-access) for that ID.
Creating another daemon assigns a new ID.

If live updates stop, the table keeps the last reported states. Wait for
the dashboard header to show **Online** or choose **Retry** to obtain a fresh snapshot.

## Create a daemon on the gateway with the CLI

Run the gateway CLI on the same host and under the account running the
gateway. It uses that account's private socket. Choose one launch mode.
The command contains a single-use token that expires in 15 minutes. Keep it
private and out of shared terminal history.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 create 'Build Mac' run
```

For direct service installation, select `setup` instead.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 create 'Build Mac' setup
```

Save the ID from the first line. Copy the second line to the host. Keep
the exact daemon version printed by the server, including any canary
suffix. Even a newer admin CLI returns the running server's version.

Use `--url` and `--token` at most once each with `run` or `setup`. If you
repeat either flag, the CLI reports the duplicate and exits before it
contacts the gateway. Remove the duplicate and retry with the same token
if it is still valid.

The examples below use a placeholder for the single-use token.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 run --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 setup --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

## Run in a terminal

Use the gateway's initial `run` command above. Wait for the daemon ID and
`online` on stdout. Errors go to stderr. Press Ctrl+C to stop the daemon.
It keeps its key, endpoint and headers in `~/.agent-gateway/config.json`.
Start it again without the consumed token.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 run
```

## Run in a Linux container

The daemon image starts the CLI directly. Use `run` to keep it in the
foreground inside the container. Choose the image paired with the gateway
and copy the URL and token from its command. Anyone who can inspect the
container can see its arguments. Keep the volume private and never run two
containers against it at once.

```sh
docker run --name build-daemon -d -v daemon-data:/home/node/.agent-gateway \
  'skwinnik/daemon:0.1.0' run \
  --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

The daemon needs no TTY and ignores closed stdin. Collect both standard
streams with the container logs. Either SIGINT or SIGTERM cancels retries,
closes the connection and releases the instance lock.

```sh
docker logs build-daemon
docker stop --signal SIGTERM build-daemon
docker rm build-daemon
```

Start the replacement with the saved volume and no enrollment arguments.

```sh
docker run --name build-daemon -d -v daemon-data:/home/node/.agent-gateway \
  'skwinnik/daemon:0.1.0' run
```

## Install a background service

Run the CLI as your regular user. Check the requirements for your operating
system before requesting a token.

- **macOS** — Sign in to the desktop with the account that will run the
  daemon. You can then install and manage it over SSH without sudo or a
  password prompt. Closing SSH leaves the LaunchAgent running. Signing out
  of the desktop stops it. It starts again at the next desktop login.
- **Linux** — The systemd system service runs under your account after
  logout and starts at boot. Installation and service management require
  sudo access. Over SSH, allocate a terminal if sudo needs a password.

An SSH session alone does not provide a macOS desktop session. If the
account is signed out, `setup` exits before exchanging the token. Use
`run` in the foreground or sign in to the desktop and retry setup while
the token is still valid.

Use the gateway's initial `setup` command for a new host. If you already
tried `run`, stop it with Ctrl+C and install from the same account without
requesting another token.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 setup
```

On macOS, setup writes `~/Library/LaunchAgents/com.agent-gateway.daemon.plist`.
Both platforms install the daemon and its built-in runtime together under
`~/.agent-gateway/bin/releases/`. To upgrade, repeat setup with the new
package version from the same account. Setup checks the installed files
before deciding whether to restart a healthy service. It keeps your
enrollment and session data. The service runs independently of the npx
cache and shell profiles. Keep Node.js and the home directory available
at startup. An online daemon does not guarantee access to keychain credentials.

Setup waits up to 30 seconds for registration. If the key was saved but
installation failed, correct the local problem and repeat setup without a
token. If registration timed out, the installed service may still reconnect.

## Manage the local service

Inspect the service state, live process and local logs even during an outage.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 status
npx -y @skwinnik/agent-gateway-daemon@0.1.0 logs
```

To switch back to the terminal, stop the service first. The foreground
process leaves the service stopped.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 stop
npx -y @skwinnik/agent-gateway-daemon@0.1.0 run
```

After Ctrl+C, start the installed service again.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 start
```

To replace a running service process with one using the saved settings,
restart it.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 restart
```

Uninstall stops the service and removes automatic startup and the staged
daemon executable. It retains `~/.agent-gateway/config.json` and
`~/.agent-gateway/daemon.log`. Protect the saved key and headers.
To retire the host, also [delete its gateway record](#delete-a-daemon-from-the-gateway).

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 uninstall
```

## Check or restore access

On the gateway, replace `<id>` with the saved daemon ID.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 status '<id>'
```

If you lose the command or need to replace a key, request a new command
for the same ID. Choose `run` or `setup`. This cancels the previous unused
token. The existing key works until the host exchanges the new token.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 reconnect '<id>' run
```

To disconnect the host immediately and invalidate its key and any outstanding
token, revoke access. The gateway retains the ID and name for recovery.

```sh
npx -y @skwinnik/agent-gateway@0.1.0 revoke '<id>'
```

## Delete a daemon from the gateway

**Deletion is permanent.** You can delete a pending, online or offline
daemon. The gateway disconnects the host and invalidates its key and any
unused setup token. All agents on this daemon immediately become unavailable.
Their existing chats, including archived chats, become permanently read-only.
To keep the ID and chat permissions for later recovery,
[revoke access](#check-or-restore-access) instead.

1. On the **Daemons** page, search for the full ID. Names can repeat.
2. Choose **Delete daemon** at the end of the row (the trash icon). Check the name and ID in
   the confirmation dialog.
3. Choose **Cancel** to keep the record or **Delete daemon** to remove it.
   The row disappears from all connected dashboards. Any open connection
   command for that ID disappears too.

You can also [delete by ID over HTTP](management-api.md#delete-a-daemon-by-id).
Deletion leaves the service and local files on the host. To remove the
service, [uninstall it locally](#manage-the-local-service).

To reuse the host, stop the foreground process or installed service first.
The host still expects the old ID, even after uninstall. Move
`~/.agent-gateway/config.json` to a private backup location and protect
it because it can contain proxy credentials. For a container, start with
a fresh configuration volume. [Add a new daemon](#add-a-daemon-in-the-dashboard)
and run its new command with any required proxy headers. Reusing the name
still creates a new ID. In **Agents**, edit each affected agent, choose
the new daemon and a configured runtime, check the workspace and save the
binding. Start a new chat. Existing chats keep their original host details.

## Connect through a proxy

Header values can appear in shell history and process listings. Use a
private terminal and protect the configuration directory. The proxy may
forward the headers to the gateway.

Repeat `--header` once per distinct field with `run` or `setup`. The daemon
rejects duplicate header names even if the capitalization differs.

```sh
npx -y @skwinnik/agent-gateway-daemon@0.1.0 run --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>' \
  --header 'Authorization: Bearer <proxy-token>' \
  --header 'X-Access: <account>:<secret>'
```

The host sends these headers during enrollment, startup and every reconnect.
The gateway authenticates the daemon separately. Omit the headers to reuse
them for the saved endpoint. Supplying any headers replaces the entire set.
Use the final WSS URL with a trusted certificate. Redirects fail.

## Diagnose a connection

The gateway shows `pending` until the first registration, even after enrollment.
An acknowledged connection is `online`. A previously registered daemon is
`offline` when disconnected. Online status only confirms connectivity.

- **HTTP 401 or 403 during the handshake** means the proxy refused access.
  Check the proxy credentials. The daemon has yet to send its token or key.
- **Invalid or expired token** means the gateway rejected enrollment.
  If the ID still exists, obtain a fresh command for it. Do the same if
  the exchange result was lost or the key could not be saved.
- **Disconnected** means the daemon will retry with its saved key. The delay
  between attempts grows to at most 60 seconds.
- **Action required** means the gateway rejected the saved key. The process
  suspends retries. Stop it and check the ID on the gateway. If the record
  exists, run a replacement command for that ID. If it was deleted,
  [enroll the host under a new ID](#delete-a-daemon-from-the-gateway).

## Choose where runtimes execute

The [runtime commands](runtimes.md#use-the-daemon-cli) report the account, home and execution mode. With the daemon stopped, **direct** uses your current environment. A running foreground daemon reports **run** and a staged service reports **service**. Both accept local requests through the account's private `runtimes.sock` socket even when disconnected. If an older daemon holds the daemon process lock, stop it or upgrade it first.

**Built-in** needs no host login. Keep the entire private
`/home/node/.agent-gateway` volume across daemon container replacements.
It holds the daemon identity, saved sessions and workspace records. Only enroll
hosts you trust with the selected provider key and additional headers.

For [Workspace](runtimes.md#choose-a-workspace) set to **None**, keep the OS temporary directory writable by the daemon. A replacement container can recover a saved session with an empty working directory. Temporary files can disappear even when the state volume survives. For **Host path**, mount the directory at the same absolute path in each container and check read and traversal permissions as the daemon user.

For external runtimes, install ACP programs and configure provider access in the environment that will execute them. Shell profile settings may be absent from a service. Check again after installing or restarting a service. In a container, install the tools in the image and keep the volume mounted at `/home/node/.agent-gateway` across replacements. Executables saved outside the volume must also exist in the new image.

For a running daemon container named `daemon`, check its runtimes inside the container.

```sh
docker exec daemon agent-gateway-daemon runtimes list
docker exec daemon agent-gateway-daemon runtimes check
```
