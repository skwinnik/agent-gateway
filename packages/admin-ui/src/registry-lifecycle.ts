import type { RegistrySnapshot, RegistryWork, IssuedLink } from "./registry-client.ts";
import {
  issueRegistryLink,
  readRegistry,
  revokeRegistryLink,
  setAgentDisabled,
  setRegistryTtl,
} from "./registry-client.ts";

export interface RegistryView {
  readonly snapshot: RegistrySnapshot | null;
  readonly issued: IssuedLink | null;
  readonly message: string;
  readonly busy: boolean;
  readonly refresh: () => void;
  readonly issue: () => void;
  readonly defaults: (minutes: number) => void;
  readonly revoke: (id: string) => void;
  readonly disable: (id: string, disabled: boolean) => void;
}
export const initialRegistry: RegistryView = {
  snapshot: null,
  issued: null,
  message: "Registry unavailable. Refresh to try again.",
  busy: false,
  refresh: () => undefined,
  issue: () => undefined,
  defaults: () => undefined,
  revoke: () => undefined,
  disable: () => undefined,
};
type Active = RegistryWork & { timer: ReturnType<typeof setTimeout> };
export class RegistryLifecycle {
  private readonly publish: (view: RegistryView) => void;
  private readonly request: typeof fetch;
  private active: Active | null = null;
  private generation = 0;
  private disposed = false;
  private entered = false;
  constructor(publish: (view: RegistryView) => void, request: typeof fetch = fetch) {
    this.publish = publish;
    this.request = request;
  }
  start(): void {
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.hide);
    window.addEventListener("pageshow", this.show);
    window.addEventListener("popstate", this.navigate);
    window.addEventListener("hashchange", this.navigate);
    this.show();
  }
  stop(): void {
    this.disposed = true;
    this.cancel();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.hide);
    window.removeEventListener("pageshow", this.show);
    window.removeEventListener("popstate", this.navigate);
    window.removeEventListener("hashchange", this.navigate);
  }
  private view(
    snapshot: RegistrySnapshot | null,
    issued: IssuedLink | null,
    message: string,
    busy: boolean,
  ): RegistryView {
    return {
      snapshot,
      issued,
      message,
      busy,
      refresh: this.refresh,
      issue: this.issue,
      defaults: this.defaults,
      revoke: this.revoke,
      disable: this.disable,
    };
  }
  private cancel(): void {
    this.generation++;
    const active = this.active;
    this.active = null;
    if (!active) return;
    clearTimeout(active.timer);
    active.controller.abort();
    if (active.reader) {
      void active.reader.cancel().catch(() => undefined);
      active.reader = null;
    }
  }
  private readonly onVisibility = (): void => {
    if (document.hidden) this.hide();
    else this.show();
  };
  private readonly hide = (): void => {
    this.entered = false;
    this.cancel();
    if (!this.disposed) this.publish(this.view(null, null, "", false));
  };
  private readonly show = (): void => {
    if (this.disposed || document.hidden || this.entered) return;
    this.entered = true;
    this.refresh();
  };
  private readonly navigate = (): void => {
    this.hide();
    this.show();
  };
  private current(work: Active, generation: number): boolean {
    return (
      !this.disposed &&
      this.entered &&
      this.active === work &&
      this.generation === generation &&
      !work.controller.signal.aborted
    );
  }
  private fail(work: Active, generation: number): void {
    if (this.disposed || !this.entered || this.active !== work || this.generation !== generation)
      return;
    this.cancel();
    this.publish(this.view(null, null, "Registry unavailable. Refresh to try again.", false));
  }
  private run(action?: (work: Active) => Promise<IssuedLink | void>): void {
    this.cancel();
    if (this.disposed || !this.entered || document.hidden) return;
    const generation = this.generation;
    const work: Active = {
      controller: new AbortController(),
      deadline: performance.now() + 5000,
      reader: null,
      timer: setTimeout(() => this.fail(work, generation), 5000),
    };
    this.active = work;
    this.publish(this.view(null, null, "Loading registry…", true));
    void (async () => {
      try {
        const issued = await action?.(work);
        if (!this.current(work, generation)) return;
        const snapshot = await readRegistry(work, this.request);
        if (!this.current(work, generation)) return;
        clearTimeout(work.timer);
        this.active = null;
        this.publish(
          this.view(
            snapshot,
            issued ?? null,
            issued ? "Link issued. Copy it now; it will not be shown again." : "Registry updated.",
            false,
          ),
        );
      } catch {
        this.fail(work, generation);
      }
    })();
  }
  readonly refresh = (): void => this.run();
  readonly issue = (): void => this.run((work) => issueRegistryLink(work, this.request));
  readonly defaults = (minutes: number): void =>
    this.run((work) => setRegistryTtl(work, minutes, this.request));
  readonly revoke = (id: string): void =>
    this.run((work) => revokeRegistryLink(work, id, this.request));
  readonly disable = (id: string, disabled: boolean): void =>
    this.run((work) => setAgentDisabled(work, id, disabled, this.request));
}
