import assert from "node:assert/strict";
export function required(name: string) {
  const value = process.env[name];
  assert(value, "Missing " + name);
  return value;
}

export async function github<T>(
  path: string,
  method = "GET",
  body?: unknown,
  optional = false,
): Promise<T> {
  const repo = required("GITHUB_REPOSITORY");
  const url = "https://api.github.com/repos/" + repo + "/" + path;
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + required("GH_TOKEN"),
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (optional && response.status === 404) return undefined as T;
  if (!response.ok) throw Error(`GitHub ${method} ${path} returned ${response.status}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}
