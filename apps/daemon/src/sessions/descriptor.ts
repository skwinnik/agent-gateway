import { join } from "node:path";
import { z } from "zod";

export const adapterMode = "--internal-mcp";
export const channel = z.strictObject({
  socket: z.string().regex(/^\/tmp\/ag-mcp-[a-zA-Z0-9]{6}\/s$/),
  key: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type Channel = z.infer<typeof channel>;

// Both processes derive the same fixed entry point independently of ACP input.
export function descriptor({ socket, key }: Channel, fromPi = false) {
  const args = import.meta.filename.endsWith(".ts")
    ? [
        "--import",
        import.meta.resolve("vite-plus/register"),
        join(import.meta.dirname, "../index.ts"),
        adapterMode,
      ]
    : [join(import.meta.dirname, fromPi ? "../../index.mjs" : "index.mjs"), adapterMode];
  return {
    name: "gateway",
    command: process.execPath,
    args,
    env: [
      { name: "GATEWAY_MCP_SOCKET", value: socket },
      { name: "GATEWAY_MCP_KEY", value: key },
    ],
  };
}
