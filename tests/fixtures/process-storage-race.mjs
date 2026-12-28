import fs from "node:fs";
import sqlite from "node:sqlite";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";

const [root, phase] = process.argv.slice(2);
const source = new URL("../../packages/process-storage/src/index.ts", import.meta.url);
const { openStore } = await import(source);
const target = join(root, "target");
const other = join(root, "other");
openStore({ role: "gateway", stateDir: target, create: true }).close();
openStore({ role: "gateway", stateDir: other, create: true }).close();
const file = join(target, "state.sqlite");
const replacement = join(other, "state.sqlite");
const original = fs.readFileSync(file);
const replaced = fs.readFileSync(replacement);
let swapped = false;
function swap() {
  if (swapped) return;
  swapped = true;
  fs.renameSync(file, join(root, "original.sqlite"));
  fs.renameSync(replacement, file);
}
const remove = fs.rmSync;
const NativeDatabase = sqlite.DatabaseSync;
const execute = Reflect.get(NativeDatabase.prototype, "exec");
if (phase === "preflight") {
  fs.rmSync = function (path, options) {
    const result = remove(path, options);
    if (String(path).includes(".storage-inspect-")) swap();
    return result;
  };
} else {
  NativeDatabase.prototype.exec = function (sql) {
    const result = execute.call(this, sql);
    if (sql === "BEGIN IMMEDIATE") swap();
    return result;
  };
}
syncBuiltinESMExports();
let rejected = false;
try {
  openStore({ role: "gateway", stateDir: target });
} catch (error) {
  rejected = /identity changed/.test(error.message);
  console.log("rejection", error.message);
} finally {
  fs.rmSync = remove;
  NativeDatabase.prototype.exec = execute;
  syncBuiltinESMExports();
}
if (
  !swapped ||
  !rejected ||
  !fs.readFileSync(file).equals(replaced) ||
  !fs.readFileSync(join(root, "original.sqlite")).equals(original)
)
  throw new Error(
    JSON.stringify({
      phase,
      swapped,
      rejected,
      replacementUnchanged: fs.readFileSync(file).equals(replaced),
      originalUnchanged: fs.readFileSync(join(root, "original.sqlite")).equals(original),
    }),
  );
console.log("identity replacement rejected: " + phase);
