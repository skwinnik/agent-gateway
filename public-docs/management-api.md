# Manage daemons over HTTP

Open the [dashboard](http://127.0.0.1:8080/) on the gateway host or use the
same API from a script. The [interactive reference](http://127.0.0.1:8080/docs)
runs locally. Expand the list operation, choose **Try it out**, then **Execute**.

**There is no management login.** Anyone who can reach the listener can
view all daemons, issue enrollment commands, permanently delete records
and run software as connected daemon accounts. Keep the listener on loopback
or behind an authenticating proxy. HTTP carries commands and settings in cleartext.
Keep the public WSS proxy separate.

If you use a reverse proxy, authenticate every path including the API,
events and reference. Terminate TLS and validate the public Host and browser
Origin against your allowed external origin before forwarding. For a gateway
on its default loopback listener, set the upstream Host to `127.0.0.1:8080`
and rewrite a validated browser Origin to `http://127.0.0.1:8080`. Keep
Origin absent for direct clients that omit it. Forwarded headers do not
override gateway checks. Disable request body logging and allow time for
runtime operations and long-lived events.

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

## Delete a daemon by ID

**Deletion is permanent.** The gateway disconnects the host and invalidates
its key and any unused setup token. The service and saved configuration
remain on the host. To keep the ID for recovery, use
[revocation](daemon-setup.md#check-or-restore-access).

Use the `api` and `id` variables from the creation example. Check the full
ID and name first. Names can repeat.

```sh
curl -fsS "$api/daemons/$id" | jq '{daemonId, name, state}'
```

Send this request only when you are ready to remove that record. The API
acts immediately without a confirmation prompt.

```sh
curl -fsS -X DELETE -o /dev/null -w '%{http_code}\n' "$api/daemons/$id"
```

Success returns HTTP 204 with an empty body. The command prints the status.

```text
204
```

A lookup or another deletion of that ID returns HTTP 404 with
`daemon_not_found`. If the response was lost, check the ID again.
See [how to reuse the host](daemon-setup.md#delete-a-daemon-from-the-gateway)
to enroll it under a new ID.

## Watch connections

Use Server-Sent Events (SSE) to watch registration, disconnection and
deletion without polling. A deleted ID disappears from the next snapshot,
even if the daemon was pending or offline. Run this in the same shell and
press Ctrl+C to disconnect.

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

## Manage runtimes on one connected host

If you used the earlier canary, replace the daemon paths `/agents`,
`/agent-candidates` and `/agent-registry` with `/runtimes`,
`/runtime-candidates` and `/runtime-registry`. Use `runtimeId` for the
saved ID and `runtimes` for the collection. Handle `runtime_not_found`
in place of `agent_not_found`. The old routes have no aliases.
[Transfer the saved settings](runtimes.md#transfer-settings-from-a-canary-build)
and read a fresh revision before writing.

Use the daemon ID from the earlier example. Read the current revision, scan local programs and browse the stable Registry. These requests leave programs stopped.

```sh
host="$api/daemons/$id"
runtimes=$(curl -fsS "$host/runtimes")
revision=$(printf '%s' "$runtimes" | jq -r .revision)
printf '%s' "$runtimes" | jq .runtimes
curl -fsS "$host/runtime-candidates" | jq .
curl -fsS "$host/runtime-registry" | jq '.choices[] | {registryId, version, distribution, reference, reason}'
```

Each runtime can include `lastCheck` with a `status` of `passed` or `failed`. A failure includes a safe error `code`. An absent `lastCheck` means the daemon has no recorded result for that runtime and its current settings. Checking a saved runtime leaves the configuration revision unchanged.

For a detected selection, copy its ID and fingerprint and set the kind to `detected`. For a Registry selection, copy the registryId, version, distribution and fingerprint and set the kind to `registry`. Review the source and any missing digest first. A reason indicates an unavailable distribution. The [interactive reference](http://127.0.0.1:8080/docs) shows each request shape.

The following requests execute software on the selected host. Substitute the absolute path of a trusted ACP program on that host. Use an unused ID. Keep JSON bodies within 32 KiB. Arguments and environment values stay out of responses. Avoid putting secrets in shell history.

```sh
program=/opt/tools/my-agent
body=$(jq -nc --arg cmd "$program" '{runtimeId:"demo",selection:{kind:"custom",command:$cmd}}')
saved=$(curl -fsS -H 'Content-Type: application/json' -d "$body" "$host/runtimes?revision=$revision")
printf '%s' "$saved" | jq .
revision=$(printf '%s' "$saved" | jq -r .revision)
curl -fsS -X POST "$host/runtimes/demo/check" | jq .
```

A successful check confirms ACP v1 initialization only. To change the runtime, send its complete replacement. Omitted settings are cleared.

```sh
body=$(jq -nc --arg cmd "$program" '{selection:{kind:"custom",command:$cmd,env:{AGENT_PROFILE:"work"}}}')
saved=$(curl -fsS -X PUT -H 'Content-Type: application/json' -d "$body" "$host/runtimes/demo?revision=$revision")
printf '%s' "$saved" | jq .
revision=$(printf '%s' "$saved" | jq -r .revision)
```

Remove the example runtime while retaining installed software.

```sh
curl -fsS -X DELETE "$host/runtimes/demo?revision=$revision" | jq .
```

An HTTP 503 with `unsupported_daemon` means the runtime extension is unavailable.
[Check the versions and proxy settings](daemon-setup.md#start-the-gateway).
An HTTP 404 with `runtime_not_found` means the selected ID is missing on this
daemon. Refresh the list and check the host and runtime IDs.

On HTTP 409, inspect `error.code`. For `duplicate_id`, choose a different ID or explicitly replace the existing one. For `stale_revision`, read the runtimes again and review intervening edits. For `selection_changed`, repeat discovery before confirming. On `outcome_unknown` or a lost HTTP reply, refresh the list before taking further action. Never automatically repeat a launch or mutation. See [check results](runtimes.md#interpret-a-check) for recovery steps.
