// Test-only preload: redirect the TCP dial to a dynamic loopback HTTPS fixture.
// Node still verifies the original DNS hostname against the fixture certificate.
import { globalAgent } from "node:https";
import { connect } from "node:tls";

const port = Number(process.env.HOST_TEST_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Invalid fixture port");

globalAgent.createConnection = (options) => {
  const servername = options.servername || options.hostname || options.host;
  if (typeof servername !== "string") throw new Error("Invalid fixture hostname");
  return connect({ host: "127.0.0.1", port, servername });
};
