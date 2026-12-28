import {
  createChannel,
  createChat,
  listChannels,
  pageChats,
  replaceChatGrants,
  rotateChannelCredential,
  setChannelState,
  type Channel,
  type ChannelCredential,
  type ChannelWork,
  type Chat,
} from "./channel-client.ts";
export interface ChannelView {
  readonly channels: readonly Channel[] | null;
  readonly selected: string | null;
  readonly chats: readonly Chat[];
  readonly nextAfter: string | null;
  readonly credential: ChannelCredential | null;
  readonly message: string;
  readonly busy: boolean;
  readonly refresh: () => void;
  readonly select: (id: string) => void;
  readonly more: () => void;
  readonly create: (id: string, enabled: boolean) => void;
  readonly state: (id: string, enabled: boolean) => void;
  readonly rotate: (id: string) => void;
  readonly addChat: (channelId: string, chatId: string) => void;
  readonly grants: (channelId: string, chatId: string, agentIds: readonly string[]) => void;
  readonly clearCredential: () => void;
}
const unavailable = "Channels unavailable. Refresh to try again.";
const noop = (): void => undefined;
export const initialChannels: ChannelView = {
  channels: null,
  selected: null,
  chats: [],
  nextAfter: null,
  credential: null,
  message: unavailable,
  busy: false,
  refresh: noop,
  select: noop,
  more: noop,
  create: noop,
  state: noop,
  rotate: noop,
  addChat: noop,
  grants: noop,
  clearCredential: noop,
};
type Active = ChannelWork & { timer: ReturnType<typeof setTimeout> };
export class ChannelLifecycle {
  private readonly publish: (view: ChannelView) => void;
  private readonly request: typeof fetch;
  private active: Active | null = null;
  private generation = 0;
  private entered = false;
  private disposed = false;
  private selected: string | null = null;
  private viewState: ChannelView = initialChannels;
  constructor(publish: (view: ChannelView) => void, request: typeof fetch = fetch) {
    this.publish = publish;
    this.request = request;
  }
  start(): void {
    if (this.disposed) return;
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
    this.emit(null, [], null, null, "", false);
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.hide);
    window.removeEventListener("pageshow", this.show);
    window.removeEventListener("popstate", this.navigate);
    window.removeEventListener("hashchange", this.navigate);
  }
  private emit(
    channels: readonly Channel[] | null,
    chats: readonly Chat[],
    nextAfter: string | null,
    credential: ChannelCredential | null,
    message: string,
    busy: boolean,
  ): void {
    const view: ChannelView = {
      channels,
      chats,
      nextAfter,
      selected: this.selected,
      credential,
      message,
      busy,
      refresh: this.refresh,
      select: this.select,
      more: this.more,
      create: this.create,
      state: this.state,
      rotate: this.rotate,
      addChat: this.addChat,
      grants: this.grants,
      clearCredential: this.clearCredential,
    };
    this.viewState = view;
    this.publish(view);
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
  private readonly onVisibility = (): void => {
    if (document.hidden) this.hide();
    else this.show();
  };
  private readonly hide = (): void => {
    this.entered = false;
    this.cancel();
    if (!this.disposed) this.emit(null, [], null, null, "", false);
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
    this.emit(null, [], null, null, unavailable, false);
  }
  private run(action?: (work: Active) => Promise<ChannelCredential | void>, more = false): void {
    const previous = this.viewState;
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
    this.emit(
      more ? previous.channels : null,
      more ? previous.chats : [],
      more ? previous.nextAfter : null,
      null,
      more ? "Loading more chats…" : "Loading channels…",
      true,
    );
    void (async () => {
      try {
        const credential = await action?.(work);
        if (!this.current(work, generation)) return;
        if (more) {
          if (!this.selected || !previous.nextAfter) throw new Error("Missing cursor");
          const page = await pageChats(work, this.selected, previous.nextAfter, 100, this.request);
          if (!this.current(work, generation)) return;
          const chats = [...previous.chats, ...page.items];
          if (new Set(chats.map((chat) => chat.id)).size !== chats.length)
            throw new Error("Duplicate chat");
          clearTimeout(work.timer);
          this.active = null;
          this.emit(previous.channels, chats, page.nextAfter, null, "Chats updated.", false);
          return;
        }
        const channels = await listChannels(work, this.request);
        if (!this.current(work, generation)) return;
        if (this.selected && !channels.some((channel) => channel.id === this.selected))
          this.selected = null;
        const page = this.selected
          ? await pageChats(work, this.selected, null, 100, this.request)
          : { items: [], nextAfter: null };
        if (!this.current(work, generation)) return;
        clearTimeout(work.timer);
        this.active = null;
        this.emit(
          channels,
          page.items,
          page.nextAfter,
          credential ?? null,
          credential
            ? "Credential rotated. Copy the bearer now; it will not be shown again."
            : "Channels updated.",
          false,
        );
      } catch {
        this.fail(work, generation);
      }
    })();
  }
  readonly refresh = (): void => this.run();
  readonly select = (id: string): void => {
    this.selected = id;
    this.run();
  };
  readonly more = (): void => {
    if (this.viewState.nextAfter) this.run(undefined, true);
  };
  readonly create = (id: string, enabled: boolean): void =>
    this.run(async (work) => {
      await createChannel(work, id, enabled, this.request);
    });
  readonly state = (id: string, enabled: boolean): void =>
    this.run(async (work) => {
      await setChannelState(work, id, enabled, this.request);
    });
  readonly rotate = (id: string): void =>
    this.run((work) => rotateChannelCredential(work, id, this.request));
  readonly addChat = (channelId: string, chatId: string): void =>
    this.run(async (work) => {
      await createChat(work, channelId, chatId, this.request);
    });
  readonly grants = (channelId: string, chatId: string, agentIds: readonly string[]): void =>
    this.run(async (work) => {
      await replaceChatGrants(work, channelId, chatId, agentIds, this.request);
    });
  readonly clearCredential = (): void => {
    this.emit(
      this.viewState.channels,
      this.viewState.chats,
      this.viewState.nextAfter,
      null,
      this.viewState.message,
      false,
    );
  };
}
