import { randomUUID } from "node:crypto";
import { HistoryError } from "../history";
import {
  managedRequest,
  startManaged,
  type ManagedStart,
  type ManagedConfirmation,
} from "../resources";
import type { Bots } from "./bots";
import type { Bot } from "./policy";
import { label, user } from "./normalize";
import { z } from "zod";

const observation = z.object({
  user: user.extend({ is_bot: z.literal(false) }),
  bot: user.extend({ is_bot: z.literal(true), username: z.string().regex(/^[A-Za-z0-9_]{1,64}$/) }),
});
function display(person: z.infer<typeof user>) {
  return label([person.first_name, person.last_name].filter(Boolean).join(" ")) ?? null;
}

export class ManagedRequests {
  constructor(private bots: Bots) {}
  private get db() {
    return this.bots.db;
  }
  expire() {
    const now = this.bots.now();
    this.db.prepare("DELETE FROM telegramManagedRequests WHERE expires<=?").run(now - 86400000);
    this.db
      .prepare(
        "UPDATE telegramManagedRequests SET state='expired',candidate=NULL WHERE expires<=? AND state IN ('waiting','matched')",
      )
      .run(now);
  }
  async start(botId: string, input: ManagedStart) {
    if (!startManaged.safeParse(input).success) throw new HistoryError("invalid_request");
    const { revision, name, username } = input;
    const { identity } = await this.bots.managers.verify(botId, revision);
    const creationUrl = `https://t.me/newbot/${encodeURIComponent(identity.usernames[0])}/${encodeURIComponent(username)}?name=${encodeURIComponent(name)}`;
    return this.bots.history.transaction(() => {
      this.bots.managers.ready(botId, revision);
      this.expire();
      const requestId = randomUUID();
      if (
        !this.db
          .prepare(`INSERT OR IGNORE INTO telegramManagedRequests
        VALUES(?,?,?,?,?,?,'waiting',NULL,NULL)`)
          .run(requestId, botId, revision, name, username, this.bots.now() + 300000).changes
      )
        throw new HistoryError("telegram_managed_request_conflict");
      return { ...this.get(botId, requestId), creationUrl };
    });
  }
  get(botId: string, requestId: string) {
    this.bots.get(botId);
    this.expire();
    const row = this.db
      .prepare("SELECT * FROM telegramManagedRequests WHERE botId=? AND requestId=?")
      .get(botId, requestId);
    if (!row) throw new HistoryError("telegram_managed_request_not_found");
    const { expires, candidate, ...fields } = row;
    return managedRequest.parse({
      ...fields,
      expiresAt: new Date(Number(expires)).toISOString(),
      candidate: candidate ? JSON.parse(String(candidate)) : null,
    });
  }
  // Called inside the receipt transaction. Telegram supplies no request ID.
  observe({ botId, revision }: Bot, raw: unknown) {
    const event = observation.safeParse(raw).data;
    if (!event || event.user.id === event.bot.id || !this.bots.managers.listening(botId)) return;
    const telegramBotId = String(event.bot.id),
      creatorUserId = String(event.user.id);
    const known = this.db
      .prepare("SELECT botId FROM telegramBots WHERE account=?")
      .get(telegramBotId);
    if (known) {
      this.bots.reportUser(String(known.botId), botId, creatorUserId);
      return;
    }
    this.expire();
    const { username } = event.bot;
    const matches = this.db
      .prepare(`SELECT requestId FROM telegramManagedRequests WHERE botId=? AND revision=?
      AND state IN ('waiting','matched') AND (username=? OR json_extract(candidate,'$.telegramBotId')=?)`)
      .all(botId, revision, username, telegramBotId);
    for (const row of matches) {
      const requestId = String(row.requestId);
      const { state, candidate } = this.get(botId, requestId);
      if (state !== "waiting" && state !== "matched") continue;
      if (candidate) {
        if (
          candidate.telegramBotId !== telegramBotId ||
          candidate.creatorUserId !== creatorUserId ||
          candidate.username.toLowerCase() !== username.toLowerCase()
        )
          this.db
            .prepare(
              "UPDATE telegramManagedRequests SET state='invalidated',candidate=NULL WHERE requestId=?",
            )
            .run(requestId);
        continue;
      }
      this.db
        .prepare(
          "UPDATE telegramManagedRequests SET state='matched',candidate=? WHERE requestId=? AND state='waiting' AND expires>?",
        )
        .run(
          JSON.stringify({
            telegramBotId,
            creatorUserId,
            username,
            name: display(event.bot),
            creatorName: display(event.user),
          }),
          requestId,
          this.bots.now(),
        );
    }
  }
  async confirm(botId: string, requestId: string, review: ManagedConfirmation) {
    const { revision, telegramBotId, creatorUserId } = review;
    const check = () => {
      this.bots.get(botId, revision);
      const request = this.get(botId, requestId);
      if (
        request.revision !== revision ||
        request.state !== "matched" ||
        request.candidate?.telegramBotId !== telegramBotId ||
        request.candidate.creatorUserId !== creatorUserId
      )
        throw new HistoryError("telegram_managed_request_invalid");
      this.bots.managers.ready(botId, revision);
      return request.candidate;
    };
    const candidate = check();
    const manager = await this.bots.managers.verify(botId, revision);
    check();
    const token = await this.bots.api.managedToken(manager.token, telegramBotId);
    const identity = await this.bots.api.verify(token);
    return this.bots.history.transaction(() => {
      check();
      if (
        identity.id !== telegramBotId ||
        !identity.usernames.some((name) => name.toLowerCase() === candidate.username.toLowerCase())
      )
        throw new HistoryError("telegram_identity_mismatch");
      const child = this.bots.insert(token, identity);
      this.db
        .prepare("INSERT INTO telegramManagedBots VALUES(?,?,?,0)")
        .run(child.botId, botId, creatorUserId);
      this.db
        .prepare(
          "UPDATE telegramManagedRequests SET state='confirmed',candidate=NULL,registeredBotId=? WHERE requestId=?",
        )
        .run(child.botId, requestId);
      return child;
    });
  }
  cancel(botId: string, requestId: string) {
    this.bots.history.transaction(() => {
      const { state } = this.get(botId, requestId);
      if (state !== "waiting" && state !== "matched")
        throw new HistoryError("telegram_managed_request_invalid");
      this.db
        .prepare(
          "UPDATE telegramManagedRequests SET state='cancelled',candidate=NULL WHERE requestId=?",
        )
        .run(requestId);
    });
  }
}
