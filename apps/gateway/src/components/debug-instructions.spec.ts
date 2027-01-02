// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, test, expect } from "vite-plus/test";
import type { DebugRecord } from "@agent-gateway/protocol";
import { DebugInstructions } from "./debug-instructions";
import { appendEvidence, emptyTimeline, type Evidence } from "./debug-timeline";
afterEach(cleanup);
const base = { conversationId: "chat", sequence: 1, turnId: "12345678" };
const sample: Extract<Evidence, { type: "context" }> = {
  ...base,
  type: "context",
  runtime: "pi",
  at: 0,
  agent: { mode: "replace", text: "A\nB" },
  original: { mode: "append", text: "A \nB" },
  sample: "dispatch",
};
const acp: DebugRecord = {
  source: "acp",
  phase: "request",
  operation: "session/new",
  at: 0,
  direction: "out",
  data: { mode: "append", blocks: ["A \nB"] },
};
const request = (text: string): DebugRecord => ({
  ...acp,
  source: "provider",
  operation: "chat/completions",
  call: 2,
  purpose: "assistant",
  data: { body: { model: "model", messages: [{ role: "system", content: text }] } },
});
function view(context: typeof sample, ...records: DebugRecord[]) {
  let timeline = appendEvidence(emptyTimeline, context);
  for (const record of records)
    timeline = appendEvidence(timeline, { ...base, type: "exchange", record });
  return render(createElement(DebugInstructions, { timeline })).container;
}
test("preserves whitespace, marks changed settings and omits the compaction comparison", () => {
  const node = view(
    sample,
    acp,
    { ...request("private summary"), purpose: "compaction" },
    request("default\n\nA \nB"),
  );
  expect(screen.getByText(/A new chat/)).toBeTruthy();
  expect(node.textContent).toContain("default\n\nA \nB");
  expect(node.textContent).not.toContain("private summary");
  expect(node.querySelectorAll("mark")[1].textContent).toBe(" ");
  expect(screen.getByText(/two line breaks/)).toBeTruthy();
});
test("distinguishes absence, observed default and exact override", () => {
  view(
    { ...sample, agent: null, original: null },
    { ...acp, operation: "setup", data: { delivery: "absent" } },
    { ...acp, data: {} },
    request("default"),
  );
  expect(screen.getByText("Pi default system message")).toBeTruthy();
  expect(screen.getByText("No instructions in setup")).toBeTruthy();
  cleanup();
  view(
    { ...sample, original: sample.agent },
    { ...acp, data: { mode: "override", blocks: ["A\nB"] } },
    request("A\nB"),
  );
  expect(screen.getByText("Exact override")).toBeTruthy();
});
test("keeps context apart from user input and flags warm reuse and external limits", () => {
  const node = view(
    { ...sample, runtime: "external" },
    {
      ...acp,
      operation: "session/prompt",
      data: { blocks: ["A \nB", "user message"], delivery: "context" },
    },
  );
  expect(node.textContent).not.toContain("user message");
  expect(screen.getByText(/User context/)).toBeTruthy();
  expect(screen.getByText(/Provider traffic unavailable/)).toBeTruthy();
  cleanup();
  view(sample, { ...acp, operation: "reuse" });
  expect(screen.getByText(/Warm session reused/)).toBeTruthy();
});
test("joining late and omitted text never imply a mismatch", () => {
  const node = view(
    {
      ...sample,
      sample: "attachment",
      omitted: true,
      original: { mode: "replace", text: "[omitted]" },
    },
    request("later"),
  );
  expect(node.textContent).not.toMatch(/differs|Exact override|Instructions changed/);
  expect(screen.getByText("Setup not observed")).toBeTruthy();
  expect(screen.getByText("later")).toBeTruthy();
});
