import { spawn } from "node:child_process";
import { isIP } from "node:net";
import type { LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";
import { fileURLToPath } from "node:url";

function validResponse(value: unknown, all: boolean): string | LookupAddress[] | null {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("ok" in value) ||
    value.ok !== true ||
    !("address" in value)
  )
    return null;
  if (all) {
    if (!Array.isArray(value.address) || value.address.length < 1 || value.address.length > 64)
      return null;
    const addresses: LookupAddress[] = [];
    for (const item of value.address) {
      if (
        typeof item !== "object" ||
        item === null ||
        Array.isArray(item) ||
        !("address" in item) ||
        typeof item.address !== "string" ||
        !("family" in item) ||
        (item.family !== 4 && item.family !== 6) ||
        isIP(item.address) !== item.family
      )
        return null;
      addresses.push({ address: item.address, family: item.family });
    }
    return addresses;
  }
  if (
    typeof value.address !== "string" ||
    isIP(value.address) === 0 ||
    !("family" in value) ||
    (value.family !== 4 && value.family !== 6) ||
    isIP(value.address) !== value.family
  )
    return null;
  return value.address;
}

export function createIsolatedLookup(signal: AbortSignal): {
  lookup: LookupFunction;
  drained(): Promise<void>;
} {
  const children = new Set<Promise<void>>();
  const lookup: LookupFunction = (hostname, options, callback) => {
    if (signal.aborted) {
      callback(new Error("Lookup cancelled"), "", 4);
      return;
    }
    const childEntry = fileURLToPath(
      import.meta.url.endsWith(".ts")
        ? new URL("./dns-entry.ts", import.meta.url)
        : import.meta.url,
    );
    const child = spawn(process.execPath, [childEntry], {
      env: { AGENT_GATEWAY_LOOKUP_CHILD: "1" },
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let answer: unknown;
    let failed = false;
    const abort = () => child.kill("SIGKILL");
    const deadline = setTimeout(abort, 5000);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    child.once("error", () => {
      failed = true;
    });
    child.on("message", (message: unknown) => {
      if (answer !== undefined) {
        failed = true;
        child.kill("SIGKILL");
        return;
      }
      answer = message;
    });
    const closed = new Promise<void>((resolve) =>
      child.once("close", (code) => {
        clearTimeout(deadline);
        signal.removeEventListener("abort", abort);
        const address =
          !failed && !signal.aborted && code === 0
            ? validResponse(answer, options.all === true)
            : null;
        if (!address) callback(new Error("Lookup unavailable"), "", 4);
        else if (typeof address === "string") callback(null, address, isIP(address));
        else callback(null, address);
        resolve();
      }),
    );
    children.add(closed);
    void closed.then(() => children.delete(closed));
    child.send({ hostname, options }, (error) => {
      if (error) {
        failed = true;
        child.kill("SIGKILL");
      }
    });
  };
  return {
    lookup,
    async drained() {
      await Promise.all(children);
    },
  };
}
