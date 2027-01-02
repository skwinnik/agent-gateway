# Spec Delta

## ADDED Requirements

### Requirement: Identify MCP calls in the conversation stream

`GET /events?include=mcp` under the conversation path SHALL include the server display name and exact remote tool name for new calls resolved by Gateway under `system/mcp-tool-execution`. Snapshots and turn events MUST associate those names with the same call ID, position and current status. The only new data retained in activity history MUST be the two names. The default v1 stream MUST keep its existing shape.

#### Scenario: Resolve an invocation during a turn

- **WHEN** Gateway accepts an Ask or Allow invocation for a known target
- **THEN** the opted-in stream identifies the call by its configured server and remote tool before review or dispatch
- **AND** if the runtime already reported progress for that call, the identified activity replaces the placeholder at the same position

#### Scenario: Complete two calls to the same tool

- **WHEN** calls with distinct IDs to the same server and tool settle in reverse order
- **THEN** each update preserves the names and original position of its own call
- **AND** a late runtime update cannot replace the Gateway outcome, including a refusal or uncertain result

#### Scenario: Reconnect after a catalog change

- **WHEN** a client reconnects with the option after a server rename, removal or Gateway restart
- **THEN** the snapshot retains the names recorded at invocation and the latest committed outcome
- **AND** records without a resolved identity remain readable without backfilling names or replaying calls

#### Scenario: Keep invocation data private

- **WHEN** a call carries arguments and returns a result
- **THEN** the saved and streamed activity excludes arguments, result bodies, credentials, endpoint settings and model aliases
- **AND** the existing pending MCP permission contract still supplies safe review details until resolution

#### Scenario: Preserve the default stream

- **WHEN** clients subscribe with and without `include=mcp` to the same conversation
- **THEN** both receive matching cursor and call updates, and only the opted-in stream adds the names to activity
- **AND** duplicate, unknown or invalid query parameters return HTTP 400 with `invalid_request`
