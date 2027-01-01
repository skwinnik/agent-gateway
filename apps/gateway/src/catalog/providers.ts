import type { Provider, ProviderKey } from "../provider-contract";
import { fixtureId } from "./fixtures";
import type { Scenario } from "./session";
import { ManagementError } from "../client-errors";
export const studio: Provider = {
  providerId: fixtureId(50),
  name: "Studio",
  baseUrl: "https://example.org/v1",
  auth: { mode: "custom", name: "X-Model-Key", prefix: "Token " },
  headers: [
    { name: "Authorization", hasValue: true },
    { name: "X-Proxy-Token", hasValue: true },
  ],
};
export const local: Provider = {
  providerId: fixtureId(51),
  name: "Local",
  baseUrl: "http://localhost:9000/v1",
  auth: { mode: "none" },
  headers: [],
};
export const keys: ProviderKey[] = ["Work", "Personal"].map((name, i) => ({
  name,
  providerId: studio.providerId,
  keyId: fixtureId(52 + i),
  hasValue: true,
}));
export function catalog(empty = false): Scenario["responses"] {
  const providers = empty ? [] : [studio, local];
  return {
    listProviders: () => ({ providers }),
    listProviderKeys: (id) => ({ keys: id === studio.providerId ? keys : [] }),
    deleteProviderKey() {
      throw new ManagementError("provider_in_use", "Reassign or delete dependent agents first.");
    },
  };
}

export const piRuntime = {
  runtimeId: "builtin:pi" as const,
  builtin: true as const,
  workspaceRoot: "/home/daemon/.agent-gateway/pi-workspaces",
  lastCheck: {
    status: "passed" as const,
    instructionModes: ["append", "replace"] as ["append", "replace"],
  },
};
export const selection = {
  providerId: studio.providerId,
  keyId: keys[0].keyId,
  model: "studio-chat",
};
