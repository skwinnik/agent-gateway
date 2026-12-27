import { createServer } from "node:http";

import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH, isRevision } from "@agent-gateway/gateway-probes";

const revision = __GATEWAY_REVISION__;
if (!isRevision(revision)) {
  throw new Error("Invalid baked revision");
}
const server = createServer((request, response) => {
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (request.method === "GET" && request.url === HEALTH_PATH) {
    response.end(HEALTH_BODY);
  } else if (request.method === "GET" && request.url === REVISION_PATH) {
    response.end(revision);
  } else {
    response.statusCode = 404;
    response.end();
  }
});
server.listen(8080, "0.0.0.0");
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
