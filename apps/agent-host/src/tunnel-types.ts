import type { HostObservation, HostObservationSource } from "./host-observation.ts";
export type RetryReason = "network" | "dial-timeout" | "heartbeat-timeout" | "overload";
export type PauseReason =
  | "configuration"
  | "credentials"
  | "trust"
  | "authentication"
  | "protocol"
  | "superseded"
  | "access-revoked";
export type TunnelFailure = Readonly<
  { retry: true; reason: RetryReason } | { retry: false; reason: PauseReason }
>;
export type AttemptEvents = Readonly<{
  phase(phase: "initializing" | "ready" | "closing"): void;
  failed(failure: TunnelFailure): void;
}>;
export type TunnelAttempt = (
  signal: AbortSignal,
  events: AttemptEvents,
  observation: HostObservationSource,
) => Promise<TunnelFailure>;

// Internal ownership seam. Only the process lifecycle can start/close execution;
// transport generations never receive this owner. There is no CLI or wire switch.
// close gets two seconds to drain; terminate must synchronously stop remaining
// resources (for child jobs, kill and detach their local listeners/handles).
export type ExecutionOwner = Readonly<{
  start(observation: HostObservation): Readonly<{ close(): Promise<void>; terminate(): void }>;
}>;
