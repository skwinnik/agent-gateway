import { createHash } from "node:crypto";
import { RuntimeError } from "@agent-gateway/protocol";

export async function download(
  url: string,
  signal: AbortSignal,
  limit = 256 * 1024 * 1024,
  sha256?: string,
) {
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      const target = new URL(url);
      if (target.protocol !== "https:" || target.username || target.password) throw Error();
      const res = await fetch(target, { redirect: "manual", signal });
      if (!res.body || res.status !== 200 || Number(res.headers.get("content-length")) > limit) {
        await res.body?.cancel();
        const location = res.headers.get("location");
        if (!location || ![301, 302, 303, 307, 308].includes(res.status)) throw Error();
        url = new URL(location, target).href;
        continue;
      }
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of res.body) {
        signal.throwIfAborted();
        if ((bytes += chunk.length) > limit) throw Error();
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks, bytes);
      if (!data.length) throw Error();
      if (
        sha256 !== undefined &&
        createHash("sha256").update(data).digest("hex") !== sha256.toLowerCase()
      )
        throw new RuntimeError("invalid_asset");
      return data;
    }
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
  }
  throw new RuntimeError("download_failed");
}
