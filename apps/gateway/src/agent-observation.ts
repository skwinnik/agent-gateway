import { randomUUID } from "node:crypto";
import { startAgentAhp } from "./agent-ahp.ts";
import type { AgentRpc, TunnelSocket } from "./agent-ahp.ts";
import {
  ROOT,
  object,
  string,
  sequence,
  uri,
  summary,
  snapshot,
  envelope,
  patchSummary,
  session,
  chat,
  root,
  stateBytes,
  immutable,
} from "./agent-state.ts";
import type { Summary, State, Snapshot, Envelope, Fields, Chat, Session } from "./agent-state.ts";
import { reduceState } from "./agent-reducer.ts";
export type Freshness = "current" | "recovering" | "stale";
export type Fact = { available: boolean; reason: string };
export type ChatObservation = {
  resource: string;
  freshness: Freshness;
  state?: Chat;
  history: Fact & { retainedTurns: number; more: boolean };
  observation: Fact;
  continuation: Fact;
  capabilities: { multipleChats: boolean; multipleWorkingDirectories: boolean };
};
export type AgentObservation = {
  registrationId: string;
  freshness: Freshness;
  catalogueComplete: boolean;
  observationComplete: boolean;
  reasons: string[];
  sessions: { summary: Summary; freshness: Freshness; state?: Session; chats: ChatObservation[] }[];
};
export type Counts = { sessions: number; subscriptions: number; bytes: number };
type Entry = { summary: Summary; token: object };
type Resource = {
  parent?: string;
  state?: State;
  floor: number;
  token: object;
  pending: boolean;
  probe?: boolean;
  inspectedChildren?: string[];
  priority?: number;
  unavailable: boolean;
  actions: Envelope[];
};
type Interest = { session: string; chat?: string; token: object; resolved: boolean };
type Notification = { method: string; params: Fields };
type Walk = {
  entries: Map<string, Entry>;
  overlay: Notification[];
  overlayBytes: number;
  cursors: Set<string>;
  pages: number;
  start: number;
  cursor?: string;
  pending: boolean;
};
export type ObservationContext = {
  counts(): Counts;
  resumable(): boolean;
  read(): AgentObservation;
  interest(sessionURI: string, chatURI?: string): { dispose(): void } | undefined;
  connect(
    socket: TunnelSocket,
    current: () => boolean,
    ready: () => void,
    fail: (reason: "protocol" | "timeout" | "resume") => void,
  ): { dispose(): void };
  revoke(): void;
};
const active = (status: number | undefined): boolean => status !== undefined && (status & 24) !== 0;
export function createObservationContext(
  registrationId: string,
  reserve: (counts: Counts) => boolean,
): ObservationContext {
  let entries = new Map<string, Entry>();
  let resources = new Map<string, Resource>();
  let clientId = randomUUID();
  let validResume = false;
  let freshness: Freshness = "stale";
  let catalogueComplete = false;
  let rpc: AgentRpc | undefined;
  let connected = false;
  let live = (): boolean => false;
  let failure: (reason: "protocol" | "timeout" | "resume") => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let walk: Walk | undefined;
  let recovering = false;
  // Missing recovery state cannot be re-requested from the pre-outage catalogue.
  const recoveryMissing = new Set<string>();
  let staged: Notification[] = [];
  let resyncs = 0;
  let resyncWindow = Date.now();
  let probes = 0;
  const probed = new Set<string>();
  const rotation: string[] = [];
  const interests = new Set<Interest>();
  const reasons = new Set<string>();
  let pumping = false;
  const cleanups = new Set<string>();
  const cleanup = (resource: string): void => {
    if (!connected || cleanups.has(resource)) return;
    cleanups.add(resource);
    rpc?.notify(
      "unsubscribe",
      { channel: resource },
      () => {
        // Renewed demand queues a fresh subscribe behind this cleanup. Cancelling
        // it would leave the peer subscribed to the retired incarnation.
        if (!live()) {
          cleanups.delete(resource);
          return false;
        }
        return true;
      },
      () => cleanups.delete(resource),
    );
  };
  let cachedCounts: Counts | undefined;
  const invalidateCounts = (): void => {
    cachedCounts = undefined;
  };
  const counts = (): Counts =>
    (cachedCounts ??= {
      sessions: entries.size,
      subscriptions: resources.size,
      bytes:
        stateBytes([...entries.values()].map((e) => e.summary)) +
        stateBytes([...resources.entries()]) +
        (walk
          ? stateBytes({
              entries: [...walk.entries.values()],
              overlay: [],
              cursors: [...walk.cursors],
            }) +
            walk.overlayBytes -
            2
          : stateBytes(null)) +
        stateBytes(staged) +
        stateBytes([...interests]) +
        stateBytes(rotation) +
        stateBytes([...probed]) +
        stateBytes([...recoveryMissing]),
    });
  const bounded = (): boolean => {
    invalidateCounts();
    const c = counts();
    const stagingCount =
      (walk?.overlay.length ?? 0) +
      staged.length +
      [...resources.values()].reduce((n, r) => n + r.actions.length, 0);
    const stagingBytes =
      (walk?.overlayBytes ?? 2) +
      stateBytes(staged) +
      stateBytes([...resources.values()].map((r) => r.actions));
    if (
      stagingCount > 2048 ||
      stagingBytes > 2097152 ||
      c.sessions > 1024 ||
      c.subscriptions > 128 ||
      c.bytes > 8388608 ||
      !reserve(c)
    ) {
      reasons.add("capacity");
      return false;
    }
    return true;
  };
  const forget = (resource: string, invalidate = true): void => {
    invalidateCounts();
    const r = resources.get(resource);
    if (!r) return;
    resources.delete(resource);
    for (const [key, child] of resources) if (child.parent === resource) forget(key, invalidate);
    for (const i of interests)
      if (invalidate && (i.chat === resource || i.session === resource)) interests.delete(i);
    cleanup(resource);
  };
  const remove = (resource: string): void => {
    invalidateCounts();
    entries.delete(resource);
    probed.delete(resource);
    for (const [key, r] of resources) if (r.parent === resource) probed.delete(key);
    forget(resource);
    const i = rotation.indexOf(resource);
    if (i >= 0) rotation.splice(i, 1);
  };
  const freshnessOf = (r: Resource | undefined): Freshness =>
    freshness !== "current"
      ? freshness
      : r?.state && !r.pending && !r.unavailable
        ? "current"
        : "stale";
  const install = (snap: Snapshot, target = resources): boolean => {
    const r = target.get(snap.resource);
    if (!r) return false;
    if (
      uri(snap.resource, "session") &&
      (!session(snap.state) || entries.get(snap.resource)?.summary.provider !== snap.state.provider)
    )
      return false;
    if (uri(snap.resource, "chat")) {
      const parent = r.parent ? target.get(r.parent) : undefined;
      if (
        !parent?.state ||
        !session(parent.state) ||
        !parent.state.chats.some((c) => c.resource === snap.resource)
      )
        return false;
      const member = parent.state.chats.find((c) => c.resource === snap.resource);
      if (
        !chat(snap.state) ||
        (member?.provider ?? parent.state.provider) !==
          (snap.state.provider ?? parent.state.provider)
      )
        return false;
    }
    if (session(snap.state)) {
      const members = new Set(snap.state.chats.map((c) => c.resource));
      r.inspectedChildren = r.inspectedChildren?.filter((key) => members.has(key));
    }
    r.state = snap.state;
    r.floor = snap.fromSeq;
    r.pending = false;
    r.unavailable = false;
    return true;
  };
  const reconcileMembers = (): void => {
    const owners = new Map<string, string>();
    for (const [key, r] of resources) {
      if (!r.state || !session(r.state)) continue;
      for (const c of r.state.chats) {
        const owner = owners.get(c.resource);
        if (owner && owner !== key) {
          r.unavailable = true;
          const old = resources.get(owner);
          if (old) old.unavailable = true;
          forget(c.resource);
          reasons.add("membership");
        } else owners.set(c.resource, key);
      }
    }
    for (const [key, r] of resources)
      if (r.parent) {
        const p = resources.get(r.parent);
        if (!p?.state || !session(p.state) || !p.state.chats.some((c) => c.resource === key))
          forget(key);
      }
  };
  const applyAction = (e: Envelope, target = resources): boolean => {
    const r = target.get(e.channel);
    if (!r) return true;
    if (e.serverSeq <= r.floor) return true;
    if (r.pending || !r.state) {
      r.actions.push(e);
      return true;
    }
    if (
      e.rejectionReason === undefined &&
      target === resources &&
      e.action.type === "session/chatRemoved" &&
      string(e.action.chat)
    )
      probed.delete(e.action.chat);
    if (e.rejectionReason === undefined && e.action.type === "chat/moved") {
      if (!uri(e.action.session, "session") || !r.parent) return false;
      const parent = target.get(r.parent);
      if (parent?.state) {
        const next = reduceState(parent.state, { type: "session/chatRemoved", chat: e.channel });
        if (!next) return false;
        parent.state = next;
      }
      if (target === resources) {
        probed.delete(e.channel);
        forget(e.channel);
      } else target.delete(e.channel);
      return true;
    }
    if (e.rejectionReason === undefined) {
      const next = reduceState(r.state, e.action);
      if (!next) {
        r.unavailable = true;
        return false;
      }
      r.state = next;
      if (e.action.type === "session/chatRemoved" && string(e.action.chat)) {
        const child = target.get(e.action.chat);
        if (child?.parent === e.channel) {
          if (target === resources) forget(e.action.chat);
          else target.delete(e.action.chat);
        }
        r.inspectedChildren = r.inspectedChildren?.filter((key) => key !== e.action.chat);
      }
    }
    r.floor = e.serverSeq;
    return true;
  };
  const resync = (key: string): void => {
    invalidateCounts();
    if (Date.now() - resyncWindow >= 60000) {
      resyncWindow = Date.now();
      resyncs = 0;
    }
    const r = resources.get(key);
    if (!r || r.pending || resyncs >= 2) return;
    if (key === ROOT) {
      validResume = false;
      failure("protocol");
      return;
    }
    resyncs++;
    cleanup(key);
    r.unavailable = false;
    r.state = undefined;
    r.actions = [];
    r.token = {};
  };
  const notifyCatalogue = (
    n: Notification,
    target: Map<string, Entry>,
    immediate: boolean,
  ): boolean => {
    const p = n.params;
    if (p.channel !== ROOT) return false;
    if (n.method === "root/sessionAdded") {
      if (!summary(p.summary)) return false;
      const old = target.get(p.summary.resource);
      if (
        old &&
        (old.summary.provider !== p.summary.provider ||
          old.summary.createdAt !== p.summary.createdAt)
      )
        return false;
      target.set(p.summary.resource, { summary: p.summary, token: old?.token ?? {} });
    } else if (n.method === "root/sessionRemoved") {
      if (!uri(p.session, "session")) return false;
      target.delete(p.session);
      if (immediate) remove(p.session);
    } else {
      if (!uri(p.session, "session") || !object(p.changes)) return false;
      const old = target.get(p.session);
      if (old) {
        const next = patchSummary(old.summary, p.changes);
        if (!next) return false;
        old.summary = next;
      }
    }
    return true;
  };
  const notify = (method: string, params: unknown): void => {
    if (!live()) return;
    if (
      ![
        "action",
        "root/sessionAdded",
        "root/sessionRemoved",
        "root/sessionSummaryChanged",
      ].includes(method)
    )
      return;
    if (!object(params)) {
      failure("protocol");
      return;
    }
    if (recovering) {
      staged.push({ method, params });
      if (!bounded()) {
        validResume = false;
        failure("protocol");
      }
      return;
    }
    if (method === "action") {
      if (!envelope(params)) {
        failure("protocol");
        return;
      }
      if (!applyAction(params)) resync(params.channel);
      reconcileMembers();
    } else {
      const n = { method, params };
      if (walk) {
        // The overlay is append-only. Include JSON array brackets and commas
        // without walking previously accounted notifications again.
        walk.overlayBytes += stateBytes(n) + (walk.overlay.length ? 1 : 0);
        walk.overlay.push(n);
      }
      if (!notifyCatalogue(n, entries, true)) {
        failure("protocol");
        return;
      }
    }
    if (!bounded()) {
      if (walk) {
        walkFailed();
        if (bounded()) {
          pump();
          return;
        }
      }
      validResume = false;
      failure("protocol");
      return;
    }
    pump();
  };
  const schedule = (delay: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!live()) return;
      probes = 0;
      probed.clear();
      for (const [key, r] of resources)
        if (r.unavailable) {
          cleanup(key);
          r.unavailable = false;
          r.state = undefined;
        }
      startWalk();
    }, delay);
  };
  const walkFailed = (): void => {
    invalidateCounts();
    walk = undefined;
    catalogueComplete = false;
    reasons.add("catalogue");
    schedule(30000);
  };
  const page = (): void => {
    const w = walk;
    if (!w || w.pending || !rpc?.available()) return;
    if (++w.pages > 128 || Date.now() - w.start >= 30000) {
      walkFailed();
      return;
    }
    w.pending = true;
    rpc.request(
      "listSessions",
      { channel: ROOT, limit: 100, ...(w.cursor !== undefined ? { cursor: w.cursor } : {}) },
      (result) => {
        invalidateCounts();
        if (walk !== w || !live()) return;
        w.pending = false;
        if (Date.now() - w.start >= 30000) {
          walkFailed();
          return;
        }
        if (!result.ok) {
          walkFailed();
          return;
        }
        const v = result.value;
        if (
          !object(v) ||
          !Array.isArray(v.items) ||
          !v.items.every(summary) ||
          (v.nextCursor !== undefined && !string(v.nextCursor))
        ) {
          walkFailed();
          return;
        }
        for (const item of v.items) {
          const removed = w.overlay.some(
            (n) => n.method === "root/sessionRemoved" && n.params.session === item.resource,
          );
          const old =
            w.entries.get(item.resource) ?? (removed ? undefined : entries.get(item.resource));
          if (
            old &&
            (old.summary.provider !== item.provider || old.summary.createdAt !== item.createdAt)
          ) {
            walkFailed();
            return;
          }
          w.entries.set(item.resource, {
            summary: item,
            token: entries.get(item.resource)?.token ?? {},
          });
        }
        if (w.entries.size > 1024 || !bounded()) {
          walkFailed();
          return;
        }
        if (string(v.nextCursor)) {
          if (w.cursors.has(v.nextCursor)) {
            walkFailed();
            return;
          }
          w.cursors.add(v.nextCursor);
          if (!bounded()) {
            walkFailed();
            return;
          }
          w.cursor = v.nextCursor;
          page();
          return;
        }
        for (const n of w.overlay)
          if (!notifyCatalogue(n, w.entries, false)) {
            walkFailed();
            return;
          }
        if (w.entries.size > 1024) {
          walkFailed();
          return;
        }
        const old = entries;
        entries = w.entries;
        if (!bounded()) {
          entries = old;
          walkFailed();
          return;
        }
        for (const key of old.keys()) if (!entries.has(key)) forget(key);
        // A remove/re-add creates a new token even if the late page contained the URI.
        for (const [key, e] of entries) {
          const current = old.get(key);
          if (current) e.token = current.token;
        }
        walk = undefined;
        recoveryMissing.clear();
        invalidateCounts();
        catalogueComplete = true;
        reasons.delete("catalogue");
        schedule(60000);
        pump();
      },
      () => live() && walk === w,
    );
  };
  const startWalk = (): void => {
    invalidateCounts();
    if (!live()) return;
    walk = {
      entries: new Map(),
      overlay: [],
      overlayBytes: 2,
      cursors: new Set(),
      pages: 0,
      start: Date.now(),
      pending: false,
    };
    catalogueComplete = false;
    const candidates = new Set<string>(entries.keys());
    for (const entry of entries.values())
      for (const c of entry.summary.chats ?? []) candidates.add(c.resource);
    for (const r of resources.values())
      if (r.state && session(r.state)) for (const c of r.state.chats) candidates.add(c.resource);
    for (let i = rotation.length - 1; i >= 0; i--) {
      const key = rotation[i];
      if (key && !candidates.has(key)) rotation.splice(i, 1);
    }
    if (!bounded()) {
      walkFailed();
      return;
    }
    page();
  };
  const activeSession = (key: string, e: Entry): boolean => {
    const r = resources.get(key);
    const s = r?.state;
    return (
      active(e.summary.status) ||
      e.summary.chats?.some((c) => active(c.status)) === true ||
      !!(s && session(s) && (s.inputNeeded?.length || s.chats.some((c) => active(c.status)))) ||
      [...resources.values()].some(
        (c) => c.parent === key && c.state && chat(c.state) && c.state.activeTurn,
      )
    );
  };
  const wantsSession = (key: string, e: Entry): boolean =>
    activeSession(key, e) || [...interests].some((i) => i.session === key && i.token === e.token);
  const wantChat = (parent: string, key: string, s: Session): boolean => {
    const c = s.chats.find((c) => c.resource === key);
    const r = resources.get(key);
    return (
      active(c?.status) ||
      s.inputNeeded?.some((p) => p.chat === key) === true ||
      [...interests].some((i) => i.session === parent && i.chat === key) ||
      !!(r?.state && chat(r.state) && r.state.activeTurn)
    );
  };
  const retainedActive = (key: string): boolean => {
    const state = resources.get(key)?.state;
    return !!(state && chat(state) && state.activeTurn);
  };
  const queueResource = (
    key: string,
    parent?: string,
    probe = false,
    priority = probe ? 1 : 3,
  ): boolean => {
    if (recoveryMissing.has(key)) return false;
    const existing = resources.get(key);
    if (existing) {
      existing.priority = Math.max(existing.priority ?? priority, priority);
      return true;
    }
    if (resources.size >= 128 && !probe) {
      const candidates = [...resources].filter(
        ([k, r]) =>
          k !== ROOT &&
          k !== parent &&
          (r.priority ?? 3) < priority &&
          ![...resources.values()].some(
            (child) => child.parent === k && (child.priority ?? 3) >= priority,
          ),
      );
      candidates.sort((a, b) => (a[1].priority ?? 3) - (b[1].priority ?? 3));
      const victim = candidates[0];
      if (victim) {
        forget(victim[0], false);
        reasons.add("capacity");
      }
    }
    if (resources.size >= 128) {
      reasons.add("capacity");
      return false;
    }
    if (probe && (probes >= 16 || probed.has(key))) return false;
    const r: Resource = {
      parent,
      floor: 0,
      token: {},
      pending: false,
      probe,
      priority,
      unavailable: false,
      actions: [],
    };
    resources.set(key, r);
    if (!bounded()) {
      resources.delete(key);
      invalidateCounts();
      return false;
    }
    if (probe) {
      probes++;
      probed.add(key);
      const owner = parent ? resources.get(parent) : undefined;
      if (owner && !owner.inspectedChildren?.includes(key))
        owner.inspectedChildren = [...(owner.inspectedChildren ?? []), key];
      const ix = rotation.indexOf(key);
      if (ix >= 0) rotation.splice(ix, 1);
      rotation.push(key);
      if (rotation.length > 65536) rotation.shift();
      if (!bounded()) {
        resources.delete(key);
        invalidateCounts();
        rotation.pop();
        return false;
      }
    }
    return true;
  };
  const subscribe = (key: string, r: Resource): void => {
    invalidateCounts();
    if (!rpc?.available() || r.pending || r.state || r.unavailable) return;
    r.pending = true;
    const token = r.token;
    rpc.request(
      "subscribe",
      { channel: key, view: { turns: 0 } },
      (result) => {
        invalidateCounts();
        if (!live()) return;
        if (resources.get(key) !== r || r.token !== token) {
          if (!resources.has(key)) cleanup(key);
          return;
        }
        r.pending = false;
        if (!result.ok) {
          r.unavailable = true;
          reasons.add("snapshot");
          return;
        }
        const snap = object(result.value) ? snapshot(result.value.snapshot) : undefined;
        if (!snap || snap.resource !== key || !install(snap)) {
          r.unavailable = true;
          reasons.add("snapshot");
          resync(key);
          return;
        }
        const actions = r.actions;
        r.actions = [];
        for (const action of actions)
          if (!applyAction(action)) {
            resync(key);
            break;
          }
        reconcileMembers();
        if (!bounded()) {
          r.state = undefined;
          r.unavailable = true;
          reasons.add("capacity");
        }
        pump();
      },
      () => live() && resources.get(key) === r && r.token === token,
    );
  };
  function pump(): void {
    invalidateCounts();
    if (pumping || !live() || recovering || freshness !== "current") return;
    pumping = true;
    try {
      page();
      for (const i of interests) {
        if (i.resolved) continue;
        const state = resources.get(i.session)?.state;
        if (state && session(state)) {
          i.chat = state.defaultChat;
          i.resolved = true;
          if (!bounded()) {
            i.chat = undefined;
            invalidateCounts();
          }
        }
      }
      // Recompute demand before choosing any eviction victim. Child demand protects
      // its parent, including pending subscriptions and validated active turns.
      for (const [key, r] of resources) {
        if (!r.parent) continue;
        const state = resources.get(r.parent)?.state;
        r.priority =
          state &&
          session(state) &&
          (active(state.chats.find((c) => c.resource === key)?.status) ||
            state.inputNeeded?.some((p) => p.chat === key) ||
            retainedActive(key))
            ? 3
            : [...interests].some((i) => i.session === r.parent && i.chat === key)
              ? 2
              : 1;
      }
      for (const [key, r] of resources) {
        if (r.parent || key === ROOT) continue;
        const e = entries.get(key);
        r.priority = Math.max(
          e && activeSession(key, e) ? 3 : e && wantsSession(key, e) ? 2 : 1,
          ...[...resources.values()]
            .filter((child) => child.parent === key)
            .map((child) => child.priority ?? 1),
        );
      }
      // Retained work precedes explicit idle interest, which precedes probes.
      for (const [key, e] of [...entries].sort(
        (a, b) => Number(activeSession(b[0], b[1])) - Number(activeSession(a[0], a[1])),
      ))
        if (wantsSession(key, e))
          queueResource(key, undefined, false, activeSession(key, e) ? 3 : 2);
      for (const [key, r] of resources)
        if (r.state && session(r.state) && !r.unavailable)
          for (const c of r.state.chats)
            if (wantChat(key, c.resource, r.state))
              queueResource(
                c.resource,
                key,
                false,
                active(c.status) ||
                  r.state.inputNeeded?.some((p) => p.chat === c.resource) ||
                  retainedActive(c.resource)
                  ? 3
                  : 2,
              );
      const candidates: { key: string; parent?: string }[] = [];
      for (const [key, e] of entries) {
        if (
          !resources.has(key) &&
          (!e.summary.chats || e.summary.chats.some((c) => c.status === undefined))
        )
          candidates.push({ key });
        const r = resources.get(key);
        if (r?.state && session(r.state) && !r.unavailable)
          for (const c of r.state.chats) {
            const compact = e.summary.chats?.find((x) => x.resource === c.resource);
            if (!resources.has(c.resource) && compact?.status === undefined)
              candidates.push({ key: c.resource, parent: key });
          }
      }
      candidates.sort(
        (a, b) =>
          rotation.indexOf(a.key) - rotation.indexOf(b.key) ||
          Number(!!b.parent) - Number(!!a.parent),
      );
      for (const c of candidates) queueResource(c.key, c.parent, true);
      for (const [key, r] of resources) {
        if (key === ROOT) continue;
        if (!r.state && !r.probe) {
          if (r.parent) {
            const p = resources.get(r.parent);
            if (!p?.state || !session(p.state) || !wantChat(r.parent, key, p.state)) {
              forget(key);
              continue;
            }
          } else {
            const e = entries.get(key);
            if (!e || !wantsSession(key, e)) {
              forget(key);
              continue;
            }
          }
        }
        if (r.state && !r.pending && !r.unavailable) {
          if (r.parent) {
            const p = resources.get(r.parent);
            if (p?.state && session(p.state) && !wantChat(r.parent, key, p.state)) {
              forget(key);
              continue;
            }
          } else {
            const e = entries.get(key);
            if (
              e &&
              session(r.state) &&
              !wantsSession(key, e) &&
              !r.state.chats.some(
                (c) =>
                  e.summary.chats?.find((compact) => compact.resource === c.resource)?.status ===
                    undefined && !r.inspectedChildren?.includes(c.resource),
              ) &&
              ![...resources.values()].some((c) => c.parent === key)
            ) {
              forget(key);
              continue;
            }
          }
        }
        subscribe(key, r);
      }
    } finally {
      pumping = false;
    }
  }
  const handshakeDone = (): void => {
    invalidateCounts();
    recovering = false;
    freshness = "current";
    validResume = true;
    // Include recovery-time catalogue notifications in the new walk overlay.
    startWalk();
    const buffered = staged;
    staged = [];
    for (const n of buffered) {
      notify(n.method, n.params);
      if (!live()) return;
    }
    reconcileMembers();
    if (!bounded()) {
      validResume = false;
      failure("protocol");
      return;
    }
    if (live()) heartbeat = setTimeout(ping, 20000);
  };
  const ping = (): void => {
    if (!live()) return;
    rpc?.request("ping", { channel: ROOT }, (r) => {
      if (!r.ok || r.value !== null) failure("protocol");
    });
    heartbeat = setTimeout(ping, 20000);
  };
  const recover = (value: unknown): boolean => {
    if (!object(value)) return false;
    const retained = counts();
    const incoming = stateBytes(value);
    if (
      incoming > 2097152 ||
      retained.bytes + incoming > 8388608 ||
      !reserve({ ...retained, bytes: retained.bytes + incoming })
    )
      return false;
    const target = new Map(
      [...resources].map(([key, r]) => [key, { ...r, actions: [], state: r.state }]),
    );
    // Account for staged resource containers and every independently reduced state.
    // Unchanged states and incoming snapshots share their existing representations.
    const recoveryBounded = (clone?: State, action?: Fields): boolean => {
      let extra = stateBytes([...target].map(([key, r]) => [key, { ...r, state: undefined }]));
      if (value.type === "replay") {
        for (const [key, r] of target)
          if (r.state !== resources.get(key)?.state) extra += stateBytes(r.state);
      }
      if (clone) extra += stateBytes(clone) + stateBytes(action);
      // Replay duplicate validation also retains an encoded copy of its actions.
      if (value.type === "replay") extra += incoming;
      const bytes = retained.bytes + incoming + extra;
      return bytes <= 8388608 && reserve({ ...retained, bytes });
    };
    if (!recoveryBounded()) return false;
    const omitted = new Set<string>();
    const missing = (key: string): void => {
      omitted.add(key);
      target.delete(key);
      for (const [k, r] of target)
        if (r.parent === key) {
          omitted.add(k);
          target.delete(k);
        }
    };
    if (value.type === "snapshot") {
      if (!Array.isArray(value.snapshots) || value.snapshots.length > 128) return false;
      const snaps: Snapshot[] = [];
      const seen = new Set<string>();
      for (const raw of value.snapshots) {
        const s = snapshot(raw);
        if (!s || !target.has(s.resource) || seen.has(s.resource)) return false;
        snaps.push(s);
        seen.add(s.resource);
      }
      if (!seen.has(ROOT)) return false;
      for (const key of target.keys()) if (!seen.has(key)) missing(key);
      snaps.sort((a, b) => Number(uri(a.resource, "chat")) - Number(uri(b.resource, "chat")));
      for (const s of snaps) {
        if (!target.has(s.resource) && uri(s.resource, "chat")) continue;
        if (!install(s, target)) return false;
      }
    } else if (value.type === "replay") {
      if (
        !Array.isArray(value.actions) ||
        value.actions.length > 2048 ||
        !Array.isArray(value.missing) ||
        !value.missing.every(string) ||
        value.missing.includes(ROOT)
      )
        return false;
      // Validate against the requested set before cascading parent removals.
      if (!value.missing.every((key) => resources.has(key))) return false;
      for (const key of value.missing) missing(key);
      let last = -1;
      const seen = new Map<number, string>();
      for (const raw of value.actions) {
        if (!envelope(raw) || !resources.has(raw.channel)) return false;
        const encoded = JSON.stringify(raw);
        const prior = seen.get(raw.serverSeq);
        if (prior !== undefined) {
          if (prior !== encoded) return false;
          continue;
        }
        if (raw.serverSeq < last) return false;
        seen.set(raw.serverSeq, encoded);
        last = raw.serverSeq;
        const resource = target.get(raw.channel);
        if (resource && raw.serverSeq > resource.floor && raw.rejectionReason === undefined) {
          const cloned =
            raw.action.type === "chat/moved" && resource.parent
              ? target.get(resource.parent)?.state
              : resource.state;
          if (!recoveryBounded(cloned, raw.action)) return false;
        }
        if (!applyAction(raw, target) || !recoveryBounded()) return false;
      }
    } else return false;
    if (!recoveryBounded()) return false;
    for (const i of interests)
      if (!target.has(i.session) || (i.chat && !target.has(i.chat))) interests.delete(i);
    resources = target;
    for (const key of omitted) recoveryMissing.add(key);
    invalidateCounts();
    return true;
  };
  return {
    counts,
    resumable: () => validResume && resources.has(ROOT),
    read(): AgentObservation {
      const rootState = resources.get(ROOT)?.state;
      const agents = rootState && root(rootState) ? rootState.agents : [];
      let complete = catalogueComplete && freshness === "current";
      const sessions = [...entries].map(([key, e]) => {
        const r = resources.get(key);
        const state = r?.state && session(r.state) ? r.state : undefined;
        const chats = (state?.chats ?? e.summary.chats ?? []).map((c) => {
          const cr = resources.get(c.resource);
          const cs = cr?.state && chat(cr.state) ? cr.state : undefined;
          const cf = freshnessOf(r) === "current" ? freshnessOf(cr) : freshnessOf(r);
          const current = cf === "current";
          const backend = agents.find(
            (a) =>
              a.provider === (c.provider ?? cs?.provider ?? state?.provider ?? e.summary.provider),
          );
          const hidden = (c.interactivity ?? cs?.interactivity) === "hidden";
          const blocked =
            cs?.activeTurn?.responseParts.some(
              (p) =>
                p.kind === "toolCall" &&
                object(p.toolCall) &&
                p.toolCall.status === "auth-required",
            ) ||
            state?.inputNeeded?.some(
              (p) => p.chat === c.resource && p.kind === "toolAuthentication",
            ) ||
            backend?.protectedResources?.some((p) => p.required !== false) ||
            (Array.isArray(state?.customizations) &&
              state.customizations.some(
                (c) =>
                  object(c) &&
                  c.type === "mcpServer" &&
                  object(c.state) &&
                  c.state.kind === "authRequired",
              ));
          const reason = !current
            ? "stale"
            : hidden
              ? "hidden"
              : (c.interactivity ?? cs?.interactivity ?? "full") !== "full"
                ? "read-only"
                : state?.lifecycle !== "ready"
                  ? "session-not-ready"
                  : !backend
                    ? "provider-unavailable"
                    : blocked
                      ? "authentication"
                      : "eligible";
          if (!current) complete = false;
          return {
            resource: c.resource,
            freshness: cf,
            ...(cs ? { state: cs } : {}),
            history: {
              available: !!cs && !hidden,
              reason: cs && !hidden ? "retained" : "unavailable",
              retainedTurns: cs?.turns.length ?? 0,
              more: !!cs?.turnsNextCursor,
            },
            observation: {
              available: current && !hidden,
              reason: current && !hidden ? "current" : hidden ? "hidden" : "stale",
            },
            continuation: { available: reason === "eligible", reason },
            capabilities: {
              multipleChats: object(backend?.capabilities?.multipleChats),
              multipleWorkingDirectories: object(backend?.capabilities?.multipleWorkingDirectories),
            },
          };
        });
        if (!state) complete = false;
        return {
          summary: e.summary,
          freshness: freshnessOf(r),
          ...(state ? { state } : {}),
          chats,
        };
      });
      return immutable(
        structuredClone({
          registrationId,
          freshness,
          catalogueComplete,
          observationComplete: complete,
          reasons: [...reasons],
          sessions,
        }),
      );
    },
    interest(sessionURI: string, chatURI?: string): { dispose(): void } | undefined {
      const e = entries.get(sessionURI);
      if (!e) return;
      const state = resources.get(sessionURI)?.state;
      if (
        chatURI &&
        (!state || !session(state) || !state.chats.some((c) => c.resource === chatURI))
      )
        return;
      if (interests.size >= 2048) return;
      const i: Interest = {
        session: sessionURI,
        chat: chatURI,
        token: e.token,
        resolved: chatURI !== undefined,
      };
      interests.add(i);
      if (!bounded()) {
        interests.delete(i);
        invalidateCounts();
        return;
      }
      pump();
      return {
        dispose() {
          invalidateCounts();
          interests.delete(i);
          pump();
        },
      };
    },
    connect(
      socket: TunnelSocket,
      current: () => boolean,
      ready: () => void,
      fail: (reason: "protocol" | "timeout" | "resume") => void,
    ): { dispose(): void } {
      invalidateCounts();
      live = current;
      failure = fail;
      connected = false;
      freshness = "recovering";
      catalogueComplete = false;
      recovering = true;
      recoveryMissing.clear();
      reasons.clear();
      probes = 0;
      probed.clear();
      resyncs = 0;
      rpc = startAgentAhp({ socket, current, fail, notification: notify, capacity: pump });
      // Only fully validated subscriptions form a resume tuple.
      for (const [key, r] of resources) if (!r.state || r.pending || r.unavailable) forget(key);
      connected = true;
      const resume = validResume && resources.has(ROOT);
      if (!resume) {
        clientId = randomUUID();
        resources = new Map([
          [ROOT, { floor: 0, token: {}, pending: false, unavailable: false, actions: [] }],
        ]);
      }
      const params = resume
        ? {
            channel: ROOT,
            clientId,
            lastSeenServerSeq: Math.min(...[...resources.values()].map((r) => r.floor)),
            subscriptions: [...resources.keys()],
          }
        : { channel: ROOT, clientId, protocolVersions: ["0.3.0"], initialSubscriptions: [ROOT] };
      if (!bounded()) {
        validResume = false;
        failure("protocol");
      }
      if (live())
        rpc.request(resume ? "reconnect" : "initialize", params, (result) => {
          if (!live()) return;
          if (!result.ok) {
            validResume = false;
            failure(resume ? "resume" : "protocol");
            return;
          }
          if (resume) {
            const value = result.value;
            if (
              object(value) &&
              ((value.type === "replay" &&
                Array.isArray(value.missing) &&
                value.missing.includes(ROOT)) ||
                (value.type === "snapshot" &&
                  Array.isArray(value.snapshots) &&
                  !value.snapshots.some((s) => object(s) && s.resource === ROOT)))
            ) {
              validResume = false;
              failure("resume");
              return;
            }
            if (!recover(result.value)) {
              validResume = false;
              failure("protocol");
              return;
            }
          } else {
            const v = result.value;
            if (
              !object(v) ||
              v.protocolVersion !== "0.3.0" ||
              !sequence(v.serverSeq) ||
              !Array.isArray(v.snapshots) ||
              v.snapshots.length !== 1
            ) {
              failure("protocol");
              return;
            }
            const snap = snapshot(v.snapshots[0]);
            if (!snap || snap.resource !== ROOT || snap.fromSeq > v.serverSeq || !install(snap)) {
              failure("protocol");
              return;
            }
          }
          handshakeDone();
          if (live()) ready();
        });
      const ownedRpc = rpc;
      let disposed = false;
      return {
        dispose() {
          if (disposed) return;
          disposed = true;
          invalidateCounts();
          ownedRpc.dispose();
          cleanups.clear();
          connected = false;
          freshness = "stale";
          catalogueComplete = false;
          clearTimeout(timer);
          clearTimeout(heartbeat);
          walk = undefined;
          staged = [];
          recovering = false;
        },
      };
    },
    revoke(): void {
      invalidateCounts();
      validResume = false;
      rpc?.dispose();
      clearTimeout(timer);
      clearTimeout(heartbeat);
      entries.clear();
      resources.clear();
      recoveryMissing.clear();
      interests.clear();
      cleanups.clear();
      rotation.length = 0;
      walk = undefined;
      staged = [];
      connected = false;
      freshness = "stale";
    },
  };
}
