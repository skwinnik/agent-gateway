import type { RuntimeList } from "@agent-gateway/protocol";
import type { Daemon } from "../contract";
import type { Agent } from "../resources";

export function fixtureId(n: number) {
  return "5214f20a-d52a-4b3b-b804-" + String(n).padStart(12, "0");
}

export function runtimeFixtures(): RuntimeList["runtimes"] {
  return [
    { runtimeId: "work", command: "agent --acp", lastCheck: { status: "passed" } },
    {
      runtimeId: "review",
      command: "review-agent",
      lastCheck: { status: "failed", code: "protocol_error" },
    },
    { runtimeId: "local", command: "local-agent" },
  ];
}

export function daemonFixtures() {
  const pending: Daemon = {
    daemonId: fixtureId(1),
    name: "Build Mac",
    state: "pending",
    os: null,
    version: null,
  };
  const online: Daemon = {
    ...pending,
    daemonId: fixtureId(2),
    state: "online",
    os: "linux",
    version: "0.2.3",
  };
  const offline: Daemon = { ...pending, daemonId: fixtureId(3), name: "Staging", state: "offline" };
  return { pending, online, offline };
}

export function agentFixtures() {
  const host = daemonFixtures().online;
  const agent: Agent = {
    name: "Developer",
    agentId: fixtureId(10),
    daemonId: host.daemonId,
    runtimeId: "work",
    workspace: "/app",
    environmentRevision: 1,
    available: true,
    unavailableReason: null,
    createdAt: "2026-03-10T09:00:00Z",
    updatedAt: "2026-03-10T10:00:00Z",
    chatCount: 0,
    writableChatCount: 0,
  };
  const other: Agent = {
    ...agent,
    agentId: fixtureId(11),
    available: false,
    unavailableReason: "runtime_deleted",
  };
  return { host, agent, other };
}
