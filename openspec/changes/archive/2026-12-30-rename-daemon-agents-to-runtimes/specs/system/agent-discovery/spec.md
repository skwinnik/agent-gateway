# Spec Delta

## REMOVED Requirements

### Requirement: Discover local launch candidates without executing them

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Rescan the same executable names in the runtime wizard. See `system/runtime-discovery`, “Discover local launch candidates without executing them”.

### Requirement: Browse the official ACP Registry on demand

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Browse the same stable ACP Registry when adding a runtime. See `system/runtime-discovery`, “Browse the official ACP Registry on demand”.

### Requirement: Run Registry packages with the selected host tool

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Keep the reviewed runner, package version and arguments. See `system/runtime-discovery`, “Run Registry packages with the selected host tool”.

### Requirement: Prepare Registry binaries for the daemon host

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Keep existing absolute paths and use the runtime directory for new installations. See `system/runtime-discovery`, “Prepare Registry binaries for the daemon host”.

### Requirement: Share an editable configuration per host account

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Transfer `agents.json` to `runtimes.json` and change only the top-level key to `runtimes`. See `system/runtime-discovery`, “Share an editable configuration per host account”.

### Requirement: Protect concurrent changes and private launch settings

**Reason**: Runtime discovery now owns the host launch contract.

**Migration**: Read the new revision before editing and retain private launch settings. See `system/runtime-discovery`, “Protect concurrent changes and private launch settings”.
