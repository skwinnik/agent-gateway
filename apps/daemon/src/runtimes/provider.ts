import { authHeader, type ProviderSettings } from "@agent-gateway/protocol";

export function providerBaseUrl(settings: ProviderSettings) {
  return settings.baseUrl.replace(/\/+$/, "");
}

// Construct the final headers at the HTTP boundary. SDK defaults (including
// ambient OpenAI credentials) must never be merged into this request.
export function requestHeaders(settings: ProviderSettings) {
  const headers = new Headers({ "Content-Type": "application/json" });
  const { auth, key } = settings;
  const name = authHeader(auth);
  if (name && key !== null) {
    const prefix =
      auth.mode === "bearer" ? "Bearer " : auth.mode === "custom" ? (auth.prefix ?? "") : "";
    headers.set(name, prefix + key);
  }
  for (const field of settings.headers) headers.set(field.name, field.value);
  return headers;
}
