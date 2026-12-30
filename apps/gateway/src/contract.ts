import { daemonId } from "@agent-gateway/protocol";
import { z } from "zod";

export const mode = z.enum(["run", "setup"]);
export const maxBodyBytes = 4096;
const name = z
  .string()
  .min(1)
  .max(128)
  .regex(/^(?![\s\S]*\p{Cc})(?=[\s\S]*\S)/u)
  .describe("1–128 characters, with at least one non-space character and no control characters.");
export const creation = z.strictObject({ name, mode });
const daemon = z.strictObject({
  daemonId,
  name,
  state: z.enum(["pending", "online", "offline"]),
  os: z.enum(["darwin", "linux"]).nullable(),
  version: z.string().min(1).max(64).nullable(),
});
const created = z.strictObject({
  daemonId,
  name,
  state: z.literal("pending"),
  command: z.string().describe("Single-use enrollment command. Keep it private."),
  expiresAt: z.iso.datetime().describe("UTC expiry, 15 minutes after issuance."),
});
const collection = z.strictObject({ daemons: z.array(daemon) });
export type Daemon = z.infer<typeof daemon>;
export type Creation = z.infer<typeof creation>;
export type Created = z.infer<typeof created>;

export const failures = {
  400: {
    code: "invalid_request",
    message: "Check the daemon ID or provide a valid name and mode as JSON.",
  },
  403: { code: "forbidden", message: "Host or origin is not allowed." },
  404: { code: "daemon_not_found", message: "No daemon has that ID." },
  500: { code: "internal_error", message: "The gateway could not complete this request." },
} as const;

const path = "/api/v1/daemons";
export const api = {
  events: {
    method: "GET",
    path: "/api/v1/events",
    status: 200,
    event: "daemons",
    result: collection,
    summary: "Watch current daemon snapshots",
  },
  list: { method: "GET", path, status: 200, result: collection, summary: "List all daemons" },
  detail: {
    method: "GET",
    path: path + "/{daemonId}",
    status: 200,
    result: daemon,
    summary: "Inspect one daemon",
  },
  create: {
    method: "POST",
    path,
    status: 201,
    input: creation,
    result: created,
    summary: "Create a daemon and issue its command once",
  },
} as const;
