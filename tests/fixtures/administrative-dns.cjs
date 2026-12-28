// Capture native lookup before installing the child's deny-by-default boundary.
const dns = require("node:dns");
const nativeLookup = dns.lookup;
require("./administrative-transport.cjs");
dns.lookup = (hostname, options, callback) => {
  if (hostname !== "fictional-team.cloudflareaccess.com") throw new Error("Test egress blocked");
  if (process.env.ADMIN_TEST_NATIVE_DNS === "1") {
    // Node dispatches this noncanonical numeric loopback through getaddrinfo.
    // Even with a missing interposer, libc resolves it numerically, never via
    // external DNS; the callback always fails closed and cannot open a socket.
    nativeLookup("127.1", { family: 4, hints: 0 }, () =>
      callback(new Error("Local lookup unavailable")),
    );
    return;
  }
  if (process.env.ADMIN_TEST_STALL_DNS === "1") {
    setTimeout(() => callback(new Error("Local lookup unavailable")), 5000);
    return;
  }
  queueMicrotask(() =>
    options.all
      ? callback(null, [{ address: "127.0.0.1", family: 4 }])
      : callback(null, "127.0.0.1", 4),
  );
};
require("node:module").syncBuiltinESMExports();
