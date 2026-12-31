import {
  ClientApp,
  ndJsonStream,
  RequestError,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionNotification,
  type AgentCapabilities,
} from "@agentclientprotocol/sdk";
import {
  type Definition,
  type ExecutionError,
  executionError,
  RuntimeError,
  sessionLimits,
} from "@agent-gateway/protocol";
import { version } from "../../package.json";
import type { Host } from "../local";
import { launch, LiveError } from "../runtimes/process";

export function failure(error: unknown): ExecutionError {
  if (error instanceof LiveError) return error.code;
  if (error instanceof RuntimeError)
    return executionError.safeParse(error.code).data ?? "invalid_config";
  if (error instanceof RequestError) return error.code === -32000 ? "auth_required" : "agent_error";
  return "protocol_error";
}
export const denied: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

export function client(host: Host, definition: Definition, cwd: string) {
  const { child, close } = launch(host, definition, cwd);
  let fault: LiveError | undefined;
  const app = new ClientApp();
  let handlers:
    | {
        update: (update: SessionNotification) => void;
        permission: (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>;
      }
    | undefined;
  app.onNotification("session/update", ({ params }) => handlers?.update(params));
  app.onRequest(
    "session/request_permission",
    ({ params }) => handlers?.permission(params) ?? denied,
  );
  const max = 1024 * 1024;
  let stderr = 0;
  let received = 0;
  const pending = new Set<unknown>();
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      const rpc = JSON.parse(Buffer.from(chunk).toString());
      if (rpc.method && rpc.id !== undefined) pending.add(rpc.id);
      return new Promise<void>((resolve, reject) =>
        child.stdin.write(chunk, (e) => (e ? reject(e) : resolve())),
      );
    },
  });
  // Reject invalid UTF-8, partial frames and uncorrelated responses before SDK decoding.
  const frames = (async function* () {
    const decoder = new TextDecoder("utf8", { fatal: true });
    let bytes = 0;
    const pieces: Buffer[] = [];
    for await (const part of child.stdout) {
      const chunk = part as Buffer;
      // Also bound streams of many valid small frames, including ignored notifications.
      if ((received += chunk.length) > sessionLimits.output) {
        fault = new LiveError("output_limit");
        throw fault;
      }
      for (let start = 0; start < chunk.length;) {
        const end = chunk.indexOf(10, start);
        const piece = chunk.subarray(start, end < 0 ? chunk.length : end + 1);
        if ((bytes += piece.length) > max) {
          fault = new LiveError("output_limit");
          throw fault;
        }
        pieces.push(piece);
        if (end < 0) break;
        const line = Buffer.concat(pieces);
        const rpc = JSON.parse(decoder.decode(line));
        if (
          rpc?.jsonrpc !== "2.0" ||
          (!rpc.method &&
            (!pending.delete(rpc.id) ||
              Object.hasOwn(rpc, "result") === Object.hasOwn(rpc, "error")))
        )
          throw new LiveError("protocol_error");
        yield line;
        pieces.length = 0;
        bytes = 0;
        start = end + 1;
      }
    }
    if (bytes) throw new LiveError("protocol_error");
  })();
  const input = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const frame = await frames.next();
      if (frame.done) controller.close();
      else controller.enqueue(frame.value);
    },
    cancel() {
      child.stdout.destroy();
    },
  });
  const connection = app.connect(ndJsonStream(output, input, { maxMessageBytes: max }));
  function fail(code: ExecutionError) {
    fault ??= new LiveError(code);
    connection.close(fault);
  }
  child.once("error", () => fail("launch_failed"));
  child.stdin.on("error", () => fail("protocol_error"));
  child.stderr.on("error", () => fail("protocol_error"));
  child.stderr.on("data", (chunk: Buffer) => {
    if ((stderr += chunk.length) > max) fail("output_limit");
  });
  void connection.closed.then(close);
  return {
    connection,
    fail,
    close() {
      connection.close();
      return close();
    },
    listen(value: typeof handlers) {
      if (value) {
        received = 0;
        stderr = 0;
      }
      handlers = value;
    },
    async setup<T>(operation: () => Promise<T>, ms = sessionLimits.setup) {
      const timer = setTimeout(() => fail("timeout"), ms);
      try {
        return await operation();
      } catch (error) {
        throw fault ?? error;
      } finally {
        clearTimeout(timer);
      }
    },
    async initialize(): Promise<AgentCapabilities> {
      const result = await connection.agent.request("initialize", {
        protocolVersion: 1,
        clientInfo: { name: "agent-gateway-daemon", version },
        clientCapabilities: {},
      });
      if (result.protocolVersion !== 1) throw new LiveError("incompatible_version");
      return result.agentCapabilities ?? {};
    },
  };
}
export type Client = ReturnType<typeof client>;
