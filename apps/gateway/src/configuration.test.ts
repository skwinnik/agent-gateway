import { expect, test } from "vite-plus/test";
import {
  administrativeConfiguration,
  agentOriginConfiguration,
  channelHostConfiguration,
} from "./configuration.ts";

test("channel host requires separate canonical DNS and writable state", () => {
  const saved = process.env.GATEWAY_CHANNEL_HOST;
  const admin = {
    host: "admin.example.test",
    issuer: "https://team.cloudflareaccess.com",
    audience: "a".repeat(64),
    email: "admin@example.test",
  };
  try {
    delete process.env.GATEWAY_CHANNEL_HOST;
    expect(channelHostConfiguration(null, null, false)).toBe(null);
    process.env.GATEWAY_CHANNEL_HOST = "channel.example.test";
    expect(channelHostConfiguration(admin, null, true)).toBe("channel.example.test");
    expect(channelHostConfiguration(null, null, true)).toBe(false);
    expect(channelHostConfiguration(admin, null, false)).toBe(false);
    for (const host of [
      "admin.example.test",
      "agent.example.test",
      "CHANNEL.example.test",
      "channel.example.test:443",
      "127.0.0.1",
      "channel.example.test.",
      "bad..example.test",
    ]) {
      process.env.GATEWAY_CHANNEL_HOST = host;
      expect(channelHostConfiguration(admin, "https://agent.example.test", true)).toBe(false);
    }
  } finally {
    if (saved === undefined) delete process.env.GATEWAY_CHANNEL_HOST;
    else process.env.GATEWAY_CHANNEL_HOST = saved;
  }
});

test("channel host rejects numeric aliases and accepts canonical DNS controls", () => {
  const saved = process.env.GATEWAY_CHANNEL_HOST;
  const admin = {
    host: "admin.example.test",
    issuer: "https://team.cloudflareaccess.com",
    audience: "a".repeat(64),
    email: "admin@example.test",
  };
  try {
    for (const host of ["127.1", "0x7f000001", "2130706433", "channel.123"]) {
      process.env.GATEWAY_CHANNEL_HOST = host;
      expect(channelHostConfiguration(admin, null, true)).toBe(false);
    }
    for (const host of ["channel", "1channel.example.test"]) {
      process.env.GATEWAY_CHANNEL_HOST = host;
      expect(channelHostConfiguration(admin, null, true)).toBe(host);
    }
  } finally {
    if (saved === undefined) delete process.env.GATEWAY_CHANNEL_HOST;
    else process.env.GATEWAY_CHANNEL_HOST = saved;
  }
});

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
