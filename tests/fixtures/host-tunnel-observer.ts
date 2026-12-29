// Passive RFC 6455 observation only; no application signing or AHP implementation.
import assert from "node:assert/strict";
import { record } from "./host-tunnel-process.ts";

export type WireConnection = {
  request: string;
  status: number;
  sent: Record<string, unknown>[];
  received: Record<string, unknown>[];
  closes: number[];
  closeFrames?: { code: number; direction: "sent" | "received"; sent: number; received: number }[];
  timing?: { sent: number[]; received: number[] };
};
export function wireObserver(connection: WireConnection, masked: boolean): (bytes: Buffer) => void {
  let pending: Buffer = Buffer.alloc(0);
  let headers = true;
  return (bytes) => {
    pending = Buffer.concat([pending, bytes]);
    assert.ok(pending.length <= 2097152, "Bounded passive observation");
    if (headers) {
      const end = pending.indexOf("\r\n\r\n");
      if (end < 0) return;
      const text = pending.subarray(0, end).toString("latin1");
      if (masked) connection.request = text;
      else connection.status = Number(/^HTTP\/1.1 (\d+)/.exec(text)?.[1]);
      pending = pending.subarray(end + 4);
      headers = false;
    }
    if (connection.status !== 101) return;
    while (pending.length >= 2) {
      const first = pending[0];
      const second = pending[1];
      let size = second & 127;
      let offset = 2;
      if (size === 126) {
        if (pending.length < 4) return;
        size = pending.readUInt16BE(2);
        offset = 4;
      }
      if (size === 127) {
        if (pending.length < 10) return;
        const wide = pending.readBigUInt64BE(2);
        assert.ok(wide <= 1048576n, "One MiB frame bound");
        size = Number(wide);
        offset = 10;
      }
      assert.equal(Boolean(second & 128), masked);
      const maskOffset = offset;
      if (masked) offset += 4;
      if (pending.length < offset + size) return;
      const payload = Buffer.from(pending.subarray(offset, offset + size));
      if (masked)
        for (let index = 0; index < size; index++)
          payload[index] ^= pending[maskOffset + (index % 4)];
      pending = pending.subarray(offset + size);
      if ((first & 15) === 8 && size >= 2) {
        const code = payload.readUInt16BE(0);
        connection.closes.push(code);
        connection.closeFrames ??= [];
        connection.closeFrames.push({
          code,
          direction: masked ? "received" : "sent",
          sent: connection.sent.length,
          received: connection.received.length,
        });
      }
      if ((first & 15) !== 1) continue;
      assert.ok(first & 128, "Complete fixture message");
      const value: unknown = JSON.parse(payload.toString("utf8"));
      assert.ok(record(value));
      const messages = masked ? connection.received : connection.sent;
      assert.ok(messages.length < 8192);
      messages.push(value);
      connection.timing ??= { sent: [], received: [] };
      (masked ? connection.timing.received : connection.timing.sent).push(performance.now());
    }
  };
}
