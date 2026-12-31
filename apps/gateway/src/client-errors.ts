import type { AssignmentConflict } from "./telegram/policy";

export class ManagementError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly conflict?: AssignmentConflict,
  ) {
    super(message);
  }
}
export class DaemonNotFound extends Error {}
