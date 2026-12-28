import { request } from "node:https";
import { lookup } from "node:dns";
import { connect } from "node:net";
import { execFile } from "node:child_process";

const fixed = "https://fictional-team.cloudflareaccess.com/cdn-cgi/access/certs";
const lookupScript = `
const { lookup } = require("node:dns");
lookup(process.argv[1], JSON.parse(process.argv[2]), (error, address, family) => {
  if (error) process.exitCode = 1;
  else process.stdout.write(JSON.stringify([address, family]));
});
`;
async function run() {
  let denied = 0;
  for (const action of [
    () => lookup("other.example.test", () => {}),
    () => connect({ host: "192.0.2.1", port: 443 }),
    () => request("https://other.example.test/cdn-cgi/access/certs"),
    () => request(fixed, { method: "POST" }),
    () => request(fixed, { rejectUnauthorized: false }),
    () => execFile(process.execPath, ["-e", "process.exit(0)"], { env: {} }, () => {}),
    () => request(fixed, { lookup() {} }),
    () => request(fixed, { hostname: "other.example.test" }),
    () => execFile("fictional-program", [], { env: {} }, () => {}),
    () =>
      execFile(
        process.execPath,
        [
          "--input-type=commonjs",
          "-e",
          lookupScript,
          "--",
          "fictional-team.cloudflareaccess.com",
          JSON.stringify({ family: 4, hints: 0, all: true }),
        ],
        {
          env: {},
          signal: new AbortController().signal,
          killSignal: "SIGKILL",
          maxBuffer: 4096,
          shell: true,
        },
        () => {},
      ),
  ]) {
    try {
      action();
    } catch {
      denied++;
    }
  }
  let deniedLookup = false;
  let deniedMultiple = false;
  let copiedAddress = false;
  if (process.argv[2] !== "child") {
    deniedLookup = await new Promise((resolveDenied) => {
      const outgoing = request(fixed, {
        method: "GET",
        agent: false,
        rejectUnauthorized: true,
        signal: new AbortController().signal,
        lookup(_hostname, options, callback) {
          if (options.all) callback(null, [{ address: "192.0.2.1", family: 4 }]);
          else callback(null, "192.0.2.1", 4);
        },
      });
      outgoing.once("error", () => resolveDenied(true));
      outgoing.once("response", (response) => {
        response.destroy();
        resolveDenied(false);
      });
      outgoing.end();
    });
  }
  if (process.argv[2] !== "child") {
    const probe = (lookup) =>
      new Promise((done) => {
        const outgoing = request(fixed, {
          method: "GET",
          agent: false,
          rejectUnauthorized: true,
          signal: new AbortController().signal,
          lookup,
        });
        outgoing.once("error", () => done(false));
        outgoing.once("response", (response) => {
          response.resume();
          response.once("end", () => done(response.statusCode === 200));
        });
        outgoing.end();
      });
    deniedMultiple = !(await probe((_hostname, options, callback) => {
      callback(null, [
        { address: "127.0.0.1", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]);
    }));
    copiedAddress = await probe((_hostname, options, callback) => {
      const entries = [
        {
          get address() {
            return "127.0.0.1";
          },
          family: 4,
        },
      ];
      // Mutation of both the options and returned array must not reach net.
      const all = options.all;
      options.all = !all;
      if (all) callback(null, entries);
      else callback(null, "127.0.0.1", 4);
      entries[0] = { address: "192.0.2.1", family: 4 };
    });
  }
  process.send({ isolation: true, denied, deniedLookup, deniedMultiple, copiedAddress });

  process.disconnect();
}
run().catch(() => {
  process.send?.({ isolation: true, denied: -1 });
  process.disconnect();
});
