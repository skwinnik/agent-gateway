import { strict as assert } from "node:assert";
import { pathToFileURL } from "node:url";

const [bundle] = process.argv.slice(2);
if (!bundle) throw new Error("Missing lookup bundle fixture argument");
const loaded: unknown = await import(pathToFileURL(bundle).href);
if (
  typeof loaded !== "object" ||
  loaded === null ||
  !("createIsolatedLookup" in loaded) ||
  typeof loaded.createIsolatedLookup !== "function"
)
  throw new Error("Invalid lookup bundle exports");

const controller = new AbortController();
const isolated: unknown = loaded.createIsolatedLookup(controller.signal);
if (
  typeof isolated !== "object" ||
  isolated === null ||
  !("lookup" in isolated) ||
  typeof isolated.lookup !== "function" ||
  !("drained" in isolated) ||
  typeof isolated.drained !== "function"
)
  throw new Error("Invalid isolated lookup");
const lookup = isolated.lookup;
const drained = isolated.drained;
try {
  const address: string = await new Promise((resolve, reject) => {
    lookup("localhost", { family: 4 }, (error: Error | null, value: string) => {
      if (error) reject(error);
      else resolve(value);
    });
  });
  assert.equal(address, "127.0.0.1");
} finally {
  controller.abort();
  await drained();
}
