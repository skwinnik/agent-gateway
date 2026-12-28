// Literal source stays identical when embedded by either source or bundled consumers.
export const gatewayScript = String.raw`(() => {
  const revision = document.getElementById("admin-revision");
  const mode = document.getElementById("admin-storage-mode");
  const message = document.getElementById("admin-message");
  const region = document.getElementById("admin-status");
  const refresh = document.getElementById("admin-refresh");
  let generation = 0;
  let active = null;
  let entered = false;

  function clear() {
    revision.textContent = "";
    mode.textContent = "";
    message.textContent = "";
    region.setAttribute("aria-busy", "false");
  }
  function cancel(work) {
    clearTimeout(work.timer);
    work.controller.abort();
    if (work.reader) {
      void work.reader.cancel().catch(() => {});
      work.reader = null;
    }
  }
  function reset() {
    generation++;
    if (active) cancel(active);
    active = null;
    clear();
  }
  function current(work) {
    return active === work && generation === work.generation && !work.controller.signal.aborted;
  }
  function fail(work) {
    if (!current(work)) return;
    cancel(work);
    active = null;
    clear();
    message.textContent = "Status unavailable. Refresh to try again.";
  }
  async function load() {
    reset();
    if (document.hidden || !entered) return;
    const work = {
      generation,
      controller: new AbortController(),
      reader: null,
      deadline: performance.now() + 5000,
      timer: null,
    };
    active = work;
    region.setAttribute("aria-busy", "true");
    message.textContent = "Checking status…";
    work.timer = setTimeout(() => fail(work), 5000);
    try {
      const response = await fetch("/api/admin/status", {
        method: "GET",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: work.controller.signal,
      });
      if (!current(work)) {
        if (response.body) void response.body.cancel().catch(() => {});
        return;
      }
      if (!response.body) throw new Error();
      // Work around measured Chromium spurious abort after EOF; cancel the unused branch
      // immediately to avoid queueing, without awaiting cancellation (which can wait for EOF).
      void response.clone().body.cancel().catch(() => {});
      work.reader = response.body.getReader();
      if (response.status !== 200 || response.redirected ||
          response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new Error();
      }
      const bytes = new Uint8Array(1024);
      let size = 0;
      while (true) {
        const part = await work.reader.read();
        if (!current(work)) return;
        if (performance.now() >= work.deadline) throw new Error();
        if (part.done) break;
        if (size + part.value.byteLength > bytes.length) throw new Error();
        bytes.set(part.value, size);
        size += part.value.byteLength;
      }
      const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
      if (value === null || typeof value !== "object" || Array.isArray(value) ||
          Object.keys(value).sort().join(",") !== "revision,storageMode" ||
          typeof value.revision !== "string" || !/^[a-f0-9]{40}$/.test(value.revision) ||
          (value.storageMode !== "diskless" && value.storageMode !== "configured") ||
          performance.now() >= work.deadline) {
        throw new Error();
      }
      revision.textContent = value.revision;
      mode.textContent = value.storageMode;
      message.textContent = "Status updated.";
      region.setAttribute("aria-busy", "false");
      clearTimeout(work.timer);
      work.reader.releaseLock();
      work.reader = null;
      active = null;
    } catch {
      fail(work);
    }
  }
  function hide() {
    entered = false;
    reset();
  }
  function enter() {
    if (document.hidden || entered) return;
    entered = true;
    void load();
  }
  refresh.addEventListener("click", () => { void load(); });
  refresh.hidden = false;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hide();
    else enter();
  });
  window.addEventListener("pagehide", hide);
  window.addEventListener("pageshow", enter);
  enter();
})();
`;
