import { expect, test } from "vite-plus/test";
import { administrativeConfiguration } from "./configuration.ts";

test("administrative environment is all or none and rejects alternate issuers", () => {
  const names = [
    "GATEWAY_ADMIN_HOST",
    "GATEWAY_ACCESS_ISSUER",
    "GATEWAY_ACCESS_AUD",
    "GATEWAY_ADMIN_EMAIL",
  ] as const;
  const saved = names.map((name) => process.env[name]);
  try {
    for (const name of names) delete process.env[name];
    expect(administrativeConfiguration()).toBe(null);
    process.env.GATEWAY_ADMIN_HOST = "admin.example.test";
    expect(administrativeConfiguration()).toBe(false);
    process.env.GATEWAY_ACCESS_ISSUER = "https://other.example.test";
    process.env.GATEWAY_ACCESS_AUD = "a".repeat(64);
    process.env.GATEWAY_ADMIN_EMAIL = "admin@example.test";
    expect(administrativeConfiguration()).toBe(false);
    process.env.GATEWAY_ACCESS_ISSUER = "https://team.cloudflareaccess.com";
    expect(administrativeConfiguration()).toEqual({
      host: "admin.example.test",
      issuer: "https://team.cloudflareaccess.com",
      audience: "a".repeat(64),
      email: "admin@example.test",
    });
  } finally {
    names.forEach((name, index) => {
      const value = saved[index];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
});
