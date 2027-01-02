import type { Store } from "./store";
import type { Coordinator } from "./coordinator";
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

export function conversationStreams(store: Store, sessions: Coordinator) {
  const subscribers = new Map<string, Set<ServerResponse>>();
  const { history } = store;
  function frame(id: string, turnId?: string) {
    const conversation = history.conversation(id);
    const queue = store.turns.queue(id);
    const data = {
      ...(queue.length && { queue }),
      conversationId: id,
      conversation,
      turnId,
      cursor: history.cursor(id),
      turns: store.turns.list(id),
      availability: sessions.availability(conversation.snapshot.daemonId),
    };
    return "event: " + (turnId ? "turn" : "snapshot") + "\ndata: " + JSON.stringify(data) + "\n\n";
  }
  function write(set: Set<ServerResponse>, data: string) {
    for (const res of set) {
      if (res.writableNeedDrain || res.destroyed) {
        set.delete(res);
        res.destroy();
      } else res.write(data);
    }
  }
  history.onChange = (id, turnId) => {
    const set = subscribers.get(id);
    if (!set?.size) return;
    try {
      write(set, frame(id, turnId));
    } catch {
      for (const res of set) res.destroy();
    }
  };
  const keepalive = setInterval(() => {
    for (const set of subscribers.values()) write(set, ": keepalive\n\n");
  }, 15000);
  keepalive.unref();
  return {
    subscribe(id: string, res: ServerResponse) {
      const initial = frame(id);
      const set = subscribers.get(id) ?? new Set<ServerResponse>();
      subscribers.set(id, set);
      set.add(res);
      res.once("close", () => {
        set.delete(res);
        if (!set.size) subscribers.delete(id);
      });
      res.writeHead(200, { "Content-Type": "text/event-stream", "X-Accel-Buffering": "no" });
      res.write(initial);
    },
    refresh() {
      for (const id of subscribers.keys()) history.onChange?.(id);
    },
    close() {
      clearInterval(keepalive);
      history.onChange = undefined;
      sessions.changed = undefined;
      for (const set of subscribers.values()) for (const res of set) res.end();
      subscribers.clear();
    },
  };
}

export function debugStream(sessions: Coordinator, id: string, res: ServerResponse) {
  let keepalive: NodeJS.Timeout | undefined;
  let blocked: NodeJS.Timeout | undefined;
  function write(frame: string) {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableLength + Buffer.byteLength(frame) > 1024 * 1024) {
      res.destroy();
      return;
    }
    let drained: boolean;
    try {
      drained = res.write(frame);
    } catch {
      res.destroy();
      return;
    }
    if (!drained && !blocked) {
      blocked = setTimeout(() => res.destroy(), 5000);
      blocked.unref();
      res.once("drain", () => {
        clearTimeout(blocked);
        blocked = undefined;
      });
    }
  }
  const detach = sessions.debug.subscribe(
    id,
    (event) => {
      if (!res.headersSent)
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
      write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n");
    },
    () => res.end(),
  );
  keepalive = setInterval(() => write(": keepalive\n\n"), 15000);
  keepalive.unref();
  res.once("close", () => {
    clearInterval(keepalive);
    clearTimeout(blocked);
    detach();
  });
}
