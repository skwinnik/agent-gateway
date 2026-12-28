import { isAbsolute, normalize } from "node:path";
import type { StorageRole } from "./types.ts";

export function validStateDir(value: unknown): value is string {
  return (
    typeof value === "string" &&
    isAbsolute(value) &&
    value !== "/" &&
    !value.endsWith("/") &&
    normalize(value) === value &&
    !Array.from(value).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    !value.split("/").some((part) => part === "." || part === "..")
  );
}

export async function storageCommand(role: StorageRole, args: string[]): Promise<number> {
  if (
    args.length !== 4 ||
    args[0] !== "storage" ||
    !["init", "status"].includes(args[1]) ||
    args[2] !== "--state-dir" ||
    !validStateDir(args[3])
  ) {
    console.error(
      "Invalid arguments. Usage: storage <init|status> --state-dir <absolute-directory>",
    );
    return 1;
  }
  try {
    const { openStore, inspectStore } = await import("./index.ts");
    if (args[1] === "init") {
      const store = openStore({ role, stateDir: args[3], create: true });
      store.close();
      console.log(`${role}: storage initialized`);
    } else {
      const metadata = inspectStore({ role, stateDir: args[3] });
      console.log(
        JSON.stringify({
          role: metadata.role,
          schemaVersion: metadata.schemaVersion,
          journalMode: metadata.journalMode,
          validation: "valid",
        }),
      );
    }
    return 0;
  } catch (error) {
    console.error(
      `${role}: storage ${error instanceof Error && error.message === "Storage missing" ? "missing" : "unavailable"}`,
    );
    return 1;
  }
}
