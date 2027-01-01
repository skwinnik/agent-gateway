import {
  RuntimeError,
  assistantsRuntimeResults as runtimeResults,
  piId,
  type RuntimeMethod,
  type RuntimeResult,
} from "@agent-gateway/protocol";
import type { RemoteCall } from "./remote";
import type { Daemons } from "./daemons";
import { changedBinding, type AgentInput, type AgentEdit, type Binding } from "./resources";
import { HistoryError, type History } from "./history";

export class Bindings {
  private latest = new Map<string, number>();
  private sequence = 0;
  private pending = new Map<string, Promise<void>>();

  constructor(
    private daemons: Daemons,
    private history: History,
    private remote: RemoteCall,
  ) {}

  // Serialize saves and removals per host, without holding SQLite across a network call.
  private async exclusive<T>(id: string, operation: () => Promise<T>) {
    this.daemons.detail(id);
    const registration = this.daemons.registration(id);
    const previous = this.pending.get(id);
    let resolve!: () => void;
    const promise = new Promise<void>((finish) => {
      resolve = finish;
    });
    this.pending.set(id, promise);
    try {
      if (previous) await previous;
      this.daemons.detail(id);
      if (registration !== this.daemons.registration(id))
        throw new RuntimeError("daemon_unavailable");
      return await operation();
    } finally {
      resolve();
      if (this.pending.get(id) === promise) this.pending.delete(id);
    }
  }

  private async list<T>(daemonId: string, accept: (list: RuntimeResult<"runtimes.list">) => T) {
    const registration = this.daemons.registration(daemonId);
    const order = ++this.sequence;
    const candidates = this.history.bindings(daemonId);
    const result = runtimeResults["runtimes.list"].safeParse(
      await this.remote(daemonId, "runtimes.list", {}),
    );
    if (!result.success) throw new RuntimeError("outcome_unknown");
    this.daemons.detail(daemonId);
    if (registration !== this.daemons.registration(daemonId))
      throw new RuntimeError("daemon_unavailable");
    if (order < (this.latest.get(daemonId) ?? 0)) throw new RuntimeError("stale_revision");
    this.latest.set(daemonId, order);
    const present = new Set(result.data.runtimes.map((r) => r.runtimeId));
    this.history.reconcile(
      daemonId,
      candidates.filter(
        (a) =>
          !a.unavailableReason &&
          (registration?.assistants || a.runtimeId !== piId) &&
          !present.has(a.runtimeId),
      ),
    );
    return accept(result.data);
  }

  async runtime(daemonId: string, method: RuntimeMethod, params: unknown) {
    if (method === "runtimes.list") return this.list(daemonId, (list) => list);
    if (method === "runtimes.remove")
      return this.exclusive(daemonId, async () => {
        const result = runtimeResults[method].safeParse(
          await this.remote(daemonId, method, params),
        );
        if (
          !result.success ||
          result.data.runtimeId !== (params as { runtimeId: string }).runtimeId
        )
          throw new RuntimeError("outcome_unknown");
        this.latest.set(daemonId, ++this.sequence);
        this.history.reconcile(
          daemonId,
          this.history
            .bindings(daemonId)
            .filter((a) => !a.unavailableReason && a.runtimeId === result.data.runtimeId),
        );
        return result.data;
      });
    const result = runtimeResults[method].parse(await this.remote(daemonId, method, params));
    if (method === "runtimes.add" || method === "runtimes.replace")
      this.latest.set(daemonId, ++this.sequence);
    return result;
  }

  private validate<T>(
    { daemonId, runtimeId }: Pick<Binding, "daemonId" | "runtimeId">,
    replace: boolean,
    save: (root?: string) => T,
  ) {
    return this.exclusive(daemonId, () =>
      this.list(daemonId, ({ runtimes }) => {
        const runtime = runtimes.find((r) => r.runtimeId === runtimeId);
        if (!runtime) throw new RuntimeError("runtime_not_found");
        if (
          replace &&
          runtime.lastCheck?.status === "passed" &&
          runtime.lastCheck.instructionModes?.length === 1
        )
          throw new HistoryError("invalid_request");
        return save("workspaceRoot" in runtime ? runtime.workspaceRoot : undefined);
      }),
    );
  }

  create(input: AgentInput) {
    return this.validate(input, input.instructions?.mode === "replace", (root) =>
      this.history.createAgent(input, root),
    );
  }

  async edit(id: string, edit: AgentEdit) {
    const current = this.history.agent(id);
    const save = (root?: string) => this.history.editAgent(current, edit, root);
    const replace =
      (edit.instructions === undefined ? current.instructions : edit.instructions)?.mode ===
      "replace";
    if ("daemonId" in edit && (!current.available || changedBinding(current, edit)))
      return this.validate(edit, replace, save);
    if (edit.instructions?.mode === "replace" && current.runtimeId !== piId)
      return this.validate(current, true, save);
    return save();
  }
}
