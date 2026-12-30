# Proposal

## Why

Operators need a browser workflow to connect hosts, monitor the fleet and remove abandoned registrations or retired hosts. Scripts and other clients need a public API for every management operation the dashboard offers.

## What Changes

- Ship a Daemons dashboard with the gateway. Show all known daemons, including those created through the CLI, and update connection states as hosts register, disconnect and return.
- Let an operator name a daemon, choose `run` or `setup`, copy the expiring command and watch the same record come online.
- Let operators permanently delete a pending, online or offline daemon by ID. The dashboard asks for confirmation before deletion. The gateway ends access and removes the record from all live views.
- Make the versioned public management API the contract for every current and future dashboard operation. Start with daemon creation, listing, lookup, deletion and live events. Publish OpenAPI and interactive documentation with the gateway.
- Serve the dashboard and API together on a separately configurable management listener. Start on loopback by default, with no management login. The daemon endpoint keeps its existing authentication and registration protocol.
- Keep the local CLI available. Replacement commands and revocation remain CLI operations in this change. Agent execution, messaging and integrations are outside this scope.

## Capabilities

### New Capabilities

- `system/gateway-management-api` — Public API coverage for dashboard operations, access boundaries, versioned HTTP contracts, credential handling and live updates.

### Modified Capabilities

- `domain/daemon-onboarding` — Let operators provision a host from the dashboard or an external client, copy the selected command, follow the connection and delete the record when it is no longer needed.

## Impact

Operators can onboard or retire a host without opening a shell on the gateway. Anyone who can reach the management listener can view the fleet, issue enrollment commands and permanently delete daemons, including connected ones. Deployments must keep this listener within a trusted network boundary.

Deletion invalidates the daemon key and any outstanding setup token. It leaves the host's service and saved configuration in place. Operators who need to preserve the ID for later recovery can still use `gateway revoke`.

`apps/gateway` gains a React client, a management HTTP server and a shared set of operations for the API and CLI. The existing npm package and Docker image include the dashboard and API documentation. The daemon, its saved credentials, the WSS protocol and existing gateway records remain compatible.

Update `docs/architecture.md` and `public-docs/overview.md` to cover management access and deletion. Extend `public-docs/daemon-setup.md` with the dashboard workflow, recovery steps and the effects of deletion on the host. Include connectivity, exposure risks, the API reference and a deletion example in `public-docs/management-api.md`.
