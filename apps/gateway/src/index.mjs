import { createServer } from "node:http";

const revision = __GATEWAY_REVISION__;
if (typeof revision !== "string" || !/^[a-f0-9]{40}$/.test(revision)) {
  throw new Error("Invalid baked revision");
}
const server = createServer((request, response) => {
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  if (request.method === "GET" && request.url === "/healthz") {
    response.end("ok");
  } else if (request.method === "GET" && request.url === "/revision") {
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
