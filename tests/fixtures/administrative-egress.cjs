const { syncBuiltinESMExports } = require("node:module");
const net = require("node:net");
const dns = require("node:dns");
const http = require("node:http");
const https = require("node:https");
const lookup = dns.lookup;
function deny() {
  process.send?.({ administrative: "egress" });
  throw new Error("Test egress blocked");
}
net.Socket.prototype.connect = deny;
for (const name of ["lookup", "resolve", "resolve4", "resolve6", "resolveAny"]) {
  dns[name] = deny;
  dns.promises[name] = async () => deny();
}
for (const transport of [http, https]) {
  transport.request = deny;
  transport.get = deny;
}
// Node uses lookup even for the numeric listen address; it performs no DNS.
dns.lookup = function (hostname, ...args) {
  if (net.isIP(hostname)) return lookup.call(dns, hostname, ...args);
  return deny();
};
globalThis.fetch = async () => deny();
syncBuiltinESMExports();
