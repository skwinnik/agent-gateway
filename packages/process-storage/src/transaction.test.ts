import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vite-plus/test";
import { createTransactions } from "./transaction.ts";

test("typed transaction capabilities commit and reject late use", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE counter(value INTEGER NOT NULL); INSERT INTO counter VALUES(0)");
  const engine = createTransactions(db, {
    read: (): number => {
      const value = db.prepare("SELECT value FROM counter").get()?.value;
      if (typeof value !== "number") throw new Error("Invalid counter");
      return value;
    },
    increment: (amount: number): void => {
      db.prepare("UPDATE counter SET value=value+?").run(amount);
    },
  });
  let retained: { read(): number } | undefined;
  let descriptorRead: unknown;
  const value: number = engine.transaction((tx) => {
    retained = tx;
    descriptorRead = Object.getOwnPropertyDescriptor(tx, "read")?.value;
    expect(Object.isFrozen(tx)).toBe(true);
    expect(() => Object.assign(tx, { read: () => 99 })).toThrow();
    expect(() => Object.defineProperty(tx, "read", { value: () => 99 })).toThrow();
    tx.increment(2);
    return tx.read();
  });
  expect(value).toBe(2);
  expect(() => retained?.read()).toThrow(/expired/i);
  expect(typeof descriptorRead).toBe("function");
  const reader = descriptorRead;
  if (typeof reader === "function") expect(() => reader()).toThrow(/expired/i);
  expect(engine.transaction((tx) => tx.read())).toBe(2);
  const callableThenable = new Proxy(() => 1, {
    get(target, key, receiver) {
      if (key === "then") return () => undefined;
      return Reflect.get(target, key, receiver);
    },
  });
  expect("then" in callableThenable).toBe(false);
  expect(() =>
    engine.transaction((tx) => {
      retained = tx;
      tx.increment(3);
      return callableThenable;
    }),
  ).toThrow(/synchronous/i);
  expect(engine.transaction((tx) => tx.read())).toBe(2);
  expect(() => retained?.read()).toThrow(/expired/i);
  engine.close();
});
