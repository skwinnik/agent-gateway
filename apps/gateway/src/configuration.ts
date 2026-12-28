import { isIP } from "node:net";
import { isAdministrativeIssuer } from "./administrative-transport.ts";

export type AdministrativeConfig = {
  host: string;
  issuer: string;
  audience: string;
  email: string;
};
export function agentOriginConfiguration(
  admin: AdministrativeConfig | null,
): string | null | false {
  const value = process.env.GATEWAY_AGENT_ORIGIN;
  if (value === undefined) return null;
  if (!admin || !value.startsWith("https://")) return false;
  const host = value.slice("https://".length);
  let canonical: URL;
  try {
    canonical = new URL(value);
  } catch {
    return false;
  }
  if (
    !host ||
    host !== host.toLowerCase() ||
    host === admin.host ||
    !dnsName(host) ||
    canonical.origin !== value ||
    canonical.hostname !== host ||
    isIP(canonical.hostname) !== 0
  )
    return false;
  return value;
}
export function dnsName(value: string): boolean {
  return (
    value.length <= 253 &&
    !/[^a-z0-9.-]/i.test(value) &&
    isIP(value) === 0 &&
    value.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}
export function channelHostConfiguration(
  admin: AdministrativeConfig | null,
  agentOrigin: string | null,
  hasState: boolean,
): string | null | false {
  const host = process.env.GATEWAY_CHANNEL_HOST;
  if (host === undefined) return null;
  let canonical: URL;
  try {
    canonical = new URL(`https://${host}`);
  } catch {
    return false;
  }
  if (
    !admin ||
    !hasState ||
    !host ||
    host !== host.toLowerCase() ||
    !dnsName(host) ||
    canonical.origin !== `https://${host}` ||
    canonical.hostname !== host ||
    isIP(canonical.hostname) !== 0 ||
    host === admin.host ||
    (agentOrigin !== null && host === agentOrigin.slice("https://".length))
  )
    return false;
  return host;
}
export function administrativeConfiguration(): AdministrativeConfig | null | false {
  const values = [
    process.env.GATEWAY_ADMIN_HOST,
    process.env.GATEWAY_ACCESS_ISSUER,
    process.env.GATEWAY_ACCESS_AUD,
    process.env.GATEWAY_ADMIN_EMAIL,
  ];
  if (values.every((value) => value === undefined)) return null;
  if (!values.every((value) => typeof value === "string" && value.length && value.trim() === value))
    return false;
  const host = process.env.GATEWAY_ADMIN_HOST;
  const issuer = process.env.GATEWAY_ACCESS_ISSUER;
  const audience = process.env.GATEWAY_ACCESS_AUD;
  const email = process.env.GATEWAY_ADMIN_EMAIL;
  if (!host || !issuer || !audience || !email) return false;
  const parts = email.split("@");
  if (
    host !== host.toLowerCase() ||
    !dnsName(host) ||
    !isAdministrativeIssuer(issuer) ||
    !/^[a-f0-9]{64}$/.test(audience) ||
    email.length > 254 ||
    !/^[\x21-\x7e]+$/.test(email) ||
    parts.length !== 2 ||
    parts[0].length > 64 ||
    !parts[0].split(".").every((atom) => /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/i.test(atom)) ||
    !dnsName(parts[1])
  )
    return false;
  return { host, issuer, audience, email };
}
