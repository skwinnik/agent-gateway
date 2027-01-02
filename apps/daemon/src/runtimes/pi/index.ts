/**
 * Adapted from wenzewoo/pi-acp v0.3.6 (server.ts and acp/agent.ts).
 * Apache-2.0. See LICENSE and NOTICE. Modified for ACP SDK 2, one conversation
 * per child, private bootstrap and text-only updates.
 */
import { Readable, Writable } from "node:stream";
import {
  AgentApp,
  ndJsonStream,
  RequestError,
  type AgentContext,
  type NewSessionRequest,
} from "@agentclientprotocol/sdk";
import { version } from "../../../package.json";
import { openSession, type PiSession } from "./session";

process.umask(0o077);
const app = new AgentApp();
let session: PiSession | undefined;
let initialized = false;
let opening = false;
app.onRequest("initialize", () => {
  initialized = true;
  return {
    protocolVersion: 1,
    agentInfo: { name: "agent-gateway-pi", version },
    agentCapabilities: {
      loadSession: true,
      sessionCapabilities: { resume: {}, systemPrompt: { mode: { override: {} } } },
    },
    authMethods: [],
  };
});

async function setup(client: AgentContext, params: NewSessionRequest, id?: string, replay = false) {
  if (
    !initialized ||
    session ||
    opening ||
    params.mcpServers.length ||
    params.additionalDirectories?.length
  )
    throw RequestError.invalidParams();
  opening = true;
  try {
    session = await openSession(params, id, (sessionId, update) =>
      client.notify("session/update", { sessionId, update }),
    );
    if (replay) await session.replay();
    return { sessionId: session.id };
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw RequestError.internalError();
  } finally {
    opening = false;
  }
}
app.onRequest("session/new", ({ client, params }) => setup(client, params));
app.onRequest("session/resume", async ({ client, params }) => {
  await setup(client, { ...params, mcpServers: params.mcpServers ?? [] }, params.sessionId);
  return {};
});
app.onRequest("session/load", async ({ client, params }) => {
  await setup(client, params, params.sessionId, true);
  return {};
});
app.onRequest("session/prompt", async ({ params, requestId }) => {
  if (!session || session.id !== params.sessionId)
    throw RequestError.sessionNotFound(params.sessionId);
  const [block] = params.prompt;
  if (opening || params.prompt.length !== 1 || block?.type !== "text")
    throw RequestError.invalidParams();
  return { stopReason: await session.prompt(block.text, String(requestId)) };
});
app.onNotification("session/cancel", ({ params }) => {
  if (session?.id === params.sessionId) session.cancel();
});
const connection = app.connect(
  ndJsonStream(
    Writable.toWeb(process.stdout),
    Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
  ),
);
void connection.closed.then(() => session?.cancel());
