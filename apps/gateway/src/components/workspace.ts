export function workspaceLabel(workspace: string) {
  return workspace === "scratch" ? "None" : "Host path · " + workspace;
}
