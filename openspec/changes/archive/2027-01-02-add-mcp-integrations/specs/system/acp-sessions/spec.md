# Spec Delta

## MODIFIED Requirements

### Requirement: Isolate session context by conversation

Each conversation SHALL have at most one current session. For an initial live prompt the daemon MUST call `session/new` with the bound absolute `cwd` and the session-specific `mcpServers` list defined below. It MUST use the returned opaque session ID for subsequent turns in that context. Session identity MUST be scoped to the owning conversation, daemon, runtime definition and environment revision.

#### Scenario: Two chats share a runtime

- **WHEN** an operator alternates between two conversations for the same agent
- **THEN** each uses its own context and later prompts use that conversation's current session
- **AND** a notification for a different session cannot change either transcript through the wrong connection

#### Scenario: Runtime definition changes under the same ID

- **WHEN** a subsequent turn finds that the launch definition for the same runtime ID changed
- **THEN** the daemon retires the old process and reports that the old context cannot be reused
- **AND** it sends neither the previous session ID nor a prompt to the replacement without the fresh-context decision

### Requirement: Restore the agent's own session

After process loss the daemon SHALL negotiate capabilities again. With a matching binding and saved session ID it MUST prefer `session/resume` when `agentCapabilities.sessionCapabilities.resume` is present and non-null, otherwise use `session/load` only if `agentCapabilities.loadSession` is true. Both requests MUST carry the saved ID, original `cwd` and a newly scoped MCP list for current access. Only a successful setup permits prompting.

#### Scenario: Resume without replay

- **WHEN** the new connection supports both recovery methods
- **THEN** a successful resume continues the same session and dispatches the new prompt once without loading or sending history

#### Scenario: Load with history replay

- **WHEN** only loading is supported and the agent sends earlier messages and tool updates before its load response
- **THEN** none of those updates become new messages, live activity or permission grants
- **AND** the daemon waits for the response before sending the new prompt

#### Scenario: Recovery is unavailable

- **WHEN** neither method is supported or recovery definitively reports the saved session missing, such as `-32002` with matching `data.sessionId`
- **THEN** the daemon reports context loss to `system/turn-api` without creating another session or sending a prompt

#### Scenario: Recovery is inconclusive

- **WHEN** recovery times out, the connection drops or a missing resource cannot be identified as the saved session
- **THEN** the saved binding remains eligible for a later recovery attempt and no fresh session is started

#### Scenario: Recover after access changes

- **WHEN** a process resumes or loads an existing chat after its agent's tool choices changed
- **THEN** the program receives the current session catalog, the original workspace and existing instruction delivery
- **AND** recovery cannot replay any previous invocation, reopen a prior approval or use the retired connection

## ADDED Requirements

### Requirement: Supply only the daemon's session MCP server

For both Built-in and external ACP programs the daemon SHALL send `mcpServers: []` on setup without enabled tools. Otherwise it MUST supply one daemon-controlled local MCP server scoped to the session catalog in `system/mcp-tool-execution`. No external endpoint settings, credentials or operator-supplied launch commands may cross ACP setup. Tool configuration changes MUST NOT force a fresh conversation or invalidate a saved session binding.

#### Scenario: Start or explicitly replace a context

- **WHEN** a program opens a new or confirmed fresh session with enabled tools
- **THEN** it receives only the current local server, can list tools during setup and cannot execute them until the corresponding prompt is authorized
- **AND** external programs supporting only stdio MCP can use that server

#### Scenario: Keep warm sessions isolated

- **WHEN** the same process serves another authorized turn in the same conversation
- **THEN** the local server associates calls with that active turn only and enforces current access even if the program retained an older catalog
- **AND** cancellation ends that turn's invocation rights and closing or evicting the process releases its local connection

#### Scenario: Fail to establish the required server

- **WHEN** the daemon cannot prepare the server or the program rejects MCP during setup
- **THEN** the daemon reports a safe setup error before prompting, preserves any recoverable binding and never silently retries with tools removed
