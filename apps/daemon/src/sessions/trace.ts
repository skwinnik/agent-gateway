import {
  DebugFilter,
  debugAcp,
  debugRecord,
  providerSecrets,
  stopReason,
  type DebugData,
  type DebugRecord,
  type Owner,
  type PiSettings,
} from "@agent-gateway/protocol";
import type { Duplex } from "node:stream";
import { parentChannel } from "../runtimes/pi/channel";
import type { Launch } from "../runtimes/builtin";
import type { Observers } from "./debug";

type Operation = DebugRecord["operation"];
type Call = { operation: Operation; start: number; generation?: string };
type Frame = {
  method?: string;
  id?: string | number | null;
  params?: { sessionId?: string; update?: unknown; toolCall?: unknown; options?: unknown };
  result?: { sessionId?: string; stopReason?: string; outcome?: unknown };
  error?: { code?: number };
};
export class AcpTrace {
  readonly processId = crypto.randomUUID();
  private calls = new Map<unknown, Call>();
  private reverse = new Map<unknown, Call>();
  private filter?: DebugFilter;
  private secrets: string[] = [];
  private sessionId?: string;
  private active = true;
  private prompts = new Map<string, { owner: Owner; until: number }>();
  get diagnostics() {
    return { processId: this.processId, generation: this.observers.generation(this.owner) ?? null };
  }
  connect(stream?: Duplex) {
    if (!stream)
      return this.observers.bind(this.owner, (generation, ready) => {
        if (!generation) this.filter = undefined;
        ready();
      });
    const activate = parentChannel(
      stream,
      (generation, record) => {
        const prompt = record.rpcId && this.prompts.get(record.rpcId);
        if (
          !prompt ||
          prompt.until < Date.now() ||
          record.processId !== this.processId ||
          generation !== this.observers.generation(prompt.owner)
        )
          return;
        this.observers.emit(prompt.owner, record);
      },
      () => {
        if (this.enabled())
          this.emit({
            operation: "setup",
            direction: "local",
            phase: "gap",
            data: { reason: "provider_unavailable" },
          });
      },
    );
    return this.observers.bind(this.owner, (generation, ready) => {
      if (!generation) this.filter = undefined;
      activate(generation, ready);
    });
  }
  private replay = false;
  private generation?: string;
  constructor(
    private observers: Observers,
    public owner: Owner,
    definition: Launch,
    pi?: PiSettings,
  ) {
    this.reset(owner, definition, pi);
  }
  reset(owner: Owner, definition: Launch, pi?: PiSettings) {
    this.release();
    this.active = true;
    this.owner = owner;
    this.secrets =
      "builtin" in definition
        ? providerSecrets(pi)
        : [
            ...Object.values(definition.env ?? {}),
            ...(definition.args ?? []).flatMap((a) => [a, a.split("=").at(-1)!]),
            ...Object.entries(process.env)
              .filter(([k]) => /token|secret|password|credential|api_key/i.test(k))
              .map(([, v]) => v ?? ""),
          ].filter(Boolean);
  }
  release() {
    this.active = false;
    this.secrets = [];
    this.filter = undefined;
    this.calls.clear();
    this.reverse.clear();
  }
  private enabled() {
    if (!this.active) return;
    const generation = this.observers.generation(this.owner);
    if (this.generation !== generation) {
      this.filter = undefined;
      this.generation = generation;
    }
    if (generation) return (this.filter ??= new DebugFilter(this.secrets));
  }
  private emit(record: Omit<DebugRecord, "source" | "processId" | "at">) {
    this.observers.emit(this.owner, {
      source: "acp",
      processId: this.processId,
      at: Date.now(),
      ...record,
    });
  }
  state(operation: Operation, data: DebugData) {
    const filter = this.enabled();
    if (filter)
      this.emit({ direction: "local", operation, phase: "state", data: filter.data(data) });
  }
  observe(direction: "in" | "out", rpc: Frame) {
    if (!this.active) return;
    try {
      this.frame(direction, rpc);
    } catch {
      /* Diagnostics cannot fail the ACP transport. */
    }
  }
  private frame(direction: "in" | "out", rpc: Frame) {
    const { id, method, params } = rpc;
    const incoming = direction === "in";
    const calls = incoming === !!method ? this.reverse : this.calls;
    const initiator = calls === this.reverse ? "agent" : "daemon";
    const filter = this.enabled();
    const rpcId = id === undefined ? undefined : filter?.safe(String(id), "rpcId");
    if (method) {
      const operation = debugRecord.shape.operation.safeParse(method).data;
      if (!operation) return;
      if (incoming && (!this.sessionId || this.sessionId !== params?.sessionId)) return;
      if (!incoming && params?.sessionId) this.sessionId = params.sessionId;
      if (operation === "session/load") this.replay = true;
      if (operation === "session/prompt") {
        const promptId = String(id);
        if (this.prompts.size >= 4) this.prompts.delete(this.prompts.keys().next().value!);
        this.prompts.set(promptId, { owner: this.owner, until: Infinity });
      }
      if (id !== undefined && calls.size < 64)
        calls.set(id, { operation, start: performance.now(), generation: this.generation });
      if (!filter) return;
      const data = debugAcp(
        !incoming
          ? params
          : operation === "session/update"
            ? { sessionId: this.sessionId, update: params?.update }
            : { sessionId: this.sessionId, toolCall: params?.toolCall, options: params?.options },
        filter,
      );
      if (operation === "session/prompt" && data.blocks?.length === 2) data.delivery = "context";
      if (rpcId === "[omitted]") data.omitted = true;
      if (this.replay && incoming) data.replay = true;
      this.emit({
        direction,
        initiator,
        operation,
        phase: id === undefined ? "notification" : "request",
        rpcId,
        data,
      });
      return;
    }
    const call = calls.get(id);
    if (!call) return;
    calls.delete(id);
    const { operation } = call;
    if (operation === "session/new" && typeof rpc.result?.sessionId === "string")
      this.sessionId = rpc.result.sessionId;
    if (operation === "session/load") this.replay = false;
    const pending = this.prompts.get(String(id));
    if (operation === "session/prompt" && pending) pending.until = Date.now() + 5000;
    if (!filter) return;
    const invalid =
      (operation === "session/prompt" && !stopReason.safeParse(rpc.result?.stopReason).success) ||
      (operation === "session/new" && typeof rpc.result?.sessionId !== "string");
    const result =
      operation === "session/prompt"
        ? { stopReason: rpc.result?.stopReason }
        : operation === "session/new"
          ? { sessionId: rpc.result?.sessionId }
          : operation === "session/request_permission" || operation === "_session/steering"
            ? { outcome: rpc.result?.outcome }
            : {};
    const failed = !!rpc.error || invalid;
    const data: DebugData = failed
      ? {
          omitted: true,
          outcome:
            rpc.error?.code === -32000
              ? "auth_required"
              : invalid && !rpc.error
                ? "protocol_error"
                : "agent_error",
        }
      : debugAcp(result, filter);
    if (rpc.result && Object.keys(rpc.result).some((key) => !Object.hasOwn(result, key)))
      data.omitted = true;
    if (rpcId === "[omitted]") data.omitted = true;
    if (call.generation !== this.generation) data.partial = true;
    this.emit({
      operation,
      initiator,
      direction,
      rpcId,
      phase: failed ? "error" : "response",
      elapsedMs: performance.now() - call.start,
      data,
    });
  }
}
