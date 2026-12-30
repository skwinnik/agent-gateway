# Spec Delta

## REMOVED Requirements

### Requirement: Configure the same agents locally and remotely

**Reason**: The daemon configures runtimes. Agent now identifies the gateway's logical assistant.

**Migration**: Use the Runtimes view and `runtimes configure`, `list`, `check` and `remove` under the new command group. See `domain/runtime-onboarding`, “Configure the same runtimes locally and remotely”.

### Requirement: Choose how to add an agent

**Reason**: The daemon configures runtimes. Agent now identifies the gateway's logical assistant.

**Migration**: Choose the same detected, Registry or custom source in Add runtime. See `domain/runtime-onboarding`, “Choose how to add a runtime”.

### Requirement: Keep the selected configuration after a successful check

**Reason**: The daemon configures runtimes. Agent now identifies the gateway's logical assistant.

**Migration**: Keep the same local ID and transfer its launch settings to the runtime file. See `domain/runtime-onboarding`, “Keep the selected configuration after a successful check”.

### Requirement: Distinguish compatibility from connectivity and provider access

**Reason**: The daemon configures runtimes. Agent now identifies the gateway's logical assistant.

**Migration**: Read the ACP result on each runtime. See `domain/runtime-onboarding`, “Distinguish compatibility from connectivity and provider access”.
