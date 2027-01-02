import { expect, test, vi } from "vite-plus/test";
import {
  debugControl,
  debugReply,
  debugLimits,
  DebugAssembly,
  fragmentRecord,
  type DebugRecord,
  sessionLimits,
} from "./index";

const id = () => crypto.randomUUID();
const scope = {
  daemonId: id(),
  generation: 1,
  instanceId: id(),
  environmentRevision: 2,
  conversationId: id(),
  subscriptionId: id(),
};
const turn = id();
const record: DebugRecord = {
  source: "acp",
  processId: id(),
  direction: "in",
  phase: "notification",
  operation: "session/update",
  at: Date.now(),
  data: { text: "😀".repeat(30000) },
};
const frames = [...fragmentRecord(scope, turn, record)];
const parts = frames.flatMap((f) => (f.method === "debug.event" ? [f.params] : []));
test("strict registration scope, readiness and ordered bounded frames", () => {
  const params = { ...scope, boundary: id() };
  const sub = { jsonrpc: "2.0", method: "debug.subscribe", params };
  expect(debugControl.parse(sub)).toEqual(sub);
  expect(debugReply.safeParse({ ...sub, method: "debug.ready" }).success).toBe(true);
  expect(
    debugControl.safeParse({ ...sub, method: "debug.unsubscribe", params: scope }).success,
  ).toBe(true);
  for (const extra of [
    { generation: 0 },
    { environmentRevision: -1 },
    { instanceId: "bad" },
    { key: "private" },
  ])
    expect(debugControl.safeParse({ ...sub, params: { ...params, ...extra } }).success).toBe(false);
  expect(parts.length).toBeGreaterThan(1);
  const assembly = new DebugAssembly(scope, () => {
    throw Error();
  });
  for (const frame of frames) {
    expect(Buffer.byteLength(JSON.stringify(frame))).toBeLessThan(sessionLimits.frame);
    debugReply.parse(frame);
  }
  expect(parts.map((p) => assembly.push(p)).filter(Boolean)).toEqual([record]);
  for (const extra of [
    { total: 0 },
    { index: parts.length },
    { turnId: null },
    { fragment: "a".repeat(debugLimits.fragment + 1) },
  ])
    expect(debugReply.safeParse({ ...frames[0], params: { ...parts[0], ...extra } }).success).toBe(
      false,
    );
});
test("assembly ignores foreign subscriptions and reports loss on expiry, disorder or corrupt payload", () => {
  const gap = vi.fn(),
    a = new DebugAssembly(scope, gap);
  for (const field of ["daemonId", "instanceId", "conversationId", "subscriptionId"])
    for (const p of parts) expect(a.push({ ...p, [field]: id() })).toBeUndefined();
  expect(gap).not.toHaveBeenCalled();
  a.push(parts[0], 0);
  a.expire(debugLimits.assembly);
  expect(gap).toHaveBeenCalledWith(turn);
  a.push(parts[0]);
  a.push(parts[2]);
  a.push(parts[0]);
  a.push({ ...parts[1], turnId: id() });
  a.push({ ...parts[0], total: 1, fragment: JSON.stringify({ ...record, data: { headers: {} } }) });
  expect(gap).toHaveBeenCalledTimes(4);
  const huge = { ...record, data: { blocks: Array<string>(6).fill("界".repeat(32768)) } };
  expect([...fragmentRecord(scope, turn, huge)].map((f) => f.method)).toEqual(["debug.gap"]);
});
