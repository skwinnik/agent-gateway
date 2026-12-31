import type { ConnectionOptions } from "node:tls";
import { enrollment } from "@agent-gateway/protocol";
import { connect, exchange, Diagnostic, Rejection } from "./connection";
import { writePrivate, type Host, type Launch } from "./local";
import type { Config } from "./daemon-loop";

export function persist(host: Host, config: Config) {
  writePrivate(host.config, JSON.stringify(config) + "\n");
}

export async function configure(
  host: Host,
  { url, headers, token, saved }: Launch,
  signal: AbortSignal,
  ca?: Buffer | ConnectionOptions,
  expectedDaemonId = saved?.daemonId,
): Promise<Config> {
  if (!token) {
    if (!saved) throw new Diagnostic("Provide --url and --token from the gateway.");
    const config = { ...saved, headers };
    if (headers !== saved.headers) persist(host, config);
    return config;
  }
  const ws = await connect({ url, headers }, signal, ca);
  try {
    const reply = await exchange(ws, {
      jsonrpc: "2.0",
      id: 1,
      method: "daemon.enroll",
      params: { token, expectedDaemonId },
    });
    const credentials = enrollment.parse(reply);
    if (expectedDaemonId && expectedDaemonId !== credentials.daemonId)
      throw new Rejection("identityMismatch");
    const config = { url, headers, ...credentials };
    persist(host, config);
    return config;
  } catch (error) {
    if (error instanceof Rejection && error.category !== "temporary") throw error;
    throw new Diagnostic(
      "Could not confirm enrollment or save the key. Request a fresh command for the same daemon.",
    );
  } finally {
    ws.terminate();
  }
}
