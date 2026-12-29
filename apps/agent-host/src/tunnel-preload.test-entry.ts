// Test-only preload used by actual CLI process tests. No production dispatch.
import tls from "node:tls";
import { Socket } from "node:net";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";

const port = Number(process.env.HOST_TEST_PORT);
const stage = process.env.HOST_TEST_STAGE;
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Invalid fixture port");
if (stage === "storage" || stage === "storage-reject") {
  let inspections = 0;
  childProcess.spawnSync = new Proxy(childProcess.spawnSync, {
    apply(target, receiver: unknown, args: unknown[]): unknown {
      const options = args[2];
      if (
        typeof options === "object" &&
        options !== null &&
        "env" in options &&
        typeof options.env === "object" &&
        options.env !== null &&
        "AGENT_GATEWAY_COPY_CHILD" in options.env &&
        options.env.AGENT_GATEWAY_COPY_CHILD === "1"
      ) {
        inspections++;
        if (inspections === 2) {
          process.stderr.write("fixture storage pending\n");
          const result: unknown = Reflect.apply(target, receiver, [
            args[0],
            [fileURLToPath(new URL("./tunnel-storage.test-entry.ts", import.meta.url)), stage],
            options,
          ]);
          if (
            typeof result === "object" &&
            result !== null &&
            "signal" in result &&
            result.signal === "SIGKILL" &&
            "error" in result &&
            result.error instanceof Error &&
            "code" in result.error &&
            result.error.code === "ETIMEDOUT"
          )
            process.stderr.write("fixture storage timed out and drained\n");
          else if (stage === "storage-reject") process.stderr.write("fixture storage rejected\n");
          else throw new Error("Storage fixture did not time out");
          return result;
        }
      }
      const result: unknown = Reflect.apply(target, receiver, args);
      return result;
    },
  });
  syncBuiltinESMExports();
}
if (stage === "dns") {
  childProcess.spawn = new Proxy(childProcess.spawn, {
    apply(target, receiver: unknown, args: unknown[]): unknown {
      const options = args[2];
      if (
        typeof options === "object" &&
        options !== null &&
        "env" in options &&
        typeof options.env === "object" &&
        options.env !== null &&
        "AGENT_GATEWAY_LOOKUP_CHILD" in options.env &&
        options.env.AGENT_GATEWAY_LOOKUP_CHILD === "1"
      ) {
        process.stderr.write("fixture dns pending\n");
        const result: unknown = Reflect.apply(target, receiver, [
          args[0],
          [fileURLToPath(new URL("./tunnel-dns.test-entry.ts", import.meta.url))],
          options,
        ]);
        if (result instanceof childProcess.ChildProcess)
          result.once("close", () => process.stderr.write("fixture dns drained\n"));
        return result;
      }
      const result: unknown = Reflect.apply(target, receiver, args);
      return result;
    },
  });
  syncBuiltinESMExports();
} else {
  tls.connect = new Proxy(tls.connect, {
    apply(target, _receiver: unknown, args: unknown[]): unknown {
      const options = args[0];
      if (
        typeof options !== "object" ||
        options === null ||
        !("servername" in options) ||
        typeof options.servername !== "string"
      )
        throw new Error("Invalid fixture hostname");
      if (stage === "tcp") {
        const socket = new Socket();
        Object.defineProperty(socket, "connecting", { value: true, writable: true });
        socket.on("error", () => {});
        process.stderr.write("fixture tcp pending\n");
        return socket;
      }
      process.stderr.write("fixture dial entered\n");
      return target({
        host: "127.0.0.1",
        port,
        servername: options.servername,
        rejectUnauthorized: true,
      });
    },
  });
  syncBuiltinESMExports();
}
