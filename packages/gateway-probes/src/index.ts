export const HEALTH_PATH = "/healthz";
export const REVISION_PATH = "/revision";
export const HEALTH_BODY = "ok";

export function isRevision(value: unknown): value is string {
  return typeof value === "string" && value.length === 40 && /^[a-f0-9]+$/.test(value);
}
