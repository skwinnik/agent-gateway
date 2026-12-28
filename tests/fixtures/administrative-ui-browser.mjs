import { setImmediate } from "node:timers/promises";
import { createContext, Script } from "node:vm";
import { gatewayScript } from "../../packages/admin-ui/src/index.mjs";

// This deliberately small DOM defines the public selector contract. A separate
// test checks that the real shared HTML supplies these native accessible nodes.
export const selectors = Object.freeze({
  status: "#admin-status",
  revision: "#admin-revision",
  mode: "#admin-storage-mode",
  message: "#admin-message",
  refresh: "#admin-refresh",
});
export const flush = async () => {
  for (let turn = 0; turn < 32; turn++) await Promise.resolve();
  // Node's native stream tee queues nextTick work that Promise turns alone cannot
  // drain. Yield to native tasks without advancing the browser's virtual clock.
  await setImmediate();
};
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

export function browser({ hidden = false } = {}) {
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  const calls = [];
  const effects = { html: 0, storage: 0, credentials: 0, console: 0, refreshBeforeListener: 0 };
  class Element extends EventTarget {
    constructor(id, tagName = "SPAN") {
      super();
      this.id = id;
      this.tagName = tagName;
      this.disabled = false;
      this.nativeHidden = id === "admin-refresh";
      this.clickAttached = false;
      this.attributes = new Map();
      this.value = "";
      this.writes = [];
    }
    addEventListener(type, listener, options) {
      super.addEventListener(type, listener, options);
      if (type === "click" && listener) this.clickAttached = true;
    }
    get hidden() {
      return this.nativeHidden;
    }
    set hidden(value) {
      if (this.id === "admin-refresh" && !value && !this.clickAttached)
        effects.refreshBeforeListener++;
      this.nativeHidden = Boolean(value);
    }
    get textContent() {
      return this.value;
    }
    set textContent(value) {
      this.value = String(value);
      this.writes.push(this.value);
    }
    get innerHTML() {
      effects.html++;
      return "";
    }
    set innerHTML(_value) {
      effects.html++;
    }
    insertAdjacentHTML() {
      effects.html++;
    }
    setAttribute(name, value) {
      if (name === "hidden") this.hidden = true;
      this.attributes.set(name, String(value));
    }
    getAttribute(name) {
      if (name === "hidden") return this.hidden ? "" : null;
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name) {
      if (name === "hidden") this.hidden = false;
      this.attributes.delete(name);
    }
    click() {
      if (!this.disabled) this.dispatchEvent(new Event("click", { cancelable: true }));
    }
  }
  const nodes = Object.fromEntries(
    Object.entries(selectors).map(([name, selector]) => [
      name,
      new Element(selector.slice(1), name === "refresh" ? "BUTTON" : "SPAN"),
    ]),
  );
  nodes.refresh.textContent = "Refresh";
  const document = new EventTarget();
  document.readyState = "complete";
  document.hidden = hidden;
  document.visibilityState = hidden ? "hidden" : "visible";
  document.getElementById = (id) => Object.values(nodes).find((node) => node.id === id) ?? null;
  document.querySelector = (selector) => document.getElementById(selector.replace(/^#/, ""));
  document.querySelectorAll = (selector) => {
    const node = document.querySelector(selector);
    return node ? [node] : [];
  };
  Object.defineProperty(document, "cookie", {
    get() {
      effects.credentials++;
      return "";
    },
    set() {
      effects.credentials++;
    },
  });
  const storage = {
    getItem() {
      effects.storage++;
      return null;
    },
    setItem() {
      effects.storage++;
    },
    removeItem() {
      effects.storage++;
    },
    clear() {
      effects.storage++;
    },
  };
  const events = new EventTarget();
  const location = new URL(
    "https://console.example.test/?revision=override&storageMode=configured#ignored",
  );
  document.location = location;
  const schedule = (callback, delay = 0, repeat = false, args = []) => {
    const id = ++sequence;
    timers.set(id, {
      callback,
      at: now + Math.max(0, Number(delay)),
      repeat,
      delay: Number(delay),
      args,
    });
    return id;
  };
  const context = createContext({
    document,
    location,
    URL,
    Request,
    Response,
    Headers,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    AbortController,
    AbortSignal,
    DOMException,
    Event,
    EventTarget,
    queueMicrotask,
    localStorage: storage,
    sessionStorage: storage,
    console: {
      log() {
        effects.console++;
      },
      warn() {
        effects.console++;
      },
      error() {
        effects.console++;
      },
    },
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [now]));
      }
      static now() {
        return now;
      }
    },
    performance: { now: () => now },
    setTimeout: (callback, delay, ...args) => schedule(callback, delay, false, args),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (callback, delay, ...args) => schedule(callback, delay, true, args),
    clearInterval: (id) => timers.delete(id),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
    fetch(input, options = {}) {
      const head = deferred();
      const call = {
        input,
        options,
        signal: options.signal ?? input?.signal,
        cancelled: 0,
        reads: 0,
        fail: () => head.reject(new Error("Synthetic unavailable transport")),
        respond({ status = 200, text, chunks, end = true, headers = {}, redirected = false } = {}) {
          const stream = new ReadableStream({
            start(controller) {
              call.controller = controller;
            },
            pull() {
              call.reads++;
            },
            cancel() {
              call.cancelled++;
            },
          });
          const response = new Response(stream, {
            status,
            headers: { "content-type": "application/json", ...headers },
          });
          if (redirected) Object.defineProperty(response, "redirected", { value: true });
          head.resolve(response);
          for (const chunk of chunks ?? (text === undefined ? [] : [text])) call.chunk(chunk);
          if (end) call.end();
        },
        // Intentionally do not reject headers on abort: tests can deliver a late
        // response from a superseded generation, just like a queued completion.
        chunk(value) {
          try {
            call.controller.enqueue(
              typeof value === "string" ? new TextEncoder().encode(value) : value,
            );
          } catch {
            /* Cancelled streams reject late chunks. */
          }
        },
        end() {
          try {
            call.controller.close();
          } catch {
            /* Already cancelled. */
          }
        },
        bodyError() {
          call.controller.error(new Error("Synthetic unavailable body"));
        },
      };
      calls.push(call);
      return head.promise;
    },
  });
  context.window = context;
  context.self = context;
  new Script(gatewayScript, { filename: "shared-administrative-ui.js" }).runInContext(context, {
    timeout: 1000,
  });
  return {
    nodes,
    calls,
    effects,
    event(type, properties = {}) {
      const event = new Event(type);
      for (const [key, value] of Object.entries(properties))
        Object.defineProperty(event, key, { value });
      events.dispatchEvent(event);
    },
    ready() {
      document.dispatchEvent(new Event("DOMContentLoaded"));
    },
    visibility(isHidden) {
      document.hidden = isHidden;
      document.visibilityState = isHidden ? "hidden" : "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    },
    async tick(milliseconds) {
      const target = now + milliseconds;
      for (let steps = 0; steps < 1000; steps++) {
        await flush();
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) {
          now = target;
          await flush();
          return;
        }
        const [id, timer] = due;
        now = timer.at;
        timers.delete(id);
        if (timer.repeat) timers.set(id, { ...timer, at: now + Math.max(1, timer.delay) });
        timer.callback(...timer.args);
      }
      throw new Error("UI timer did not settle");
    },
    dispose() {
      events.dispatchEvent(new Event("pagehide"));
      timers.clear();
    },
  };
}
