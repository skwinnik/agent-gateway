# Spec Delta

## REMOVED Requirements

### Requirement: Expose agent operations through the public management API

**Reason**: The canary API for host launches is superseded by runtime management before its first stable release.

**Migration**: Use the runtime operations in the updated v1 OpenAPI document. See `system/runtime-management-api`, “Expose runtime operations through the public management API”.

### Requirement: Read configuration and discover candidates

**Reason**: The canary API for host launches is superseded by runtime management before its first stable release.

**Migration**: Replace `/agents`, `/agent-candidates` and `/agent-registry` with `/runtimes`, `/runtime-candidates` and `/runtime-registry` and read `runtimes` and `runtimeId`. See `system/runtime-management-api`, “Read configuration and discover candidates”.

### Requirement: Change one reviewed agent at a time

**Reason**: The canary API for host launches is superseded by runtime management before its first stable release.

**Migration**: Use POST on `/runtimes` and PUT or DELETE on `/runtimes/{runtimeId}` with the current revision. See `system/runtime-management-api`, “Change one reviewed runtime at a time”.

### Requirement: Check a configured agent independently

**Reason**: The canary API for host launches is superseded by runtime management before its first stable release.

**Migration**: Send POST to `/runtimes/{runtimeId}/check`. See `system/runtime-management-api`, “Check a configured runtime independently”.

### Requirement: Return actionable failures without replay

**Reason**: The canary API for host launches is superseded by runtime management before its first stable release.

**Migration**: Handle `runtime_not_found` in place of `agent_not_found` and preserve existing retry rules. See `system/runtime-management-api`, “Return actionable failures without replay”.
