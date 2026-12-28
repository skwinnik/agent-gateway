import { lookup } from "node:dns";
import type { LookupOptions } from "node:dns";

function optionsFrom(value: unknown): LookupOptions | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (Object.keys(value).some((key) => !["family", "hints", "all", "verbatim"].includes(key)))
    return null;
  const family = "family" in value ? value.family : undefined;
  const hints = "hints" in value ? value.hints : undefined;
  const all = "all" in value ? value.all : undefined;
  const verbatim = "verbatim" in value ? value.verbatim : undefined;
  if (
    (family !== undefined && family !== 0 && family !== 4 && family !== 6) ||
    (hints !== undefined && (typeof hints !== "number" || !Number.isInteger(hints))) ||
    (all !== undefined && typeof all !== "boolean") ||
    (verbatim !== undefined && typeof verbatim !== "boolean")
  )
    return null;
  return {
    ...(family !== undefined ? { family } : {}),
    ...(hints !== undefined ? { hints } : {}),
    ...(all !== undefined ? { all } : {}),
    ...(verbatim !== undefined ? { verbatim } : {}),
  };
}

export function runDnsChild(): void {
  if (process.env.AGENT_GATEWAY_LOOKUP_CHILD !== "1") return;
  if (process.argv.length !== 2 || !process.channel || !process.send)
    throw new Error("Lookup channel unavailable");
  process.channel.ref();
  process.once("message", (message: unknown) => {
    if (
      typeof message !== "object" ||
      message === null ||
      Array.isArray(message) ||
      !("hostname" in message) ||
      typeof message.hostname !== "string" ||
      message.hostname.length === 0 ||
      message.hostname.length > 253 ||
      !("options" in message)
    )
      throw new Error("Invalid lookup request");
    const options = optionsFrom(message.options);
    if (!options) throw new Error("Invalid lookup options");
    lookup(message.hostname, options, (error, address, family) => {
      process.send?.(error ? { ok: false } : { ok: true, address, family }, () =>
        process.disconnect(),
      );
    });
  });
}
