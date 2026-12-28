import { isIP } from "node:net";

export function validHostOrigin(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 261) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.origin === value &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      parsed.pathname === "/" &&
      !parsed.search &&
      !parsed.hash &&
      isIP(parsed.hostname) === 0 &&
      parsed.hostname.length <= 253 &&
      parsed.hostname
        .split(".")
        .every(
          (label) =>
            label.length > 0 &&
            label.length <= 63 &&
            /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label),
        )
    );
  } catch {
    return false;
  }
}
