# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit separate channel origin

Adapter checks SHALL be enabled only with `GATEWAY_CHANNEL_HOST` set to a canonical lowercase DNS name without port, distinct from the administrative Host and configured agent origin, together with complete administration and writable gateway v4 or v5 storage. The external channel origin SHALL use HTTPS. Absent configuration SHALL leave the adapter route at 404; invalid explicit configuration SHALL fail before listen without opening storage.

#### Scenario: Origin is absent or invalid

- **WHEN** the setting is absent, malformed, equal to another gateway Host or lacks required administration or storage
- **THEN** absence leaves existing serving behavior intact, while invalid explicit configuration prevents startup without exposing configured values

#### Scenario: Raw Host mismatch

- **WHEN** a request presents a mismatched, repeated or forwarded substitute Host
- **THEN** it gains no adapter authority
