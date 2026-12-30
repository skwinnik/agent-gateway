# Connect a daemon

Choose `run` for a terminal or container. Choose `setup` for automatic
startup at desktop login on macOS or at boot on Linux. Both modes use the
same credentials for one non-root account. You need Node.js 24 or later and npm.
Only one daemon can run per account on a host.

## Check commands and version

You can check the daemon CLI before connecting to a gateway. Help and
version checks work without credentials or an installed service.

List the available commands.

```sh
npx -y @agent-gateway/daemon --help
```

Add `--help` after any command to inspect its options without running it.

```sh
npx -y @agent-gateway/daemon run --help
npx -y @agent-gateway/daemon setup --help
```

Print the version of the CLI that npm runs.

```sh
npx -y @agent-gateway/daemon --version
```

## Start the gateway

If you already have a running gateway, skip this step. From the built
repository, start the HTTPS listener with a certificate and private key in
PEM format. By default it listens on loopback port 8443. Forward WebSocket
upgrades from the public endpoint to that listener over TLS, preserving
the path and the `agent-gateway.v1` subprotocol.

```sh
node apps/gateway/dist/index.mjs serve --url 'wss://gateway.example.com/daemon/ws' \
  --cert '<certificate-path>' --key '<private-key-path>'
```

For a direct listener, set `--host` and `--port` to the desired interface and
port. Preserve `~/.agent-gateway-server/gateway.db` across gateway restarts.

## Create a daemon on the gateway

Use `--url` and `--token` at most once each with `run` or `setup`. If you
repeat either flag, the CLI reports the duplicate and exits before it
contacts the gateway. Remove the duplicate and retry with the same token
if it is still valid.

Run the gateway CLI from the built repository under the account running the
gateway. It uses that account's private socket. Choose one launch mode.
The command contains a single-use token that expires in 15 minutes. Keep it
private and out of shared terminal history.

```sh
node apps/gateway/dist/index.mjs create 'Build Mac' run
```

For direct service installation, select `setup` instead.

```sh
node apps/gateway/dist/index.mjs create 'Build Mac' setup
```

Save the ID from the first line. Copy the second line to the host. The
following examples use placeholders. The npx examples require the package
to be installed locally or available from your npm registry.

```sh
npx -y @agent-gateway/daemon run --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

```sh
npx -y @agent-gateway/daemon setup --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

## Run in a terminal

Use the gateway's initial `run` command above. Wait for the daemon ID and
`online` on stdout. Errors go to stderr. Press Ctrl+C to stop the daemon.
It keeps its key, endpoint and headers in `~/.agent-gateway/config.json`.
Start it again without the consumed token.

```sh
npx -y @agent-gateway/daemon run
```

## Run in a Linux container

Use an image with Node.js, the installed daemon executable on PATH and a
non-root account. Mount a persistent volume at that account's
`~/.agent-gateway`. The directory must belong to that user with mode
`0700`. Keep the same UID and volume across replacements. Never run two
containers against one configuration at once.

Set the executable as the main process. The following example assumes the
image uses a non-root account with home directory `/home/node` and the
volume is already writable by that account. Replace the image, URL and token.

```sh
docker run --name build-daemon -d -v daemon-data:/home/node/.agent-gateway \
  --entrypoint agent-gateway-daemon '<image>' run \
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
  --entrypoint agent-gateway-daemon '<image>' run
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
npx -y @agent-gateway/daemon setup
```

On macOS, setup writes `~/Library/LaunchAgents/com.agent-gateway.daemon.plist`.
Both platforms use a local copy of the runtime in `~/.agent-gateway/bin`
without loading shell profiles. Keep Node.js and the home directory available
at startup. An online daemon does not guarantee access to keychain credentials.

Setup waits up to 30 seconds for registration. If the key was saved but
installation failed, correct the local problem and repeat setup without a
token. If registration timed out, the installed service may still reconnect.

## Manage the local service

Inspect the service state, live process and local logs even during an outage.

```sh
npx -y @agent-gateway/daemon status
npx -y @agent-gateway/daemon logs
```

To switch back to the terminal, stop the service first. The foreground
process leaves the service stopped.

```sh
npx -y @agent-gateway/daemon stop
npx -y @agent-gateway/daemon run
```

After Ctrl+C, start the installed service again.

```sh
npx -y @agent-gateway/daemon start
```

To replace a running service process with one using the saved settings,
restart it.

```sh
npx -y @agent-gateway/daemon restart
```

Uninstall stops the service and removes automatic startup and the staged
runtime. It retains `~/.agent-gateway/config.json` and
`~/.agent-gateway/daemon.log`. Protect the saved key and headers.
Revoke access separately on the gateway if you are retiring the host.

```sh
npx -y @agent-gateway/daemon uninstall
```

## Check or restore access

On the gateway, replace `<id>` with the saved daemon ID.

```sh
node apps/gateway/dist/index.mjs status '<id>'
```

If you lose the command or need to replace a key, request a new command
for the same ID. Choose `run` or `setup`. This cancels the previous unused
token. The existing key works until the host exchanges the new token.

```sh
node apps/gateway/dist/index.mjs reconnect '<id>' run
```

To disconnect the host immediately and invalidate its key and any outstanding
token, revoke access. The gateway retains the ID and name for recovery.

```sh
node apps/gateway/dist/index.mjs revoke '<id>'
```

## Connect through a proxy

Header values can appear in shell history and process listings. Use a
private terminal and protect the configuration directory. The proxy may
forward the headers to the gateway.

Repeat `--header` once per distinct field with `run` or `setup`. The daemon
rejects duplicate header names even if the capitalization differs.

```sh
npx -y @agent-gateway/daemon run --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>' \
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
  Obtain a fresh command for the same ID. Do the same if the exchange result
  was lost or the key could not be saved.
- **Disconnected** means the daemon will retry with its saved key. The delay
  between attempts grows to at most 60 seconds.
- **Action required** means the gateway rejected the saved key. The process
  suspends retries. Stop it, request a replacement command on the gateway
  and run that command on the host.
