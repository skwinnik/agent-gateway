import type { ServerResponse } from "node:http";
import type { Daemons } from "./daemons";
import { api } from "./contract";

export function snapshots(daemons: Daemons) {
  const subscribers = new Set<ServerResponse>();
  let keepalive: NodeJS.Timeout | undefined;

  function snapshot() {
    return `event: ${api.events.event}\ndata: ${JSON.stringify(daemons.list())}\n\n`;
  }

  function broadcast(message: string) {
    for (const res of subscribers) {
      // Allow one large snapshot to drain, never queue more behind it.
      if (res.writableNeedDrain) res.destroy();
      else res.write(message);
    }
  }

  daemons.onChange = () => {
    if (!subscribers.size) return;
    try {
      broadcast(snapshot());
    } catch {
      // An unavailable snapshot must not turn a committed operation into a failure.
      for (const res of subscribers) res.destroy();
    }
  };

  return {
    subscribe(res: ServerResponse) {
      const initial = snapshot();
      res.writeHead(api.events.status, {
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
      });
      subscribers.add(res);
      res.once("close", () => {
        subscribers.delete(res);
        if (!subscribers.size) {
          clearInterval(keepalive);
          keepalive = undefined;
        }
      });
      keepalive ??= setInterval(() => broadcast(": keepalive\n\n"), 15_000);
      res.write(initial);
    },
    close() {
      daemons.onChange = undefined;
      clearInterval(keepalive);
      for (const res of subscribers) res.end();
      subscribers.clear();
    },
  };
}
