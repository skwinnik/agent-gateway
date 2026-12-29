import assert from "node:assert/strict";
import { record } from "./host-tunnel-process.ts";

// Local deterministic owner only. These shapes follow pinned AHP 47e5e833;
// neither network messages nor IPC can start, advance or complete this work.
export type ObservationPublisher = {
  snapshot(channel: string): unknown;
  setRoot(value: unknown): void;
  addSession(summary: unknown, state: unknown, chats: readonly unknown[]): void;
  dispatch(channel: string, action: unknown): void;
  patchSummary(session: string, changes: unknown): void;
};
export const sessionURI = (index: number): string => `ahp-session:/owned-${index}`;
export const chatURI = (index: number, kind = "work"): string => `ahp-chat:/owned-${index}-${kind}`;
export const jobTime = "2026-01-01T00:00:00Z";
export type JobMode = "compact" | "unknown" | "missing" | "capacity" | "large";
export const pendingResolutionTick = 450;
export type JobPublication = { tick(progress: number): void; pending(): number };
export function publishOwnedJob(source: ObservationPublisher, mode: JobMode): JobPublication {
  const count = mode === "capacity" ? 63 : mode === "large" ? 64 : 1;
  const kinds = (index: number): string[] =>
    mode === "capacity" && index === 0 ? ["idle", "work", "extra"] : ["idle", "work"];
  source.setRoot({
    agents: [{ provider: "fixture", displayName: "Local fixture", description: "", models: [] }],
  });
  for (let index = 0; index < count; index++) {
    const chats = kinds(index).map((kind) => ({
      resource: chatURI(index, kind),
      title: kind,
      status: kind === "idle" ? 1 : 8,
      modifiedAt: jobTime,
    }));
    source.addSession(
      {
        resource: sessionURI(index),
        provider: "fixture",
        title: "Local job",
        status: 1,
        createdAt: jobTime,
        modifiedAt: jobTime,
        defaultChat: chatURI(index, "idle"),
        ...(mode === "missing" ? {} : { chats }),
      },
      {
        provider: "fixture",
        title: "Local job",
        status: 1,
        lifecycle: "ready",
        activeClients: [],
        defaultChat: chatURI(index, "idle"),
        chats,
      },
      chats.map((chat) => ({
        ...chat,
        turns: [],
        ...(chat.resource !== chatURI(index, "idle")
          ? {
              activeTurn: {
                id: "owned-turn",
                startedAt: jobTime,
                message: { text: "Synthetic local work", origin: { kind: "user" } },
                responseParts: [
                  {
                    kind: "markdown",
                    id: "output",
                    content: mode === "large" ? "x".repeat(18000) : "partial:",
                  },
                ],
              },
            }
          : {}),
      })),
    );
    source.dispatch(sessionURI(index), {
      type: "session/inputNeededSet",
      request: {
        kind: "chatInput",
        id: `pending-${index}`,
        chat: chatURI(index),
        request: {
          id: `question-${index}`,
          questions: [{ id: "q", kind: "text", message: "Synthetic question" }],
        },
      },
    });
  }
  const unknownCompact = (): void => {
    if (mode === "unknown")
      source.patchSummary(sessionURI(0), {
        chats: ["idle", "work"].map((kind) => ({ resource: chatURI(0, kind), title: kind })),
      });
  };
  unknownCompact();
  return {
    pending() {
      const snapshot = source.snapshot(sessionURI(0));
      assert.ok(record(snapshot) && record(snapshot.state));
      assert.ok(Array.isArray(snapshot.state.inputNeeded));
      return snapshot.state.inputNeeded.length;
    },
    tick(progress) {
      if (progress % 5 === 0 && progress < 600)
        source.dispatch(chatURI(0), {
          type: "chat/delta",
          turnId: "owned-turn",
          partId: "output",
          content: `${progress},`,
        });
      if (progress === pendingResolutionTick)
        for (let index = 0; index < count; index++)
          source.dispatch(sessionURI(index), {
            type: "session/inputNeededRemoved",
            id: `pending-${index}`,
          });
      if (progress === 600)
        for (let index = 0; index < count; index++)
          for (const kind of kinds(index).filter((value) => value !== "idle"))
            source.dispatch(chatURI(index, kind), {
              type: "chat/turnComplete",
              turnId: "owned-turn",
              duration: 12000,
            });
      if (progress % 5 === 0) unknownCompact();
    },
  };
}
