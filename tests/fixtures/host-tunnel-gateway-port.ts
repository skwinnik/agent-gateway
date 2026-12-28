// Preload for the actual gateway entry: choose an ephemeral listener without a
// production configuration switch. Do not patch gateway admission or lifecycle.
import net from "node:net";
const descriptor = Object.getOwnPropertyDescriptor(net.Server.prototype, "listen");
const original: unknown = descriptor?.value;
if (!descriptor || typeof original !== "function") throw new Error("Missing native listen method");
Object.defineProperty(net.Server.prototype, "listen", {
  ...descriptor,
  value: new Proxy(original, {
    apply(target, receiver: unknown, args: unknown[]) {
      if (!(receiver instanceof net.Server) || args[0] !== 8080)
        throw new Error("Unexpected gateway fixture listener");
      receiver.once("listening", () => {
        const address = receiver.address();
        if (address && typeof address !== "string") process.send?.({ fixturePort: address.port });
      });
      return Reflect.apply(target, receiver, [0, "127.0.0.1", ...args.slice(2)]);
    },
  }),
});
