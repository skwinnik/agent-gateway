import https from "node:https";
import http from "node:http";
import dns from "node:dns";
import net from "node:net";
import { once } from "node:events";
const fixed = "https://fictional-team.cloudflareaccess.com/cdn-cgi/access/certs";
process.channel.ref();
process.send({ ready: true });
process.on("message", async (message) => {
  if (message.administrative !== "selfcheck") return;
  try {
    if (message.action === "route") {
      const response = await new Promise((resolveResponse, reject) => {
        const request = https.get(fixed, resolveResponse);
        request.on("error", reject);
      });
      response.resume();
      await once(response, "end");
      const fetched = await fetch(fixed);
      await fetched.arrayBuffer();
      process.send({
        selfcheck: true,
        valid: response.statusCode === 200 && fetched.status === 200,
      });
    } else if (message.action === "redirect") {
      const manual = await fetch(fixed, { redirect: "manual" });
      await manual.arrayBuffer();
      let rejected = 0;
      for (const redirect of ["error", "follow"]) {
        try {
          await fetch(fixed, { redirect });
        } catch {
          rejected++;
        }
      }
      process.send({ selfcheck: true, valid: manual.status === 302 && rejected === 2 });
    } else if (message.action === "deadline" || message.action === "deadline-total") {
      const abort = new AbortController();
      let started;
      let deadline;
      let failure;
      const expire = () => abort.abort(deadline.reason);
      const arm = (command) => {
        if (command?.administrative !== "selfcheck" || command.action !== "arm-deadline") return;
        process.removeListener("message", arm);
        started = process.uptime();
        deadline = AbortSignal.timeout(100);
        deadline.addEventListener("abort", expire, { once: true });
        process.send({ deadlineArmed: true });
      };
      process.on("message", arm);
      if (message.action === "deadline-total")
        arm({ administrative: "selfcheck", action: "arm-deadline" });
      const outgoing = https.get(fixed, { signal: abort.signal });
      outgoing.on("response", (response) => response.resume());
      outgoing.on("error", (error) => {
        failure = error;
      });
      outgoing.once("close", () => {
        process.removeListener("message", arm);
        deadline?.removeEventListener("abort", expire);
        const elapsed = process.uptime() - started;
        process.send({
          selfcheck: true,
          valid:
            abort.signal.aborted &&
            deadline?.aborted === true &&
            abort.signal.reason?.name === "TimeoutError" &&
            failure?.code === "ABORT_ERR" &&
            outgoing.destroyed &&
            (!outgoing.socket || outgoing.socket.destroyed) &&
            elapsed >= 0.08 &&
            elapsed < 1,
        });
      });
    } else if (message.action === "deny") {
      let denied = 0;
      const attempts = [
        () => https.get(`${fixed}?x=1`),
        () => https.get("https://other.example.test/"),
        () => https.request(fixed, { method: "POST" }),
        () => http.get("http://127.0.0.1:8080/healthz"),
        () => dns.lookup("other.example.test"),
        () => dns.resolveTxt("other.example.test"),
        () => new dns.Resolver().resolve4("other.example.test"),
        () => net.connect({ host: "192.0.2.1", port: 443 }),
        () => fetch("https://other.example.test/"),
        () => dns.promises.lookup("other.example.test"),
      ];
      for (const attempt of attempts) {
        try {
          await Promise.resolve().then(attempt);
        } catch {
          denied++;
        }
      }
      process.send({ selfcheck: true, valid: denied === attempts.length, denied });
    } else if (message.action === "timer") {
      const started = process.uptime();
      setTimeout(
        () =>
          process.send({
            selfcheck: true,
            valid: process.uptime() - started >= 0.05 && process.uptime() - started < 1,
          }),
        80,
      );
      process.send({ timerReady: true });
    } else if (message.action === "exit") process.exit(0);
  } catch {
    process.send({ selfcheck: true, valid: false });
  }
});
