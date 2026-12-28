// The IPC fence samples after startup and completed HTTP work, before shutdown.
export function databaseObserver(child) {
  let sequence = 0;
  const pending = new Map();
  const listener = (message) => {
    if (message.administrative !== "ui-database-result") return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    clearTimeout(waiter.timer);
    if (!message.ok) waiter.reject(new Error("Database observation positive control failed"));
    else waiter.resolve(message.counts);
  };
  child.child.on("message", listener);
  function command(action) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Database observation deadline"));
      }, 1000);
      pending.set(id, { resolve, reject, timer });
      child.child.send({ administrative: "ui-database", id, action });
    });
  }
  return {
    snapshot: () => command("snapshot"),
    positiveControl: () => command("positive-control"),
    close() {
      child.child.removeListener("message", listener);
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("Database observation closed"));
      }
      pending.clear();
    },
  };
}
