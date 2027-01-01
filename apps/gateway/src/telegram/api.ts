import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  fstatSync,
  fsyncSync,
} from "node:fs";
import { z } from "zod";
import { HistoryError } from "../history";
import { identity } from "./policy";

export class Vault {
  constructor(private path: string) {}
  private key(create: boolean) {
    const { O_NOFOLLOW, O_RDONLY, O_CREAT, O_EXCL, O_RDWR, O_NONBLOCK } = constants;
    let fd: number | undefined;
    try {
      try {
        fd = openSync(this.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      } catch (error) {
        if (!create || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        fd = openSync(this.path, O_CREAT | O_EXCL | O_RDWR | O_NOFOLLOW, 0o600);
        const key = randomBytes(32);
        writeFileSync(fd, key);
        fsyncSync(fd);
        return key;
      }
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.size !== 32 ||
        stat.nlink !== 1 ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o777) !== 0o600
      )
        throw new Error();
      return readFileSync(fd);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  seal(token: string, binding: string) {
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", this.key(true), iv);
      cipher.setAAD(Buffer.from(binding));
      return Buffer.concat([
        iv,
        cipher.update(token),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    } catch {
      throw new HistoryError("telegram_key_unavailable");
    }
  }
  open(secret: string, binding: string) {
    try {
      const data = Buffer.from(secret, "base64");
      const cipher = createDecipheriv("aes-256-gcm", this.key(false), data.subarray(0, 12));
      cipher.setAAD(Buffer.from(binding));
      cipher.setAuthTag(data.subarray(-16));
      return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString();
    } catch {
      throw new HistoryError("telegram_key_unavailable");
    }
  }
}

export class TelegramFailure extends Error {
  constructor(
    readonly code: number,
    readonly retryAfter = 0,
  ) {
    super("Telegram request failed.");
  }
}
export function telegramFailure(error: unknown) {
  if (error instanceof TelegramFailure) return error;
  if (error instanceof HistoryError && error.cause instanceof TelegramFailure) return error.cause;
}
function verificationError(code: HistoryError["code"], error: unknown) {
  const failure = new HistoryError(code);
  if (error instanceof TelegramFailure) failure.cause = error;
  return failure;
}
const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.int().optional(),
  parameters: z.object({ retry_after: z.int().nonnegative().optional() }).optional(),
});
export class TelegramApi {
  constructor(private transport: typeof fetch = fetch) {}
  async call(
    token: string,
    method: string,
    body: object = {},
    signal?: AbortSignal,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(method === "getUpdates" ? 35000 : 10000);
    try {
      const response = await this.transport("https://api.telegram.org/bot" + token + "/" + method, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.status === 401) throw new TelegramFailure(401);
      if (!response.body) throw new TelegramFailure(0);
      let size = 0;
      const chunks: Uint8Array[] = [];
      for await (const part of response.body) {
        size += part.byteLength;
        if (size > 2_097_152) throw new TelegramFailure(0);
        chunks.push(part);
      }
      const value = envelope.parse(JSON.parse(Buffer.concat(chunks).toString()));
      if (!value.ok || !response.ok)
        throw new TelegramFailure(
          value.error_code ?? response.status,
          value.parameters?.retry_after,
        );
      return value.result;
    } catch (error) {
      if (error instanceof TelegramFailure) throw error;
      throw new TelegramFailure(0);
    }
  }
  async verify(token: string, signal?: AbortSignal) {
    return (await this.inspect(token, signal)).identity;
  }
  async managedToken(token: string, id: string, signal?: AbortSignal) {
    try {
      const value = await this.call(token, "getManagedBotToken", { user_id: Number(id) }, signal);
      if (typeof value === "string") return value;
    } catch (error) {
      throw verificationError(
        error instanceof TelegramFailure && [400, 403].includes(error.code)
          ? "telegram_manager_unavailable"
          : "telegram_unavailable",
        error,
      );
    }
    throw new HistoryError("telegram_unavailable");
  }
  async inspect(token: string, signal?: AbortSignal) {
    if (!/^[1-9]\d{0,19}:[a-zA-Z0-9_-]{1,200}$/.test(token))
      throw new HistoryError("invalid_bot_token");
    try {
      const me = z
        .object({
          id: z.int().positive(),
          is_bot: z.literal(true),
          can_manage_bots: z.boolean().optional(),
          username: z.string().optional(),
          active_usernames: z.array(z.string()).optional(),
          can_read_all_group_messages: z.boolean().optional(),
          can_join_groups: z.boolean().optional(),
          has_topics_enabled: z.boolean().optional(),
        })
        .parse(await this.call(token, "getMe", {}, signal));
      return {
        canManage: me.can_manage_bots === true,
        identity: identity.parse({
          id: String(me.id),
          usernames: [
            ...new Set([...(me.username ? [me.username] : []), ...(me.active_usernames ?? [])]),
          ],
          privacy:
            me.can_read_all_group_messages === undefined ? null : !me.can_read_all_group_messages,
          canJoin: me.can_join_groups ?? null,
          privateTopics: me.has_topics_enabled ?? null,
        }),
      };
    } catch (error) {
      throw verificationError(
        error instanceof TelegramFailure && [400, 401, 404].includes(error.code)
          ? "invalid_bot_token"
          : "telegram_unavailable",
        error,
      );
    }
  }
  async manager(
    token: string,
    account: string,
    change?: { enabled: boolean; beforeWrite: () => void },
  ) {
    const read = async () => {
      const current = await this.inspect(token);
      if (current.identity.id !== account) throw new HistoryError("telegram_identity_mismatch");
      return current;
    };
    let current = await read();
    if (change && change.enabled !== current.canManage) {
      change.beforeWrite();
      try {
        if ((await this.call(token, "setMySettings", { can_manage_bots: change.enabled })) !== true)
          throw new TelegramFailure(0);
      } catch (error) {
        throw new HistoryError(
          error instanceof TelegramFailure && [400, 403].includes(error.code)
            ? "telegram_manager_unavailable"
            : "telegram_unavailable",
        );
      }
      current = await read();
    }
    if (current.canManage !== (change?.enabled ?? true))
      throw new HistoryError("telegram_manager_unavailable");
    return current.identity;
  }
}
