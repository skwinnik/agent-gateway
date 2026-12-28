import { compactVerify } from "jose";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonblank = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export type AdministrativeIdentity = Readonly<{ issuer: string; audience: string; email: string }>;
export type CurrentAssertion = Readonly<{ isCurrent(): boolean }>;

function protectedHeader(assertion: unknown): { kid: string } | null {
  if (typeof assertion !== "string" || assertion.length > 16 * 1024) return null;
  const segments = assertion.split(".");
  if (segments.length !== 3) return null;
  for (const segment of segments) {
    if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
    // Node's decoder accepts padding, impossible lengths and nonzero padding bits.
    if (Buffer.from(segment, "base64url").toString("base64url") !== segment) return null;
  }
  const header = JSON.parse(utf8.decode(Buffer.from(segments[0], "base64url")));
  if (
    !object(header) ||
    header.alg !== "RS256" ||
    !nonblank(header.kid) ||
    header.kid.length > 128 ||
    Object.hasOwn(header, "crit") ||
    (Object.hasOwn(header, "b64") && header.b64 !== true)
  )
    return null;
  return { kid: header.kid };
}

/**
 * Verify against a validated identity and a provider of trusted, validated RS256
 * keys. The provider receives only kid; it owns key retrieval and freshness.
 * Failure is always null. Success exposes no claims: call isCurrent() again
 * synchronously immediately before sending a response, after any further await.
 * The result belongs to this request and must never be cached for later requests.
 */
export async function verifyAdministrativeAssertion(
  assertion: unknown,
  identity: AdministrativeIdentity,
  keyProvider: (kid: string) => Promise<CryptoKey | Uint8Array | null>,
): Promise<CurrentAssertion | null> {
  try {
    const header = protectedHeader(assertion);
    if (!header || typeof assertion !== "string") return null;
    const { issuer, audience, email } = identity;
    if (![issuer, audience, email].every(nonblank)) return null;
    const key = await keyProvider(header.kid);
    if (!key) return null;
    const { payload } = await compactVerify(assertion, key, { algorithms: ["RS256"] });
    const claims = JSON.parse(utf8.decode(payload));
    if (
      !object(claims) ||
      claims.iss !== issuer ||
      claims.email !== email ||
      claims.type !== "app" ||
      !nonblank(claims.sub) ||
      Object.hasOwn(claims, "common_name")
    )
      return null;
    const aud = claims.aud;
    if (
      aud !== audience &&
      !(
        Array.isArray(aud) &&
        aud.length > 0 &&
        aud.every((value) => typeof value === "string") &&
        aud.includes(audience)
      )
    )
      return null;

    // Retain only immutable time values; neither claims nor keys escape.
    const { exp, nbf, iat } = claims;
    const isCurrent = () => {
      const now = Date.now() / 1000;
      return (
        Number.isFinite(now) &&
        typeof exp === "number" &&
        typeof nbf === "number" &&
        typeof iat === "number" &&
        [exp, nbf, iat].every(Number.isInteger) &&
        iat <= now &&
        nbf <= now &&
        now < exp &&
        iat <= exp &&
        nbf < exp
      );
    };
    // This reads the wall clock after both asynchronous key lookup and signature
    // verification, without jose's earlier claim-validation timestamp.
    return isCurrent() ? Object.freeze({ isCurrent }) : null;
  } catch {
    return null;
  }
}
