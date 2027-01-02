import { RuntimeError } from "@agent-gateway/protocol";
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
export type ModelState =
  | "populated"
  | "loading"
  | "empty"
  | "failed"
  | "unsupported"
  | "manual"
  | "unlisted"
  | "no-key";
export const longModel = "studio/" + "long-context-".repeat(7) + "chat";
export function catalog(empty = false, state: ModelState = "populated"): Scenario["responses"] {
  let failed = false;
  const providers = empty ? [] : [studio, local];
  return {
    listProviders: () => ({ providers }),
    listProviderKeys: (id) => ({ keys: id === studio.providerId ? keys : [] }),
    listProviderModels(id, { keyId }) {
      if (state === "unsupported") throw new RuntimeError("unsupported_daemon");
      if (state === "failed" && !failed) {
        failed = true;
        throw new ManagementError("provider_models_unavailable", "Could not load models.");
      }
      if (state === "empty") return { models: [] };
      if (id === local.providerId) return { models: ["local-chat", "local-fast"] };
      if (keyId === keys[1].keyId) return { models: ["personal-chat"] };
      return { models: ["studio-chat", "studio-fast", longModel] };
    },
    deleteProviderKey() {
      throw new ManagementError("provider_in_use", "Reassign or delete dependent agents first.");
    },
  };
}

export const piRuntime = {
  runtimeId: "builtin:pi" as const,
  builtin: true as const,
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
