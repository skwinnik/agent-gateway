// Run with Node 24 on the gateway's loopback interface. The model listener
// binds to the private test network only for the lifetime of this probe.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

const [api, daemonId, host, previous] = process.argv.slice(2);
async function request(path: string, body?: object | null) {
  const response = await fetch(
    api + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : body === null
        ? { method: "POST" }
        : {},
  );
  assert(response.ok, "Management " + path + " failed with " + response.status);
  return response.json();
}
let selected = "Work",
  count = 0;
const model = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const { messages, model, stream, tools } = JSON.parse(raw);
  count++;
  assert(
    req.url === "/v1/chat/completions" && stream === true && model === "smoke-model" && !tools,
  );
  assert(req.headers.authorization === "Bearer smoke-private-" + selected);
  assert(req.headers["x-proxy"] === "smoke-private-proxy");
  assert.equal(messages[0].content, "Policy " + selected);
  assert.deepEqual(
    messages.slice(1).map((m: { content: string }) => m.content),
    previous ? ["first", "streamed response", "again"] : ["first"],
  );
  res.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (content: string, reason: string | null) =>
    "data: " +
    JSON.stringify({
      id: "test",
      object: "chat.completion.chunk",
      model,
      choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: reason }],
    }) +
    "\n\n";
  res.write(chunk("streamed ", null));
  await sleep(100);
  res.end(chunk("response", "stop") + "data: [DONE]\n\n");
});
model.listen(host === "gateway" ? 8088 : 0, host === "gateway" ? "0.0.0.0" : host);
await once(model, "listening");
const address = model.address();
assert(address && typeof address !== "string");
async function turn(id: string, denied = false) {
  const path = "/conversations/" + id;
  const { turnId } = await request(path + "/turns", {
    requestId: randomUUID(),
    text: previous ? "again" : "first",
  });
  for (let i = 0; i < 200; i++) {
    const { turns } = await request(path + "/turns");
    const current = turns.find((t: { turnId: string }) => t.turnId === turnId);
    if (current.state === "awaiting_context") throw Error("Session recovery failed");
    if (current.finishedAt) {
      if (denied) {
        assert.equal(current.state, "failed");
        assert.equal(current.failure, "workspace_unavailable");
        return;
      }
      assert(
        current.state === "stopped" && current.stopReason === "end_turn" && !current.freshContext,
        "Pi turn failed: " + (current.failure ?? current.state),
      );
      const { messages } = await request(path);
      assert.equal(messages.at(-1)?.text, "streamed response");
      assert.equal(messages.length, previous ? 4 : 2);
      return;
    }
    await sleep(150);
  }
  throw Error("Pi turn timed out");
}
try {
  const path = "/daemons/" + daemonId + "/runtimes";
  const { runtimes } = await request(path);
  assert(
    runtimes.some(
      (r: { runtimeId: string; builtin?: boolean }) => r.runtimeId === "builtin:pi" && r.builtin,
    ),
  );
  assert(!JSON.stringify(runtimes).includes("workspaceRoot"));
  const start = performance.now();
  const { check } = await request(path + "/builtin%3Api/check", null);
  assert.deepEqual(check.instructionModes, ["append", "replace"]);
  console.error("Cold Pi check: " + Math.round(performance.now() - start) + " ms");
  if (previous) await turn(previous);
  else {
    const { providerId } = await request("/providers", {
      name: "Studio",
      baseUrl: "http://" + host + ":" + address.port + "/v1",
      auth: { mode: "bearer" },
      headers: [{ name: "X-Proxy", value: "smoke-private-proxy" }],
    });
    for (const name of ["Work", "Personal"]) {
      selected = name;
      const { keyId } = await request("/providers/" + providerId + "/keys", {
        name,
        secret: "smoke-private-" + name,
      });
      const { agentId, workspace } = await request("/agents", {
        daemonId,
        name,
        runtimeId: "builtin:pi",
        ...(name === "Personal" && { workspace: "/tmp" }),
        modelSelection: { providerId, keyId, model: "smoke-model" },
        instructions: { text: "Policy " + name, mode: "replace" },
      });
      assert.equal(workspace, name === "Personal" ? "/tmp" : "scratch");
      const { conversationId, snapshot } = await request("/conversations", { agentId });
      assert.equal(snapshot.workspace, workspace);
      await turn(conversationId);
      if (name === "Work") console.log(conversationId);
      if (name === "Personal" && host === "gateway") {
        const denied = await request("/agents", {
          daemonId,
          name: "Denied",
          runtimeId: "builtin:pi",
          workspace: "/tmp/denied",
          modelSelection: { providerId, keyId, model: "smoke-model" },
        });
        const chat = await request("/conversations", { agentId: denied.agentId });
        await turn(chat.conversationId, true);
      }
    }
  }
  assert.equal(count, previous ? 1 : 2);
} finally {
  model.closeAllConnections();
  model.close();
}
