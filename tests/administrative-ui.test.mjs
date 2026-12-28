import { test, expect } from "vite-plus/test";
import { gatewayResources } from "../packages/admin-ui/src/index.mjs";
import { browser, flush, selectors } from "./fixtures/administrative-ui-browser.mjs";

const status = (storageMode = "diskless", revision = "a".repeat(40)) => ({ revision, storageMode });
const encoded = (value = status()) => JSON.stringify(value);
function cleared(ui) {
  expect(ui.nodes.revision.textContent === "", "old revision is cleared").toBe(true);
  expect(ui.nodes.mode.textContent === "", "old storage mode is cleared").toBe(true);
}
function rendered(ui, value = status()) {
  expect(ui.nodes.revision.textContent === value.revision, "exact revision rendered as text").toBe(
    true,
  );
  expect(ui.nodes.mode.textContent === value.storageMode, "exact mode rendered as text").toBe(true);
  expect(ui.nodes.revision.writes.includes(value.revision), "revision uses textContent").toBe(true);
  expect(ui.nodes.mode.writes.includes(value.storageMode), "mode uses textContent").toBe(true);
  expect(ui.effects.html, "no HTML reads or writes").toBe(0);
}
function unavailable(ui) {
  cleared(ui);
  expect(/unavailable/i.test(ui.nodes.message.textContent), "neutral unavailable message").toBe(
    true,
  );
  expect(
    /synthetic|transport|body|exception|denied/i.test(ui.nodes.message.textContent),
    "no error details",
  ).toBe(false);
}
function callAt(ui, index) {
  expect(ui.calls.length, "one fetch per deliberate entry or refresh").toBe(index + 1);
  return ui.calls[index];
}
function requestContract(call) {
  const request = call.input instanceof Request ? call.input : null;
  const url = new URL(request?.url ?? String(call.input), "https://console.example.test");
  expect(
    url.href === "https://console.example.test/api/admin/status",
    "fixed same-origin status URL",
  ).toBe(true);
  expect((call.options.method ?? request?.method ?? "GET") === "GET", "read-only GET").toBe(true);
  expect((call.options.mode ?? request?.mode) === "same-origin", "same-origin requests only").toBe(
    true,
  );
  expect((call.options.cache ?? request?.cache) === "no-store", "bypass cached status").toBe(true);
  expect(
    (call.options.redirect ?? request?.redirect) === "error",
    "redirects fail instead of following",
  ).toBe(true);
  expect(
    [undefined, "same-origin", "omit"].includes(call.options.credentials ?? request?.credentials),
    "ordinary browser credentials only",
  ).toBe(true);
  expect(
    call.options.body === undefined && (!request || request.body === null),
    "no request body",
  ).toBe(true);
  const headers = new Headers(call.options.headers ?? request?.headers);
  expect(
    [...headers.keys()].every((name) => name === "accept"),
    "no manually supplied authentication or identity headers",
  ).toBe(true);
  expect(call.signal instanceof AbortSignal, "request can be aborted").toBe(true);
}
async function usingBrowser(run, options) {
  const ui = browser(options);
  try {
    await flush();
    await run(ui);
    for (const call of ui.calls) requestContract(call);
    expect(ui.effects.storage, "no persistent browser state").toBe(0);
    expect(ui.effects.credentials, "no cookie inspection or mutation").toBe(0);
    expect(ui.effects.console, "no status or error detail logging").toBe(0);
    expect(ui.effects.html, "text rendering only").toBe(0);
  } finally {
    ui.dispose();
    await flush();
  }
}
async function initialSuccess(ui, value = status()) {
  const first = callAt(ui, 0);
  first.respond({ text: encoded(value) });
  await flush();
  rendered(ui, value);
}
async function refresh(ui, index = 1) {
  ui.nodes.refresh.click();
  cleared(ui);
  await flush();
  return callAt(ui, index);
}
async function noRetry(ui) {
  const count = ui.calls.length;
  await ui.tick(60000);
  expect(ui.calls.length, "no automatic retries or polling").toBe(count);
}

// Keep the VM's minimal DOM honest against the actual shared gateway page.
test("protected markup provides a live status region and accessible native Refresh", () => {
  const html = gatewayResources["/"].body;
  const opening = (selector) =>
    html.match(
      new RegExp(`<([a-z][a-z0-9-]*)\\b[^>]*\\bid=["']${selector.slice(1)}["'][^>]*>`, "i"),
    );
  for (const selector of Object.values(selectors)) {
    expect(opening(selector) !== null, "shared HTML contains the status selector").toBe(true);
    expect(
      (html.match(new RegExp(`\\bid=["']${selector.slice(1)}["']`, "g")) ?? []).length,
      "selector is unique",
    ).toBe(1);
  }
  const button = opening(selectors.refresh);
  expect(button[1].toLowerCase()).toBe("button");
  expect(/\btype=["']button["']/.test(button[0]), "Refresh does not submit a form").toBe(true);
  expect(
    !/\bdisabled\b|tabindex=["']-1["']|aria-hidden=["']true["']/.test(button[0]),
    "Refresh retains its enabled native focus structure",
  ).toBe(true);
  expect(/\shidden(?:\s|=|>)/.test(button[0]), "Refresh is natively hidden before execution").toBe(
    true,
  );
  const text = (selector) => {
    const tag = opening(selector);
    return html.slice(tag.index + tag[0].length).split(`</${tag[1]}>`)[0];
  };
  expect(text(selectors.message)).toBe(
    "Status unavailable. Reload the page after access is restored.",
  );
  expect(text(selectors.revision)).toBe("");
  expect(text(selectors.mode)).toBe("");
  expect(/aria-busy=["']true["']/.test(html), "Initial HTML is not busy").toBe(false);
  const content = html
    .slice(button.index + button[0].length)
    .split("</button>")[0]
    .replace(/<[^>]*>/g, "")
    .trim();
  const label = button[0].match(/aria-label=["']([^"']+)["']/)?.[1] ?? content;
  expect(label === "Refresh", "native accessible Refresh name").toBe(true);
  const region = opening(selectors.status)[0];
  expect(
    /role=["']status["']/.test(region) || /aria-live=["']polite["']/.test(region),
    "status changes are announced",
  ).toBe(true);
});

test("Refresh becomes available only after its click listener is attached", async () => {
  await usingBrowser(async (ui) => {
    expect(ui.effects.refreshBeforeListener, "never reveal an inert Refresh").toBe(0);
    expect(ui.nodes.refresh.hidden, "script reveals native Refresh").toBe(false);
    expect(ui.nodes.refresh.disabled, "Refresh is enabled").toBe(false);
    expect(ui.nodes.refresh.getAttribute("tabindex")).not.toBe("-1");
    expect(ui.nodes.refresh.getAttribute("aria-hidden")).not.toBe("true");
    await initialSuccess(ui);
    await refresh(ui);
  });
});

test("visible entry fetches exactly once including initial pageshow and DOM readiness", async () => {
  await usingBrowser(async (ui) => {
    callAt(ui, 0);
    cleared(ui);
    ui.ready();
    ui.event("pageshow", { persisted: false });
    ui.visibility(false);
    await flush();
    callAt(ui, 0);
    await initialSuccess(ui);
    ui.event("pageshow", { persisted: false });
    ui.visibility(false);
    await noRetry(ui);
    callAt(ui, 0);
    rendered(ui);
  });
});

test.each(["diskless", "configured"])(
  "renders exact typed %s fields and explicit Refresh replaces both",
  async (mode) => {
    await usingBrowser(async (ui) => {
      const first = status(mode);
      await initialSuccess(ui, first);
      const pending = await refresh(ui);
      const second = status(mode === "diskless" ? "configured" : "diskless", "b".repeat(40));
      pending.respond({ text: encoded(second) });
      await flush();
      rendered(ui, second);
      await noRetry(ui);
      expect(pending.signal.aborted, "completed requests have no lingering deadline").toBe(false);
    });
  },
);

const invalid = [
  ["null", "null"],
  ["array", "[]"],
  ["string", '"status"'],
  ["number", "1"],
  ["malformed JSON", "{"],
  ["empty body", ""],
  ["missing revision", encoded({ storageMode: "diskless" })],
  ["missing mode", encoded({ revision: "a".repeat(40) })],
  ["extra field", encoded({ ...status(), extra: true })],
  [
    "prototype field",
    '{"revision":"' + "a".repeat(40) + '","storageMode":"diskless","__proto__":{}}',
  ],
  ...[null, 1, [], {}, "", "DISKLESS", "unknown"].map((mode, index) => [
    `invalid mode ${index}`,
    encoded(status(mode)),
  ]),
  ...[
    null,
    1,
    [],
    {},
    "",
    "a".repeat(39),
    "a".repeat(41),
    "A".repeat(40),
    "g".repeat(40),
    "<img src=x onerror=alert(1)>",
  ].map((revision, index) => [`invalid revision ${index}`, encoded(status("diskless", revision))]),
];
test.each(invalid)(
  "invalid response clears both fields without retry: %s",
  async (_label, text) => {
    await usingBrowser(async (ui) => {
      await initialSuccess(ui);
      const pending = await refresh(ui);
      pending.respond({ text });
      await flush();
      unavailable(ui);
      await noRetry(ui);
      unavailable(ui);
      const recovered = await refresh(ui, 2);
      recovered.respond({ text: encoded(status("configured", "c".repeat(40))) });
      await flush();
      rendered(ui, status("configured", "c".repeat(40)));
    });
  },
);

test.each([
  "denial",
  "not found",
  "server failure",
  "redirect",
  "followed redirect",
  "partial content",
  "wrong MIME",
  "network",
  "body",
])("failure clears both fields, cancels work and never retries: %s", async (kind) => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const pending = await refresh(ui);
    if (kind === "network") pending.fail();
    else if (kind === "body") {
      pending.respond({ end: false, text: "{" });
      await flush();
      pending.bodyError();
    } else {
      pending.respond({
        status: {
          denial: 403,
          "not found": 404,
          "server failure": 503,
          redirect: 302,
          "followed redirect": 200,
          "partial content": 206,
          "wrong MIME": 200,
        }[kind],
        redirected: kind === "followed redirect",
        headers:
          kind === "redirect"
            ? { location: "https://other.example.test/" }
            : kind === "wrong MIME"
              ? { "content-type": "text/plain" }
              : {},
        text: encoded(),
        end: false,
      });
    }
    await flush();
    unavailable(ui);
    if (!["network", "body"].includes(kind)) {
      expect(pending.cancelled, "unusable response body is cancelled").toBe(1);
      expect(pending.signal.aborted, "failed request is aborted").toBe(true);
    }
    await noRetry(ui);
    unavailable(ui);
  });
});

test("exactly 1024 streamed bytes are accepted only after the body completes", async () => {
  await usingBrowser(async (ui) => {
    const pending = callAt(ui, 0);
    const body = encoded();
    pending.respond({ chunks: [body, " ".repeat(1024 - Buffer.byteLength(body))], end: false });
    await flush();
    cleared(ui);
    pending.end();
    await flush();
    rendered(ui);
    expect(pending.cancelled).toBe(0);
  });
});

test("the 1025th streamed byte aborts and cancels despite a small advertised length", async () => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const pending = await refresh(ui);
    const body = encoded();
    pending.respond({
      headers: { "content-length": "1" },
      chunks: [body, " ".repeat(1024 - Buffer.byteLength(body))],
      end: false,
    });
    await flush();
    cleared(ui);
    expect(pending.signal.aborted).toBe(false);
    pending.chunk(" ");
    await flush();
    unavailable(ui);
    expect(pending.signal.aborted, "byte cap aborts transport immediately").toBe(true);
    expect(pending.cancelled, "byte cap cancels streaming reader").toBe(1);
    await noRetry(ui);
  });
});

test("five-second deadline includes waiting for headers and ignores their late completion", async () => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const pending = await refresh(ui);
    await ui.tick(4999);
    cleared(ui);
    expect(pending.signal.aborted).toBe(false);
    await ui.tick(1);
    unavailable(ui);
    expect(pending.signal.aborted).toBe(true);
    pending.respond({ text: encoded(), end: false });
    await flush();
    unavailable(ui);
    expect(pending.cancelled, "late response body is released").toBe(1);
    await noRetry(ui);
  });
});

test("five-second deadline spans delayed headers and a stalled streaming body", async () => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const pending = await refresh(ui);
    await ui.tick(2000);
    pending.respond({ text: "{", end: false });
    await flush();
    await ui.tick(2999);
    cleared(ui);
    expect(pending.signal.aborted).toBe(false);
    await ui.tick(1);
    unavailable(ui);
    expect(pending.signal.aborted).toBe(true);
    expect(pending.cancelled, "stalled reader is cancelled at the overall deadline").toBe(1);
    pending.chunk(encoded().slice(1));
    pending.end();
    await flush();
    unavailable(ui);
    await noRetry(ui);
  });
});

test.each(["late success", "late rejection", "late body"])(
  "superseded generation cannot overwrite a newer success: %s",
  async (kind) => {
    await usingBrowser(async (ui) => {
      await initialSuccess(ui);
      const previous = await refresh(ui);
      if (kind === "late body") {
        previous.respond({ text: "{", end: false });
        await flush();
      }
      const current = await refresh(ui, 2);
      expect(previous.signal.aborted, "replacement aborts the older request").toBe(true);
      if (kind === "late body") expect(previous.cancelled).toBe(1);
      const fresh = status("configured", "b".repeat(40));
      current.respond({ text: encoded(fresh) });
      await flush();
      rendered(ui, fresh);
      if (kind === "late rejection") previous.fail();
      else if (kind === "late body") {
        previous.chunk(encoded().slice(1));
        previous.end();
      } else previous.respond({ text: encoded(), end: false });
      await flush();
      rendered(ui, fresh);
      if (kind === "late success") expect(previous.cancelled).toBe(1);
      await noRetry(ui);
      rendered(ui, fresh);
    });
  },
);

test("late success cannot restore fields after a newer denial", async () => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const previous = await refresh(ui);
    const current = await refresh(ui, 2);
    current.respond({ status: 403, text: "", end: false });
    await flush();
    unavailable(ui);
    previous.respond({ text: encoded(), end: false });
    await flush();
    unavailable(ui);
    expect(previous.signal.aborted).toBe(true);
    expect(previous.cancelled).toBe(1);
    await noRetry(ui);
  });
});

test.each(["pagehide", "visibility"])(
  "%s clears rendered fields and restores fresh once",
  async (kind) => {
    await usingBrowser(async (ui) => {
      await initialSuccess(ui);
      if (kind === "pagehide") ui.event("pagehide", { persisted: true });
      else ui.visibility(true);
      cleared(ui);
      await noRetry(ui);
      if (kind === "pagehide") ui.event("pageshow", { persisted: true });
      else ui.visibility(false);
      ui.visibility(false);
      await flush();
      const restored = callAt(ui, 1);
      cleared(ui);
      restored.respond({ text: encoded(status("configured", "c".repeat(40))) });
      await flush();
      rendered(ui, status("configured", "c".repeat(40)));
      await noRetry(ui);
    });
  },
);

test.each(["headers", "body"])(
  "hide/history return aborts pending %s and deduplicates restore events",
  async (phase) => {
    await usingBrowser(async (ui) => {
      await initialSuccess(ui);
      const pending = await refresh(ui);
      if (phase === "body") {
        pending.respond({ text: "{", end: false });
        await flush();
      }
      ui.visibility(true);
      ui.event("pagehide", { persisted: true });
      cleared(ui);
      await flush();
      expect(pending.signal.aborted).toBe(true);
      if (phase === "body") expect(pending.cancelled).toBe(1);
      await noRetry(ui);
      // pageshow while still hidden must defer to the subsequent visible event.
      ui.event("pageshow", { persisted: true });
      await flush();
      callAt(ui, 1);
      ui.visibility(false);
      ui.event("pageshow", { persisted: true });
      await flush();
      const fresh = callAt(ui, 2);
      fresh.respond({ text: encoded(status("configured", "c".repeat(40))) });
      await flush();
      rendered(ui, status("configured", "c".repeat(40)));
      if (phase === "headers") pending.respond({ text: encoded(), end: false });
      else {
        pending.chunk(encoded().slice(1));
        pending.end();
      }
      await flush();
      expect(pending.cancelled).toBe(1);
      rendered(ui, status("configured", "c".repeat(40)));
      await noRetry(ui);
    });
  },
);

test("initially hidden page waits for a visible entry and fetches once", async () => {
  await usingBrowser(
    async (ui) => {
      ui.event("pageshow", { persisted: false });
      ui.ready();
      await flush();
      expect(ui.calls.length).toBe(0);
      cleared(ui);
      ui.visibility(false);
      ui.event("pageshow", { persisted: false });
      await flush();
      await initialSuccess(ui);
      await noRetry(ui);
      callAt(ui, 0);
    },
    { hidden: true },
  );
});

test.each(
  ["pagehide", "visibility"].flatMap((event) =>
    ["headers", "body"].map((phase) => ({ event, phase })),
  ),
)(
  "$event alone aborts pending $phase and ignores completion while hidden",
  async ({ event, phase }) => {
    await usingBrowser(async (ui) => {
      await initialSuccess(ui);
      const pending = await refresh(ui);
      if (phase === "body") {
        pending.respond({ text: "{", end: false });
        await flush();
      }
      if (event === "pagehide") ui.event("pagehide", { persisted: true });
      else ui.visibility(true);
      cleared(ui);
      await flush();
      expect(pending.signal.aborted).toBe(true);
      if (phase === "headers") pending.respond({ text: encoded(), end: false });
      else {
        pending.chunk(encoded().slice(1));
        pending.end();
      }
      await flush();
      cleared(ui);
      expect(pending.cancelled).toBe(1);
      await noRetry(ui);
      cleared(ui);
      if (event === "pagehide") ui.event("pageshow", { persisted: true });
      else ui.visibility(false);
      await flush();
      const restored = callAt(ui, 2);
      restored.respond({ text: encoded(status("configured", "d".repeat(40))) });
      await flush();
      rendered(ui, status("configured", "d".repeat(40)));
    });
  },
);

test("obsolete completion leaves the active request clear and preserves its own deadline", async () => {
  await usingBrowser(async (ui) => {
    await initialSuccess(ui);
    const previous = await refresh(ui);
    await ui.tick(1000);
    const current = await refresh(ui, 2);
    previous.respond({ text: encoded(), end: false });
    await flush();
    cleared(ui);
    expect(previous.signal.aborted).toBe(true);
    expect(previous.cancelled).toBe(1);
    await ui.tick(4999);
    expect(current.signal.aborted, "obsolete timeout cannot abort the active request early").toBe(
      false,
    );
    cleared(ui);
    await ui.tick(1);
    expect(current.signal.aborted, "obsolete cleanup cannot remove the active deadline").toBe(true);
    unavailable(ui);
    await noRetry(ui);
  });
});
