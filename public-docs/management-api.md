# Manage daemons over HTTP

Open the [dashboard](http://127.0.0.1:8080/) on the gateway host or use the
same API from a script. The [interactive reference](http://127.0.0.1:8080/docs)
runs locally. Expand the list operation, choose **Try it out**, then **Execute**.

**There is no management login.** Anyone who can reach the listener can
view all daemons and issue enrollment commands. Keep it on loopback or
isolate it on a trusted network. HTTP carries commands in cleartext.
Keep the public WSS proxy separate.

## Reach the gateway

[Start the gateway](daemon-setup.md#start-the-gateway). Management defaults to
`127.0.0.1` on port `8080`. Use `--management-host` and `--management-port`
to change these independently of the daemon listener. If the port is taken,
startup fails. The `--url` value still supplies the WSS address for hosts.

For remote access, leave management on loopback. Replace the SSH destination
and run this on your computer. Keep the tunnel open while using the links above.

```sh
ssh -N -L 127.0.0.1:8080:127.0.0.1:8080 operator@gateway.example.com
```

For Docker, follow the [container prerequisites](daemon-setup.md#start-a-gateway-container).
Publish management only on host loopback. The gateway warns because it listens
on every interface inside the container. Only share its container network with
trusted workloads. Replace the version and WSS URL for your installation.

```sh
docker run -d --name gateway -p 127.0.0.1:8443:8443 -p 127.0.0.1:8080:8080 \
  -v "$PWD/tls:/tls:ro" -v gateway-data:/home/node/.agent-gateway-server \
  'skwinnik/gateway:0.1.0' serve --host 0.0.0.0 --management-host 0.0.0.0 \
  --url 'wss://gateway.example.com/daemon/ws' --cert /tls/cert.pem --key /tls/key.pem
```

## Create and inspect a daemon

These examples use curl and jq. Set the base URL in one shell and fetch the
OpenAPI document. Direct clients need no cookies or Origin header. Browser
requests must use the management origin.

```sh
api=http://127.0.0.1:8080/api/v1
curl -fsS "$api/openapi.json" | jq '.paths | keys'
```

Choose `run` for foreground use or `setup` for a service. Send a nonblank
name of up to 128 characters without control characters. Keep the JSON
body within 4096 bytes.

The HTTP 201 response contains the only copy of the command. Use a private
terminal, keep the output out of logs and [run the command on the host](daemon-setup.md#run-in-a-terminal)
before the UTC time in `expiresAt`. The token works once and expires after
15 minutes.

For a [local development certificate](daemon-setup.md#use-a-development-certificate-on-this-computer),
keep the full command, including any certificate setting for the daemon.
When the gateway runs with `--dev`, the command uses the
[local daemon build](daemon-setup.md#use-the-local-daemon-build) on the gateway host.

```sh
created=$(curl -fsS -H 'Content-Type: application/json' \
  -d '{"name":"Build Mac","mode":"run"}' "$api/daemons")
id=$(printf '%s' "$created" | jq -r .daemonId)
printf '%s' "$created" | jq -r '.expiresAt, .command'
unset created
```

List all records and check the same ID. A new daemon stays `pending` until
its first registration. An `online` record includes the current OS and
version. These fields return to null when the host goes `offline`.

```sh
curl -fsS "$api/daemons" | jq .
curl -fsS "$api/daemons/$id" | jq .
```

If creation times out, list records before trying again. A second request
creates a second ID. For a lost or expired command,
[issue a replacement for the existing ID](daemon-setup.md#check-or-restore-access)
through the private CLI. Reads never return the original command.

## Watch connections

Use Server-Sent Events (SSE) to watch registration and disconnection without
polling. Run this in the same shell and press Ctrl+C to disconnect.

```sh
curl -fsSN "$api/events"
```

Each connection starts with a `daemons` event. On an empty gateway it looks
like this.

```text
event: daemons
data: {"daemons":[]}
```

Replace the entire list with the JSON in each event. Match records by
`daemonId` because names can repeat. Ignore comment lines beginning with
a colon. During a stream outage, treat the last view as stale. Reconnect
with the same request after an interruption or gateway restart. The first
snapshot includes changes you missed, with no cursor or replay required.
