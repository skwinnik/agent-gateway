export function workspaceLabel(workspace: string) {
  return workspace === "scratch" ? "None" : workspace;
}

export function workspaceDetails(workspace: string) {
  return workspace === "scratch" ? "None" : "Host path\n" + workspace;
}
