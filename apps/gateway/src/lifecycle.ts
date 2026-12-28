import type { Server } from "node:http";

type Closable = { close(): void };
type Coordinator = { shutdown(): void };

export function createGatewayLifecycle() {
  let store: Closable | undefined;
  let coordinator: Coordinator | null = null;
  let server: Server | undefined;
  let finished = false;
  let stopping = false;
  let exitCode = 0;
  const finish = (): void => {
    if (finished) {
      process.exitCode = exitCode;
      return;
    }
    finished = true;
    stopping = true;
    coordinator?.shutdown();
    try {
      store?.close();
    } catch {
      console.error("gateway: storage cleanup failed");
      exitCode = 1;
    }
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.removeListener(signal, shutdown);
    process.exitCode = exitCode;
  };
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    if (!server) {
      finish();
      return;
    }
    server.emit("agent-shutdown");
    server.close(finish);
    coordinator?.shutdown();
    server.closeAllConnections();
  };
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, shutdown);
  return {
    get stopping(): boolean {
      return stopping;
    },
    get failed(): boolean {
      return exitCode !== 0;
    },
    setStore(value: Closable): void {
      if (stopping) {
        value.close();
        return;
      }
      store = value;
    },
    setCoordinator(value: Coordinator | null): void {
      coordinator = value;
    },
    setServer(value: Server): void {
      server = value;
      server.once("close", finish);
      server.once("error", () => {
        console.error("gateway: listener unavailable");
        exitCode = 1;
        shutdown();
      });
    },
    markFailure(): void {
      exitCode = 1;
    },
    finish,
    shutdown,
  };
}
