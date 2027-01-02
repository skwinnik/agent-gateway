import { piId } from "@agent-gateway/protocol";

export function runtimeLabel(id: string) {
  return id === piId ? "Built-in" : id;
}
