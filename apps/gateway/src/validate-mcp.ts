import { parentPort, workerData } from "node:worker_threads";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Ajv } from "ajv";
import type { McpTool } from "./mcp/contract";

// Keep compilation, recursive schemas and regular expressions off the management event loop.
const options = {
  logger: false as const,
  strict: false,
  ownProperties: true,
  addUsedSchema: false,
  validateFormats: false,
};
const validators = [new Ajv2020(options), new Ajv(options)];
const { tools, args } = workerData as { tools: McpTool[]; args?: unknown };
try {
  const valid = tools.every(({ inputSchema: schema }) => {
    const validator =
      validators[schema.$schema === "http://json-schema.org/draft-07/schema#" ? 1 : 0];
    const check = validator.compile(schema);
    return !("$async" in check) && (args === undefined || check(args) === true);
  });
  parentPort!.postMessage(valid);
} catch {
  parentPort!.postMessage(false);
}
