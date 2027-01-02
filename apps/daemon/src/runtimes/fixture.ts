#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const { MODE, TRACE, PROFILE } = process.env;
if (MODE === "helper") {
  process.on("SIGTERM", () => {});
  setInterval(() => {}, 1000);
} else {
  for await (const line of createInterface({ input: process.stdin })) {
    const request = JSON.parse(line);
    if (TRACE)
      appendFileSync(
        TRACE,
        JSON.stringify({
          request,
          args: process.argv.slice(2),
          profile: PROFILE,
          home: process.env.HOME,
        }) + "\n",
      );
    if (MODE === "early") process.exit(0);
    if (MODE === "hang") {
      const helper = spawn(process.execPath, [import.meta.filename], {
        stdio: "ignore",
        env: { ...process.env, MODE: "helper" },
      });
      process.on("SIGTERM", () => {});
      if (TRACE) writeFileSync(TRACE + ".pid", JSON.stringify([process.pid, helper.pid]));
      setInterval(() => {}, 1000);
      break;
    }
    if (MODE === "flood") {
      process.stdout.write("x".repeat(1024 * 1024 + 1));
      break;
    }
    process.stderr.write("diagnostic " + PROFILE);
    const base = { jsonrpc: "2.0", id: MODE === "wrong" ? 2 : request.id };
    const result = {
      protocolVersion: MODE === "v2" ? 2 : 1,
      ...(MODE === "full" && {
        agentInfo: { name: "Tést", version: "2.1" },
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
        authMethods: [{ id: "login", name: "Login" }],
        authStatus: { account: "hidden" },
      }),
      ...(process.env.SYSTEM_PROMPT && {
        agentCapabilities: {
          sessionCapabilities: { systemPrompt: JSON.parse(process.env.SYSTEM_PROMPT) },
        },
      }),
      ...(MODE === "echo" && { agentInfo: { name: PROFILE, version: process.argv[2] } }),
    };
    const reply =
      MODE === "auth"
        ? { ...base, error: { code: -32000, message: PROFILE ?? "private" } }
        : { ...base, result };
    const bytes = Buffer.from(MODE === "bad" ? "invalid\n" : JSON.stringify(reply) + "\n");
    const split = bytes.indexOf(0xc3) + 1;
    process.stdout.write(bytes.subarray(0, split));
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.stdout.write(bytes.subarray(split));
  }
}
