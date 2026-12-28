import { expect, test } from "vite-plus/test";
import { administrativeConfiguration, agentOriginConfiguration } from "./configuration.ts";

test("agent origin is canonical, separate, and requires complete administration", () => {
  const saved = process.env.GATEWAY_AGENT_ORIGIN;
  try {
    delete process.env.GATEWAY_AGENT_ORIGIN;
    expect(agentOriginConfiguration(null)).toBe(null);
    process.env.GATEWAY_AGENT_ORIGIN = "https://agent.example.test";
    expect(agentOriginConfiguration(null)).toBe(false);
    const admin = {
      host: "admin.example.test",
      issuer: "https://team.cloudflareaccess.com",
      audience: "a".repeat(64),
      email: "admin@example.test",
    };
    expect(agentOriginConfiguration(admin)).toBe("https://agent.example.test");
    for (const invalid of [
      "http://agent.example.test",
      "https://admin.example.test",
      "https://agent.example.test/",
      "https://agent.example.test:443",
      "https://agent.example.test/path",
      "https://agent.example.test?x",
      "https://127.0.0.1",
      "https://127.1",
      "https://2130706433",
      "https://0x7f000001",
      "https://0x7f.0.0.1",
      "https://0177.0.0.1",
      "https://1",
      "https://AGENT.example.test",
    ]) {
      process.env.GATEWAY_AGENT_ORIGIN = invalid;
      expect(agentOriginConfiguration(admin)).toBe(false);
    }
  } finally {
    if (saved === undefined) delete process.env.GATEWAY_AGENT_ORIGIN;
    else process.env.GATEWAY_AGENT_ORIGIN = saved;
  }
});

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
