// Private capability adapter shared by production metadata operations and test
// fixtures. Only the package entrypoint is exported to application consumers.
type TransactionDatabase = {
  exec(sql: string): void;
  readonly isTransaction: boolean;
  close(): void;
};

export function createTransactions<O extends Record<string, (...args: never[]) => unknown>>(
  db: TransactionDatabase,
  operations: O,
) {
  const ownedOperations = { ...operations };
  let active = false;
  let retired = false;
  let closed = false;
  const rolledBackScopes = new WeakSet<object>();
  function transaction<T>(
    callback: (tx: O) => T,
    ..._sync: T extends PromiseLike<unknown> ? [never] : []
  ): T {
    if (retired) throw new Error("Storage handle retired; reopen and reconcile");
    if (closed) throw new Error("Storage handle closed");
    if (active) throw new Error("Nested transaction");
    if (
      typeof callback !== "function" ||
      callback.constructor?.name === "AsyncFunction" ||
      callback.constructor?.name === "AsyncGeneratorFunction" ||
      callback.constructor?.name === "GeneratorFunction"
    )
      throw new Error("Transaction callback must be synchronous");
    active = true;
    let live = true;
    let storageError: unknown;
    let operationFailed = false;
    const issuedScopes: object[] = [];
    let phase = "begin";
    const wrappers = new Map<string, (...args: never[]) => unknown>();
    const wrapper = (name: string): ((...args: never[]) => unknown) | undefined => {
      const cached = wrappers.get(name);
      if (cached) return cached;
      const operation = ownedOperations[name];
      if (typeof operation !== "function") return undefined;
      const guarded = (...args: never[]) => {
        if (!live) throw new Error("Transaction handle expired");
        if (operationFailed) throw storageError;
        try {
          if (
            name === "isCurrent" &&
            typeof args[0] === "object" &&
            args[0] !== null &&
            rolledBackScopes.has(args[0])
          )
            return false;
          const result = operation(...args);
          if (name === "checkChannelAccess" && typeof result === "object" && result !== null)
            issuedScopes.push(result);
          return result;
        } catch (error) {
          operationFailed = true;
          storageError = error;
          throw error;
        }
      };
      wrappers.set(name, guarded);
      return guarded;
    };
    // Replace every copied operation before exposing the capability. Reflection
    // sees only guarded functions, and freezing does not reveal a proxy target.
    const tx = { ...ownedOperations };
    for (const name of Object.keys(ownedOperations)) {
      const guarded = wrapper(name);
      if (!guarded) throw new Error("Invalid transaction operation");
      Object.defineProperty(tx, name, { value: guarded, enumerable: true });
    }
    Object.freeze(tx);
    try {
      db.exec("BEGIN IMMEDIATE");
      phase = "callback";
      const result = callback(tx);
      live = false;
      if (operationFailed) throw storageError;
      if (result != null && (typeof result === "object" || typeof result === "function")) {
        const then: unknown = Reflect.get(result, "then");
        if (typeof then === "function") {
          // Consume a native rejected Promise without allowing it to govern commit.
          if (result instanceof Promise) result.catch(() => {});
          throw new Error("Transaction result must be synchronous");
        }
      }
      phase = "commit";
      db.exec("COMMIT");
      return result;
    } catch (error) {
      live = false;
      for (const scope of issuedScopes) rolledBackScopes.add(scope);
      try {
        if (db.isTransaction) db.exec("ROLLBACK");
      } catch {
        retired = true;
      }
      // Error values belong to callers; never read properties to classify them.
      if (operationFailed || phase !== "callback") retired = true;
      throw error;
    } finally {
      live = false;
      active = false;
    }
  }
  return Object.freeze({
    transaction,
    close() {
      if (active) throw new Error("Cannot close during transaction");
      if (!closed) {
        try {
          db.close();
          closed = true;
        } catch (error) {
          retired = true;
          throw error;
        }
      }
    },
  });
}
