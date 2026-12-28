type ProtocolResult = Readonly<{
  response?: Readonly<Record<string, unknown>>;
  initialized?: true;
  ping?: true;
  fatal?: true;
}>;
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

export function createRootProtocol(): { receive(text: string): ProtocolResult } {
  let initialized = false;
  return {
    receive(text) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return { fatal: true };
      }
      if (
        !record(value) ||
        value.jsonrpc !== "2.0" ||
        typeof value.method !== "string" ||
        !value.method ||
        "result" in value ||
        "error" in value
      )
        return { fatal: true };
      if (!("id" in value)) {
        if (value.method === "initialize" || value.method === "ping") return { fatal: true };
        return value.params === undefined || record(value.params) ? {} : { fatal: true };
      }
      const id = value.id;
      if (typeof id !== "string" && !(typeof id === "number" && Number.isSafeInteger(id)))
        return { fatal: true };
      const error = (code: number, message: string, data?: unknown): ProtocolResult => ({
        response: {
          jsonrpc: "2.0",
          id,
          error: { code, message, ...(data === undefined ? {} : { data }) },
        },
      });
      const success = (result: unknown): ProtocolResult => ({
        response: { jsonrpc: "2.0", id, result },
      });
      const params = value.params;
      if (value.method !== "initialize" && value.method !== "ping")
        return error(-32601, "Method not found");
      if (!record(params) || params.channel !== "ahp-root://")
        return error(-32602, "Invalid params");
      if (value.method === "ping") return { ...success(null), ping: true };
      if (initialized) return { ...error(-32600, "Already initialized"), fatal: true };
      if (
        !strings(params.protocolVersions) ||
        params.protocolVersions.length === 0 ||
        !params.protocolVersions.every((version) =>
          /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version),
        ) ||
        typeof params.clientId !== "string" ||
        params.clientId.length === 0 ||
        (params.initialSubscriptions !== undefined && !strings(params.initialSubscriptions))
      )
        return error(-32602, "Invalid params");
      if (!params.protocolVersions.includes("0.3.0"))
        return {
          ...error(-32005, "Unsupported protocol version", { supportedVersions: ["0.3.0"] }),
          fatal: true,
        };
      initialized = true;
      return {
        ...success({
          protocolVersion: "0.3.0",
          serverSeq: 0,
          snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
        }),
        initialized: true,
      };
    },
  };
}
