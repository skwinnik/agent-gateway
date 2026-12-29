import { randomUUID } from "node:crypto";
import { createHostObservation } from "./host-observation.ts";
import type { HostObservationSource, RecoveryLease } from "./host-observation.ts";
import {
  array,
  encodedBytes,
  integer,
  nonempty,
  record,
  resource,
  ROOT,
  string,
  WIRE_BYTES,
} from "./observation-types.ts";
import type { ObjectValue, SessionSummary, Snapshot } from "./observation-types.ts";
export type ProtocolResult = Readonly<{
  response?: ObjectValue;
  valid?: () => boolean;
  invalid?: ObjectValue;
  initialized?: true;
  ping?: true;
  fatal?: true;
}>;
export type RootProtocol = Readonly<{ receive(text: string): ProtocolResult; close(): void }>;

export function createRootProtocol(
  source: HostObservationSource = createHostObservation(),
  send: (message: ObjectValue, valid: () => boolean) => void = () => {},
): RootProtocol {
  let initialized = false;
  let closed = false;
  let lease: RecoveryLease | undefined;
  let unsubscribe: (() => void) | undefined;
  let subscriptions = new Set<string>();
  const subscriptionTokens = new Map<string, object>();
  let walk:
    | {
        items: readonly SessionSummary[];
        offset: number;
        cursor: string;
        until: number;
        release(): void;
      }
    | undefined;
  let walkTimer: ReturnType<typeof setTimeout> | undefined;
  const clearWalk = (): void => {
    clearTimeout(walkTimer);
    walk?.release();
    walk = undefined;
  };
  const start = (selected: RecoveryLease, snapshots: readonly Snapshot[]): void => {
    lease = selected;
    initialized = true;
    subscriptions = new Set(snapshots.map((s) => s.resource));
    for (const channel of subscriptions) subscriptionTokens.set(channel, {});
    unsubscribe = source.listen((event) => {
      if (closed || !source.current(selected)) return;
      // Reclaim removed resources before filtering delivery by parent interest.
      for (const channel of subscriptions) {
        if (source.incarnation(channel) !== undefined) continue;
        subscriptions.delete(channel);
        subscriptionTokens.delete(channel);
      }
      if (!string(event.params.channel) || !subscriptions.has(event.params.channel)) return;
      const channel = event.params.channel;
      const token = subscriptionTokens.get(channel);
      const incarnation = source.incarnation(channel);
      send(
        { jsonrpc: "2.0", method: event.method, params: event.params },
        () =>
          !closed &&
          source.current(selected) &&
          subscriptions.has(channel) &&
          subscriptionTokens.get(channel) === token &&
          source.incarnation(channel) === incarnation,
      );
    });
  };
  return {
    close() {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      clearWalk();
      subscriptions.clear();
      subscriptionTokens.clear();
      if (lease) source.disconnect(lease);
    },
    receive(text) {
      if (closed || (lease && !source.current(lease))) return { fatal: true };
      let value: unknown;
      try {
        if (Buffer.byteLength(text) > WIRE_BYTES) return { fatal: true };
        value = JSON.parse(text);
      } catch {
        return { fatal: true };
      }
      if (
        !record(value) ||
        value.jsonrpc !== "2.0" ||
        !nonempty(value.method) ||
        "result" in value ||
        "error" in value
      )
        return { fatal: true };
      const params = value.params;
      if (!("id" in value)) {
        if (["initialize", "reconnect", "ping", "subscribe", "listSessions"].includes(value.method))
          return { fatal: true };
        if (value.method === "unsubscribe") {
          if (!initialized || !record(params) || !resource(params.channel)) return { fatal: true };
          subscriptions.delete(params.channel);
          subscriptionTokens.delete(params.channel);
          return {};
        }
        return params === undefined || record(params) ? {} : { fatal: true };
      }
      const id = value.id;
      if (!string(id) && !(typeof id === "number" && Number.isSafeInteger(id)))
        return { fatal: true };
      const error = (code: number, message: string, data?: unknown): ProtocolResult => ({
        response: {
          jsonrpc: "2.0",
          id,
          error: { code, message, ...(data === undefined ? {} : { data }) },
        },
      });
      const success = (result: unknown): ProtocolResult => {
        const response = { jsonrpc: "2.0", id, result };
        return encodedBytes(response) <= WIRE_BYTES
          ? { response }
          : error(-32603, "Response exceeds observation limit");
      };
      const invalid = (): ProtocolResult => error(-32602, "Invalid params");
      if (!["initialize", "reconnect", "ping", "listSessions", "subscribe"].includes(value.method))
        return error(-32601, "Method not found");
      if (
        !record(params) ||
        !resource(params.channel) ||
        (value.method !== "subscribe" && params.channel !== ROOT)
      )
        return invalid();
      if (params._meta !== undefined && !record(params._meta)) return invalid();
      if (value.method === "ping") return { ...success(null), ping: true };
      if (value.method === "initialize" || value.method === "reconnect") {
        if (initialized) return { ...error(-32600, "Already initialized"), fatal: true };
        if (!nonempty(params.clientId) || params.clientId.length > 1024) return invalid();
        let requested: string[];
        if (value.method === "initialize") {
          if (
            !array(params.protocolVersions, string) ||
            params.protocolVersions.length === 0 ||
            !params.protocolVersions.every((v) =>
              /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v),
            ) ||
            (params.initialSubscriptions !== undefined &&
              !array(params.initialSubscriptions, resource))
          )
            return invalid();
          if (!params.protocolVersions.includes("0.3.0"))
            return {
              ...error(-32005, "Unsupported protocol version", { supportedVersions: ["0.3.0"] }),
              fatal: true,
            };
          requested = array(params.initialSubscriptions, resource)
            ? params.initialSubscriptions
            : [ROOT];
        } else {
          if (
            !integer(params.lastSeenServerSeq) ||
            !array(params.subscriptions, resource) ||
            params.windows !== undefined
          )
            return invalid();
          requested = params.subscriptions;
        }
        if (requested.length > 128 || new Set(requested).size !== requested.length)
          return invalid();
        const snapshots = requested.flatMap((channel) => {
          const snapshot = source.snapshot(channel);
          return snapshot ? [snapshot] : [];
        });
        const result = success(
          value.method === "initialize"
            ? { protocolVersion: "0.3.0", serverSeq: source.sequence(), snapshots }
            : { type: "snapshot", snapshots },
        );
        if (result.response && "error" in result.response) return result;
        const selected =
          value.method === "initialize"
            ? source.initialize(params.clientId)
            : source.reconnect(params.clientId, Number(params.lastSeenServerSeq));
        if (!selected) return error(-32600, "Reconnect context unavailable");
        start(selected, snapshots);
        return { ...result, initialized: true };
      }
      if (!initialized) return error(-32600, "Initialize required");
      if (value.method === "subscribe") {
        if (
          params.flowControl !== undefined ||
          (params.view !== undefined &&
            (!record(params.view) ||
              (params.view.turns !== undefined && !integer(params.view.turns)))) ||
          (params.delivery !== undefined &&
            (!record(params.delivery) ||
              (params.delivery.maxLatencyMs !== undefined &&
                !integer(params.delivery.maxLatencyMs))))
        )
          return invalid();
        if (!subscriptions.has(params.channel) && subscriptions.size >= 128)
          return error(-32603, "Subscription limit");
        const turns =
          record(params.view) && integer(params.view.turns) ? params.view.turns : undefined;
        const snapshot = source.snapshot(params.channel, turns);
        if (!snapshot) return error(-32008, "Resource not found");
        const result = success({ snapshot });
        if (result.response && !("error" in result.response)) {
          if (!subscriptions.has(params.channel)) subscriptionTokens.set(params.channel, {});
          subscriptions.add(params.channel);
          const channel = params.channel;
          const token = subscriptionTokens.get(channel);
          const incarnation = source.incarnation(channel);
          return {
            ...result,
            valid: () =>
              !closed &&
              subscriptions.has(channel) &&
              subscriptionTokens.get(channel) === token &&
              source.incarnation(channel) === incarnation,
            invalid: {
              jsonrpc: "2.0",
              id,
              error: { code: -32008, message: "Observation no longer available" },
            },
          };
        }
        return result;
      }
      if (
        (params.limit !== undefined &&
          (!integer(params.limit) || params.limit < 1 || params.limit > 1024)) ||
        (params.cursor !== undefined && !nonempty(params.cursor))
      )
        return invalid();
      const limit = integer(params.limit) ? params.limit : 100;
      if (params.cursor === undefined) {
        clearWalk();
        const items = source.catalogue();
        try {
          walk = {
            items,
            offset: 0,
            cursor: randomUUID(),
            until: Date.now() + 30_000,
            release: source.retain(encodedBytes(items)),
          };
          walkTimer = setTimeout(clearWalk, 30_000);
        } catch {
          return error(-32603, "Catalogue limit");
        }
      } else if (!walk || walk.cursor !== params.cursor || Date.now() >= walk.until) {
        clearWalk();
        return invalid();
      }
      if (!walk) return invalid();
      const items: SessionSummary[] = [];
      while (walk.offset < walk.items.length && items.length < limit) {
        const item = walk.items[walk.offset];
        if (
          encodedBytes({
            jsonrpc: "2.0",
            id,
            result: { items: [...items, item], nextCursor: walk.cursor },
          }) > WIRE_BYTES
        )
          break;
        items.push(item);
        walk.offset++;
      }
      if (items.length === 0 && walk.offset < walk.items.length) {
        clearWalk();
        return error(-32603, "Catalogue entry exceeds observation limit");
      }
      if (walk.offset === walk.items.length) {
        clearWalk();
        return success({ items });
      }
      walk.cursor = randomUUID();
      return success({ items, nextCursor: walk.cursor });
    },
  };
}
