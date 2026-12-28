import type { StatusView } from "./protected-page.tsx";
import { readGatewayStatus, type StatusWork } from "./status-client.ts";

export const initialStatus: StatusView = {
  revision: "",
  storageMode: "",
  message: "Status unavailable. Reload the page after access is restored.",
  busy: false,
  ready: false,
  refresh: () => undefined,
};

export class StatusLifecycle {
  private readonly publish: (view: StatusView) => void;
  private readonly request: typeof fetch;
  private active: (StatusWork & { timer: ReturnType<typeof setTimeout> }) | null = null;
  private entered = false;
  private started = false;
  private disposed = false;
  private generation = 0;
  private readonly onVisibility = (): void => {
    if (document.hidden) this.hide();
    else this.enter();
  };
  private readonly onHide = (): void => this.hide();
  private readonly onShow = (): void => this.enter();

  constructor(publish: (view: StatusView) => void, request: typeof fetch = fetch) {
    this.publish = publish;
    this.request = request;
  }

  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onHide);
    window.addEventListener("pageshow", this.onShow);
    this.publish({ ...initialStatus, ready: true, refresh: this.load });
    this.enter();
  }

  stop(): void {
    this.disposed = true;
    this.cancel();
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onHide);
    window.removeEventListener("pageshow", this.onShow);
  }

  private cancel(): void {
    this.generation++;
    const work = this.active;
    this.active = null;
    if (!work) return;
    clearTimeout(work.timer);
    work.controller.abort();
    if (work.reader) {
      void work.reader.cancel().catch(() => undefined);
      work.reader = null;
    }
  }

  private readonly hide = (): void => {
    this.entered = false;
    this.cancel();
    if (!this.disposed)
      this.publish({ ...initialStatus, ready: true, refresh: this.load, message: "" });
  };

  private readonly enter = (): void => {
    if (this.disposed || document.hidden || this.entered) return;
    this.entered = true;
    this.load();
  };

  readonly load = (): void => {
    this.cancel();
    if (this.disposed || !this.entered || document.hidden) return;
    const generation = this.generation;
    const work: StatusWork & { timer: ReturnType<typeof setTimeout> } = {
      controller: new AbortController(),
      deadline: performance.now() + 5000,
      reader: null,
      timer: setTimeout(() => this.fail(work, generation), 5000),
    };
    this.active = work;
    this.publish({
      revision: "",
      storageMode: "",
      message: "Checking status…",
      busy: true,
      ready: true,
      refresh: this.load,
    });
    void readGatewayStatus(work, this.request).then(
      (status) => {
        if (!this.current(work, generation)) return;
        clearTimeout(work.timer);
        this.active = null;
        this.publish({
          ...status,
          message: "Status updated.",
          busy: false,
          ready: true,
          refresh: this.load,
        });
      },
      () => this.fail(work, generation),
    );
  };

  private current(work: StatusWork, generation: number): boolean {
    return (
      !this.disposed &&
      this.active === work &&
      this.generation === generation &&
      !work.controller.signal.aborted
    );
  }

  private fail(work: StatusWork, generation: number): void {
    if (!this.current(work, generation)) return;
    this.cancel();
    this.publish({
      revision: "",
      storageMode: "",
      message: "Status unavailable. Refresh to try again.",
      busy: false,
      ready: true,
      refresh: this.load,
    });
  }
}
