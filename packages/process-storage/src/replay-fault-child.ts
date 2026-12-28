import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "./index.ts";

const [dir, reportPath, agentId, fingerprint, nonce, nowText] = process.argv.slice(2);
if (!dir || !reportPath || !agentId || !fingerprint || !nonce || !nowText)
  throw new Error("Missing replay fault fixture input");
const now = Number(nowText);
if (!Number.isSafeInteger(now)) throw new Error("Invalid replay fault fixture time");

const store = openStore({ role: "gateway", stateDir: dir });
const wal = statSync(join(dir, "state.sqlite-wal"), { bigint: true });
const arm = process.env.STORAGE_ARM;
if (!arm) throw new Error("Missing replay fault arm file");
writeFileSync(arm, `${wal.dev} ${wal.ino}\n`, { flag: "wx", mode: 0o600 });

let returned = false;
let result: boolean | null = null;
let code: number | null = null;
let admittedInCallback = false;
try {
  result = store.transaction((tx) => {
    admittedInCallback = tx.admitAgentNonce({
      agentId,
      fingerprint,
      nonce,
      now,
      expiresAt: now + 30000,
    });
    return admittedInCallback;
  });
  returned = true;
} catch (error) {
  if (error instanceof Error && "errcode" in error && typeof error.errcode === "number")
    code = error.errcode;
}
let retired = false;
try {
  store.transaction(() => undefined);
} catch (error) {
  retired = error instanceof Error && /retired/.test(error.message);
}
try {
  store.close();
} catch {
  // The fault may also affect close. The report concerns the admission result.
}
writeFileSync(reportPath, JSON.stringify({ admittedInCallback, returned, result, code, retired }), {
  flag: "wx",
  mode: 0o600,
});
