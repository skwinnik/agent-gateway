import { expect, test } from "vite-plus/test";
import { settings, startupOutcome, withGateway } from "./fixtures/administrative-http.mjs";

const origin = "https://agent.example.test";
test.each([
  ["missing administration", { GATEWAY_AGENT_ORIGIN: origin }],
  ["equal host", { ...settings(), GATEWAY_AGENT_ORIGIN: "https://console.example.test" }],
  ["wrong scheme", { ...settings(), GATEWAY_AGENT_ORIGIN: "http://agent.example.test" }],
  ["explicit port", { ...settings(), GATEWAY_AGENT_ORIGIN: "https://agent.example.test:443" }],
  ["trailing slash", { ...settings(), GATEWAY_AGENT_ORIGIN: `${origin}/` }],
  ["missing store", { ...settings(), GATEWAY_AGENT_ORIGIN: origin }],
])("configured agent origin rejects %s before listen", async (_label, environment) => {
  await withGateway(
    environment,
    async (gateway) => {
      expect(await startupOutcome(gateway)).toBe("exited");
      const result = await gateway.done;
      expect(result.code).toBe(1);
      expect(gateway.events.listen).toBe(0);
      expect(result.stdout.length).toBe(0);
    },
    { startup: false },
  );
});
