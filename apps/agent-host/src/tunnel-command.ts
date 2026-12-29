import { validStateDir } from "@agent-gateway/process-storage/command";
import { openStore } from "@agent-gateway/process-storage";
import { parseEnrollmentOrigin } from "./enrollment-client.ts";
import { loadProxyHeaderConfig, proxyHeadersForRequest } from "./proxy-headers.ts";
import { runTunnelConnection } from "./tunnel-connection.ts";
import { createHostLifecycle } from "./tunnel-supervisor.ts";

function report(record: string): void {
  // A blocked local consumer must not create an unbounded status queue.
  if (process.stderr.writableLength < 8192) process.stderr.write(`${record}\n`);
}

export async function tunnelCommand(args: string[]): Promise<number> {
  if (args.length !== 3 || args[1] !== "--state-dir" || !validStateDir(args[2])) {
    report("Tunnel requires --state-dir with an absolute directory.");
    return 1;
  }
  let options: Parameters<typeof runTunnelConnection>[0] | undefined;
  let reason: "configuration" | "credentials" = "configuration";
  try {
    const proxyConfig = loadProxyHeaderConfig();
    reason = "credentials";
    const store = openStore({ role: "agent-host", stateDir: args[2] });
    try {
      const identity = store.transaction((tx) => tx.readHostIdentity());
      if (!identity || identity.state !== "enrolled") throw new Error("Unavailable identity");
      const origin = parseEnrollmentOrigin(identity.origin);
      reason = "configuration";
      proxyHeadersForRequest(proxyConfig, `${origin}/api/agent/tunnel`, origin);
      options = { stateDir: args[2], origin, proxyConfig };
    } finally {
      store.close();
    }
  } catch {
    /* Report only the local allowlisted category below. */
  }
  const selected = options;
  const host = createHostLifecycle({
    report,
    attempt: selected
      ? (signal, events, observation) =>
          runTunnelConnection({ ...selected, observation }, signal, events)
      : async () => ({ retry: false, reason }),
  });
  // Terminal pause keeps the process and its owners alive for explicit shutdown.
  const keepAlive = setInterval(() => {}, 60_000);
  try {
    await new Promise<void>((resolve) => {
      const stop = (): void => {
        void host.stop().then(done, done);
      };
      const done = (): void => {
        process.removeListener("SIGINT", stop);
        process.removeListener("SIGTERM", stop);
        resolve();
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
    });
    return 0;
  } finally {
    clearInterval(keepAlive);
  }
}
