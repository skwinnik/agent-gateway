import { request } from "node:https";
import type { ClientRequest } from "node:http";
import { within } from "./tunnel-native-peer.ts";

export type LocalRequest = { port: number; ca: Buffer; headers: [string, string][] };
export type HeldEvent = { request: ClientRequest; closed: Promise<void> };
export function holdEvent(input: LocalRequest): HeldEvent {
  const outgoing = request({
    host: "127.0.0.1",
    servername: "agent.example.test",
    port: input.port,
    ca: input.ca,
    agent: false,
    method: "POST",
    path: "/api/agent/events",
    headers: input.headers.flat(),
  });
  const closed = new Promise<void>((resolve) => outgoing.once("close", resolve));
  outgoing.on("error", () => {});
  outgoing.on("response", (response) => response.resume());
  outgoing.setTimeout(6500, () => outgoing.destroy());
  outgoing.write(Buffer.from([0]));
  return { request: outgoing, closed };
}
export async function releaseEvents(events: HeldEvent[]): Promise<void> {
  for (const event of events) event.request.destroy();
  await within(Promise.all(events.map((event) => event.closed)), 2500, "Held event cleanup");
}
// Drop delivery as soon as response headers prove the real mutation returned.
export async function discardDisableResponse(
  input: LocalRequest,
  agentId: string,
): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1",
      servername: "agent.example.test",
      port: input.port,
      ca: input.ca,
      agent: false,
      method: "POST",
      path: "/api/admin/registry/agents/disable",
      headers: input.headers.flat(),
      timeout: 5000,
    });
    outgoing.on("timeout", () => outgoing.destroy(new Error("Disable delivery deadline")));
    outgoing.on("error", () => reject(new Error("Disable delivery failed")));
    outgoing.on("response", (response) => {
      resolve(response.statusCode ?? 0);
      response.destroy();
      outgoing.destroy();
    });
    outgoing.end(JSON.stringify({ id: agentId, disabled: true }));
  });
}
