import { strict as assert } from "node:assert";
import { pathToFileURL } from "node:url";

const [bundle, stateDir] = process.argv.slice(2);
if (!bundle || !stateDir) throw new Error("Missing storage bundle fixture arguments");
const loaded: unknown = await import(pathToFileURL(bundle).href);
if (
  typeof loaded !== "object" ||
  loaded === null ||
  !("openStore" in loaded) ||
  typeof loaded.openStore !== "function" ||
  !("inspectStore" in loaded) ||
  typeof loaded.inspectStore !== "function"
)
  throw new Error("Invalid storage bundle exports");

const store: unknown = loaded.openStore({ role: "gateway", stateDir, create: true });
if (
  typeof store !== "object" ||
  store === null ||
  !("close" in store) ||
  typeof store.close !== "function"
)
  throw new Error("Invalid storage handle");
store.close();
const inspected: unknown = loaded.inspectStore({ role: "gateway", stateDir });
assert.equal(typeof inspected, "object");
