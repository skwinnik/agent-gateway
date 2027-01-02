import type { Turns } from "../turns";
import type { Outbox } from "./delivery";
import type { Incoming } from "./normalize";

export function split(text: string) {
  const parts: string[] = [];
  while (text.length) {
    const end = text.length > 4096 && /[\uD800-\uDBFF]/.test(text[4095]) ? 4095 : 4096;
    parts.push(text.slice(0, end));
    text = text.slice(end);
  }
  return parts;
}

type Listener = NonNullable<Turns["onProgress"]>;
type Turn = Parameters<Listener>[0];
type Tool = Extract<Parameters<Listener>[1], { kind: "tool" }>["tool"];
type Block = { id: string; kind: string; tail: number; whitespace: string };
type Target = { row: Turn; botId: string; input: Incoming };

// Only protocol enums belong in a public progress line. A title can be a command.
function lineFor({ kind, status, toolCallId, title }: Tool) {
  if (toolCallId.startsWith("gateway-mcp:"))
    return title === "MCP · Outcome unknown"
      ? "MCP outcome unknown"
      : "MCP " + (status ?? "pending").replace("_", " ");
  const label = kind ? kind[0].toUpperCase() + kind.slice(1).replace("_", " ") : "Tool";
  if (!status) return kind ? label + " state unknown" : "Tool status unknown";
  return label + " " + status.replace("_", " ");
}
// Keep the original part boundaries for late updates. The longest line
// ("Switch mode state unknown") takes 26 characters including the newline.
const linesPerPart = Math.floor(4096 / 26);

export class LiveProgress {
  constructor(private outbox: Outbox) {}
  private get db() {
    return this.outbox.db;
  }

  accept(row: Turn, event: Parameters<Listener>[1]) {
    const { turnId, conversationId, requestId } = row;
    const live = this.db
      .prepare("SELECT currentBlock FROM telegramLive WHERE turnId=? AND blocked=0")
      .get(turnId);
    if (!live) return;
    const { routes } = this.outbox;
    const route = routes.route(conversationId);
    const input = routes.input(requestId);
    if (!route || !input || !routes.allowed(conversationId, requestId)) return;
    const target = { row, botId: route.botId, input };
    if (event.kind === "steered") {
      this.db.prepare("UPDATE telegramLive SET currentBlock=NULL WHERE turnId=?").run(turnId);
      return;
    }
    const current = live.currentBlock ? this.block(String(live.currentBlock)) : undefined;
    if (event.kind === "tool") {
      this.tool(target, current, event.tool);
      return;
    }
    const prior = event.messageId
      ? (this.db
          .prepare("SELECT * FROM telegramBlocks WHERE turnId=? AND messageId=?")
          .get(turnId, event.messageId) as Block | undefined)
      : current?.kind === "anonymous"
        ? current
        : undefined;
    const block =
      prior ?? this.start(row, event.messageId ? "answer" : "anonymous", event.messageId);
    this.append(target, block, event.text);
  }

  private block(id: string) {
    return this.db.prepare("SELECT * FROM telegramBlocks WHERE id=?").get(id) as Block;
  }

  private start(row: Turn, kind: string, messageId?: string, suffix = "") {
    const id = row.turnId + "/" + row.sequence + suffix;
    this.db
      .prepare("INSERT INTO telegramBlocks(id,turnId,kind,messageId) VALUES(?,?,?,?)")
      .run(id, row.turnId, kind, messageId ?? null);
    this.db.prepare("UPDATE telegramLive SET currentBlock=? WHERE turnId=?").run(id, row.turnId);
    return { id, kind, tail: 0, whitespace: "" };
  }

  private content(block: Block, part: number) {
    const delivery = this.db
      .prepare("SELECT body FROM telegramDelivery WHERE id=?")
      .get(block.id + "/" + part);
    return delivery ? String(JSON.parse(String(delivery.body)).text) : "";
  }

  private append(target: Target, block: Block, chunk: string) {
    const text = block.whitespace + chunk;
    // Telegram can trim a trailing space and reject the edit as unchanged.
    // Keep separators until the next visible chunk, including across a restart.
    const visible = text.trimEnd();
    const whitespace = text.slice(visible.length);
    let tail = block.tail;
    if (visible) {
      const previous = this.content(block, block.tail);
      let pieces = split(previous + visible);
      if (previous && pieces[0].trimEnd() === previous) {
        // Only a separator fits on the old page. Keep it with the next word.
        pieces = [previous, ...split(visible)];
      }
      for (const [index, piece] of pieces.entries()) {
        if (piece === previous && index === 0) continue;
        if (!piece.trim()) continue;
        tail = block.tail + index;
        this.save(target, block, tail, piece);
      }
    }
    if (tail !== block.tail || whitespace !== block.whitespace)
      this.db
        .prepare("UPDATE telegramBlocks SET tail=?,whitespace=? WHERE id=?")
        .run(tail, whitespace, block.id);
  }

  private tool(target: Target, current: Block | undefined, tool: Tool) {
    const { turnId } = target.row;
    const known = this.db
      .prepare("SELECT block,line FROM telegramToolLines WHERE turnId=? AND toolCallId=?")
      .get(turnId, tool.toolCallId);
    const block = known
      ? this.block(String(known.block))
      : current?.kind === "tools"
        ? current
        : this.start(
            target.row,
            "tools",
            undefined,
            tool.toolCallId.startsWith("gateway-mcp:") ? "/" + tool.toolCallId : "",
          );
    const line = known
      ? Number(known.line)
      : Number(
          this.db
            .prepare(
              "INSERT INTO telegramToolLines VALUES(?,?,?,(SELECT coalesce(max(line)+1,0) FROM telegramToolLines WHERE block=?)) RETURNING line",
            )
            .get(turnId, tool.toolCallId, block.id, block.id)!.line,
        );
    const part = Math.floor(line / linesPerPart);
    const lines = this.content(block, part).split("\n");
    lines[line % linesPerPart] = lineFor(tool);
    this.save(target, block, part, lines.join("\n"));
  }

  private save({ botId, input, row }: Target, block: Block, part: number, text: string) {
    const id = block.id + "/" + part;
    const existing = this.db.prepare("SELECT state,body FROM telegramDelivery WHERE id=?").get(id);
    if (existing) {
      if (!["sent", "pending", "sending"].includes(String(existing.state))) return;
      const body = JSON.parse(String(existing.body));
      if (body.text === text) return;
      const updated = this.db
        .prepare("UPDATE telegramParts SET revision=revision+1 WHERE id=? RETURNING confirmed")
        .get(id)!;
      const state =
        existing.state === "sending" ? "sending" : updated.confirmed === text ? "sent" : "pending";
      this.db
        .prepare(
          "UPDATE telegramDelivery SET body=?,state=?,diagnostic=CASE WHEN ?='sent' THEN NULL ELSE diagnostic END WHERE id=?",
        )
        .run(JSON.stringify({ ...body, text }), state, state, id);
      return;
    }
    if (
      part &&
      this.db
        .prepare(`SELECT 1 FROM telegramParts p JOIN telegramDelivery d USING(id)
      WHERE p.block=? AND d.state IN ('failed','unknown','suppressed') LIMIT 1`)
        .get(block.id)
    )
      return;
    this.outbox.queue(
      botId,
      input,
      text,
      block.kind === "tools" ? "tools" : "answer",
      row.conversationId,
      row.requestId,
      { key: block.id, firstPart: part },
    );
    this.db.prepare("INSERT INTO telegramParts(id,block) VALUES(?,?)").run(id, block.id);
  }
}
