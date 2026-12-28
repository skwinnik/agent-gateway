// Test preload only. Change the TCP destination, never TLS identity, trust, HTTP
// authority, headers or frames. Works with both the source CLI and copied bundle.
import tls from "node:tls";
import { syncBuiltinESMExports } from "node:module";

const raw = process.env.HOST_TUNNEL_FIXTURE_PORT;
const port = Number(raw);
if (!raw || !Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("Invalid fixture port");
tls.connect = new Proxy(tls.connect, {
  apply(target, receiver: unknown, args: unknown[]) {
    const options = args[0];
    if (
      typeof options !== "object" ||
      options === null ||
      !("servername" in options) ||
      options.servername !== "agent.example.test"
    )
      throw new Error("Unexpected fixture TLS destination");
    return Reflect.apply(target, receiver, [
      { ...options, host: "127.0.0.1", port },
      ...args.slice(1),
    ]);
  },
});
syncBuiltinESMExports();
