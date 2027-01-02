# Spec Delta

## MODIFIED Requirements

### Requirement: Validate interactive decisions at the time of use

For every pending permission (including Gateway MCP reviews) and fresh-context choice the gateway SHALL offer eligible users a Telegram review and the operator a simultaneous Chats review. Each action MUST bind to the originating bot, location, user authority, active turn, specific pending decision, valid option and expiry. The gateway MUST verify the current actor, reject stale or unrelated actions and share the single winning decision with `system/turn-api`.

#### Scenario: Disable Telegram review during a pending decision

- **WHEN** the effective setting changes to **Nobody** while a permission or fresh-context choice is pending
- **THEN** Telegram offers no further review actions and previously issued buttons and links cannot resolve that choice
- **AND** the pending choice remains actionable through the dashboard and management API until resolved, cancelled or expired

#### Scenario: Inspect before granting access

- **WHEN** an authorized participant reviews a tool request in Telegram
- **THEN** they can inspect the complete safe operation, command, paths and offered scopes before explicitly selecting an option
- **AND** every offered option is available to the same eligible reviewer, including persistent allowance and refusal
- **AND** group members without decision rights cannot retrieve protected review details or submit a choice through the shared prompt

#### Scenario: Replace lost context

- **WHEN** an eligible participant reviews a fresh-context choice in Telegram
- **THEN** the review identifies the pending message and explains that a fresh session uses it with any original chat instructions and no earlier history
- **AND** the explanation is the same with or without instructions and reveals neither their contents nor their mode
- **AND** confirmation sends the pending message once under `system/acp-sessions` without injecting earlier history, grants or waiting corrections
- **AND** declining or timing out never starts the replacement

#### Scenario: Compete with the operator

- **WHEN** a Telegram participant and a management client answer the same request concurrently
- **THEN** at most one valid choice takes effect and both surfaces show the resolution or that the choice is no longer available
- **AND** an expired, copied, forged, revoked or repeated action cannot grant access, including after restart or Stop

#### Scenario: Review an MCP call from a group

- **WHEN** an Ask tool is requested for a group or topic
- **THEN** only an eligible reviewer opening the protected private review can see the server, tool and safe arguments in Telegram and choose one of the one-time options from `system/turn-api`
- **AND** ordinary tool progress in the source chat retains only action type and status, without arguments or results
- **AND** loss of review rights prevents that participant from acting and revoking the tool invalidates pending buttons and links for everyone
