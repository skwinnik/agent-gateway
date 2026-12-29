import {
  checkedState,
  copyJson,
  encodedBytes,
  isChat,
  isChatSummary,
  isSession,
  isSummary,
  record,
  ROOT,
  SOURCE_BYTES,
} from "./observation-types.ts";
import type {
  ObjectValue,
  ObservationState,
  SessionSummary,
  Snapshot,
  SourceEvent,
} from "./observation-types.ts";
import { reduceObservation } from "./observation-actions.ts";

export type RecoveryLease = Readonly<{ token: object; clientId: string }>;
export type HostObservationSource = Readonly<{
  sequence(): number;
  incarnation(channel: string): object | undefined;
  snapshot(channel: string, turns?: number): Snapshot | undefined;
  catalogue(): readonly SessionSummary[];
  listen(listener: (event: SourceEvent) => void): () => void;
  retain(bytes: number): () => void;
  initialize(clientId: string): RecoveryLease;
  reconnect(clientId: string, lastSeen: number): RecoveryLease | undefined;
  disconnect(lease: RecoveryLease): void;
  current(lease: RecoveryLease): boolean;
}>;
export type HostObservation = HostObservationSource &
  Readonly<{
    setRoot(value: unknown): void;
    addSession(summary: unknown, state: unknown, chats: readonly unknown[]): void;
    addChat(session: string, summary: unknown, state: unknown): void;
    patchSummary(session: string, changes: unknown): void;
    removeSession(session: string): void;
    dispatch(channel: string, action: unknown): void;
    close(): void;
  }>;
function freeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freeze(child);
}
export function createHostObservation(now: () => number = Date.now): HostObservation {
  let states = new Map<string, ObservationState>([[ROOT, { agents: [] }]]);
  let summaries = new Map<string, SessionSummary>();
  const incarnations = new Map<string, object>([[ROOT, {}]]);
  let seq = 0;
  let closed = false;
  let retainedBytes = 0;
  let client: { lease: RecoveryLease; expires: number } | undefined;
  const listeners = new Set<(event: SourceEvent) => void>();
  const ensure = (): void => {
    if (closed) throw new Error("Observation source closed");
  };
  const bytes = (candidate = states, catalogue = summaries): number =>
    encodedBytes([...candidate]) + encodedBytes([...catalogue]);
  const commit = (
    candidate: Map<string, ObservationState>,
    catalogue: Map<string, SessionSummary>,
  ): void => {
    ensure();
    if (
      catalogue.size > 1024 ||
      bytes(candidate, catalogue) + retainedBytes > SOURCE_BYTES ||
      seq >= Number.MAX_SAFE_INTEGER - 1
    )
      throw new Error("Observation limit");
    for (const state of candidate.values()) freeze(state);
    for (const summary of catalogue.values()) freeze(summary);
    for (const channel of states.keys()) if (!candidate.has(channel)) incarnations.delete(channel);
    for (const channel of candidate.keys())
      if (!incarnations.has(channel)) incarnations.set(channel, {});
    states = candidate;
    summaries = catalogue;
    seq++;
  };
  const emit = (method: string, params: ObjectValue): void => {
    const event = { method, params };
    freeze(event);
    for (const listener of listeners) listener(event);
  };
  const actionEvent = (channel: string, action: unknown): void =>
    emit("action", { channel, action, serverSeq: seq });
  const source: HostObservation = {
    sequence: () => seq,
    incarnation: (channel) => incarnations.get(channel),
    snapshot(channel, turns) {
      ensure();
      const state = states.get(channel);
      if (!state) return undefined;
      if (isChat(state) && turns !== undefined) {
        const selected = turns === 0 ? [] : state.turns.slice(-turns);
        // Views are advisory: retained history metadata is not synthesized.
        return { resource: channel, state: { ...state, turns: selected }, fromSeq: seq };
      }
      return { resource: channel, state, fromSeq: seq };
    },
    catalogue() {
      ensure();
      return [...summaries.values()];
    },
    listen(listener) {
      ensure();
      if (listeners.size >= 2) throw new Error("Observation listener limit");
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retain(size) {
      ensure();
      if (!Number.isSafeInteger(size) || size < 0 || bytes() + retainedBytes + size > SOURCE_BYTES)
        throw new Error("Observation limit");
      retainedBytes += size;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          retainedBytes -= size;
        }
      };
    },
    initialize(clientId) {
      ensure();
      const lease = { token: {}, clientId };
      client = { lease, expires: Infinity };
      return lease;
    },
    reconnect(clientId, lastSeen) {
      ensure();
      if (
        !client ||
        now() >= client.expires ||
        client.lease.clientId !== clientId ||
        lastSeen > seq
      )
        return undefined;
      return source.initialize(clientId);
    },
    disconnect(lease) {
      if (client?.lease === lease) client.expires = now() + 300_000;
    },
    current(lease) {
      return !closed && client?.lease === lease && now() < client.expires;
    },
    setRoot(value) {
      const state = checkedState(ROOT, copyJson(value));
      commit(new Map(states).set(ROOT, state), summaries);
      actionEvent(ROOT, { type: "root/agentsChanged", agents: state.agents });
    },
    addSession(summaryInput, stateInput, chatInputs) {
      const summary = copyJson(summaryInput);
      const state = copyJson(stateInput);
      const chats = chatInputs.map(copyJson);
      if (
        !isSummary(summary) ||
        !isSession(state) ||
        summary.provider !== state.provider ||
        summaries.has(summary.resource) ||
        chats.length !== state.chats.length
      )
        throw new Error("Invalid observation session");
      if (
        (summary.defaultChat !== undefined && summary.defaultChat !== state.defaultChat) ||
        (summary.chats !== undefined &&
          (summary.chats.length !== state.chats.length ||
            summary.chats.some(
              (entry) => !state.chats.some((member) => member.resource === entry.resource),
            )))
      )
        throw new Error("Invalid observation membership");
      const candidate = new Map(states);
      for (const chat of chats) {
        if (
          !isChat(chat) ||
          candidate.has(chat.resource) ||
          !state.chats.some((c) => c.resource === chat.resource)
        )
          throw new Error("Invalid observation chat");
        candidate.set(chat.resource, chat);
      }
      candidate.set(summary.resource, state);
      commit(candidate, new Map(summaries).set(summary.resource, summary));
      emit("root/sessionAdded", { channel: ROOT, summary });
    },
    addChat(session, summaryInput, stateInput) {
      const summary = copyJson(summaryInput);
      const chat = copyJson(stateInput);
      const state = states.get(session);
      if (
        !state ||
        !isSession(state) ||
        !isChatSummary(summary) ||
        !isChat(chat) ||
        summary.resource !== chat.resource ||
        states.has(chat.resource)
      )
        throw new Error("Invalid observation chat");
      const action = { type: "session/chatAdded", summary };
      const next = reduceObservation(session, state, action);
      const previous = summaries.get(session);
      const catalogue =
        previous?.chats === undefined
          ? summaries
          : new Map(summaries).set(session, { ...previous, chats: [...previous.chats, summary] });
      commit(new Map(states).set(session, next).set(chat.resource, chat), catalogue);
      actionEvent(session, action);
      if (previous?.chats !== undefined)
        emit("root/sessionSummaryChanged", {
          channel: ROOT,
          session,
          changes: { chats: [...previous.chats, summary] },
        });
    },
    patchSummary(session, input) {
      const previous = summaries.get(session);
      const changes = copyJson(input);
      if (!previous || !record(changes)) throw new Error("Invalid observation summary");
      const {
        resource: _resource,
        provider: _provider,
        createdAt: _createdAt,
        ...mutable
      } = changes;
      const summary = { ...previous, ...mutable };
      if (!isSummary(summary)) throw new Error("Invalid observation summary");
      commit(states, new Map(summaries).set(session, summary));
      emit("root/sessionSummaryChanged", { channel: ROOT, session, changes: mutable });
    },
    removeSession(session) {
      const state = states.get(session);
      if (!state || !isSession(state)) return;
      const candidate = new Map(states);
      candidate.delete(session);
      for (const chat of state.chats) candidate.delete(chat.resource);
      const catalogue = new Map(summaries);
      catalogue.delete(session);
      commit(candidate, catalogue);
      emit("root/sessionRemoved", { channel: ROOT, session });
    },
    dispatch(channel, input) {
      const state = states.get(channel);
      if (!state) throw new Error("Missing observation resource");
      const action = copyJson(input);
      const next = reduceObservation(channel, state, action);
      if (next === state) return;
      const candidate = new Map(states).set(channel, next);
      if (isSession(state) && isSession(next)) {
        // Membership removal invalidates snapshots before its action is emitted.
        for (const chat of state.chats)
          if (!next.chats.some((c) => c.resource === chat.resource))
            candidate.delete(chat.resource);
        for (const chat of next.chats)
          if (!candidate.has(chat.resource)) throw new Error("Missing observation chat");
      }
      let catalogue = summaries;
      let membership: { channel: string; action: ObjectValue } | undefined;
      let changedSummary: { session: string; changes: ObjectValue } | undefined;
      if (isSession(next)) {
        const summary = summaries.get(channel);
        if (summary) {
          const changes = {
            title: next.title,
            status: next.status,
            activity: next.activity,
            ...(summary.chats === undefined ? {} : { chats: next.chats }),
            defaultChat: next.defaultChat,
          };
          const updated = { ...summary, ...changes };
          catalogue = new Map(summaries).set(channel, updated);
          changedSummary = { session: channel, changes };
        }
      } else if (isChat(next)) {
        for (const [session, parent] of states) {
          if (!isSession(parent) || !parent.chats.some((c) => c.resource === channel)) continue;
          const changes = {
            title: next.title,
            status: next.status,
            modifiedAt: next.modifiedAt,
            ...(next.provider === undefined ? {} : { provider: next.provider }),
            ...(next.interactivity === undefined ? {} : { interactivity: next.interactivity }),
          };
          const chats = parent.chats.map((c) =>
            c.resource === channel ? { ...c, ...changes } : c,
          );
          const updated = {
            ...parent,
            chats,
            ...(parent.defaultChat === channel ? { status: next.status } : {}),
          };
          if (!isSession(updated)) throw new Error("Invalid observation membership");
          candidate.set(session, updated);
          const previous = parent.chats.find((c) => c.resource === channel);
          if (previous && Object.entries(changes).some(([key, value]) => previous[key] !== value))
            membership = {
              channel: session,
              action: { type: "session/chatUpdated", chat: channel, changes },
            };
          const summary = summaries.get(session);
          if (summary) {
            const patch = {
              ...(summary.chats === undefined ? {} : { chats }),
              ...(parent.defaultChat === channel ? { status: next.status } : {}),
            };
            if (Object.keys(patch).length) {
              catalogue = new Map(summaries).set(session, { ...summary, ...patch });
              changedSummary = { session, changes: patch };
            }
          }
          break;
        }
      }
      commit(candidate, catalogue);
      actionEvent(channel, action);
      if (membership) {
        seq++;
        actionEvent(membership.channel, membership.action);
      }
      if (changedSummary) emit("root/sessionSummaryChanged", { channel: ROOT, ...changedSummary });
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      incarnations.clear();
      states.clear();
      summaries.clear();
      client = undefined;
    },
  };
  return source;
}
