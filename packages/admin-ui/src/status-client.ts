export interface GatewayStatus {
  readonly revision: string;
  readonly storageMode: "diskless" | "configured";
}

export interface StatusWork {
  readonly controller: AbortController;
  readonly deadline: number;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
}

function parseStatus(value: unknown): GatewayStatus {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== "revision,storageMode" ||
    !("revision" in value) ||
    typeof value.revision !== "string" ||
    !/^[a-f0-9]{40}$/.test(value.revision) ||
    !("storageMode" in value) ||
    (value.storageMode !== "diskless" && value.storageMode !== "configured")
  )
    throw new Error("Invalid status");
  return { revision: value.revision, storageMode: value.storageMode };
}

export async function readGatewayStatus(
  work: StatusWork,
  request: typeof fetch = fetch,
): Promise<GatewayStatus> {
  const response = await request("/api/admin/status", {
    method: "GET",
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: work.controller.signal,
  });
  if (work.controller.signal.aborted) {
    if (response.body) void response.body.cancel().catch(() => undefined);
    throw new Error("Cancelled");
  }
  if (!response.body) throw new Error("Missing body");
  // Chromium can spuriously abort a stream after EOF unless its unused tee branch is cancelled.
  const cloneBody = response.clone().body;
  if (cloneBody) void cloneBody.cancel().catch(() => undefined);
  work.reader = response.body.getReader();
  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    throw new Error("Invalid response");
  }
  const bytes = new Uint8Array(1024);
  let length = 0;
  while (true) {
    const part = await work.reader.read();
    if (work.controller.signal.aborted || performance.now() >= work.deadline)
      throw new Error("Expired");
    if (part.done) break;
    if (length + part.value.byteLength > bytes.length) throw new Error("Oversized status");
    bytes.set(part.value, length);
    length += part.value.byteLength;
  }
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  const result: unknown = JSON.parse(decoded);
  const status = parseStatus(result);
  if (performance.now() >= work.deadline) throw new Error("Expired");
  work.reader.releaseLock();
  work.reader = null;
  return status;
}
