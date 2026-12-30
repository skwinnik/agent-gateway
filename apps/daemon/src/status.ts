import { appendFileSync, chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import type { Host } from "./local";
import type { Status } from "./daemon-loop";
import { daemonId } from "@agent-gateway/protocol";

export type Live = Status & { pid: number; installation?: string };
export function inspect(host: Host) {
  return new Promise<Live | undefined>((resolve) => {
    const socket = createConnection(host.socket);
    let data = "";
    socket.setTimeout(500, () => socket.destroy());
    socket.on("error", () => resolve(undefined));
    socket.on("close", () => resolve(undefined));
    socket.on("data", (chunk) => {
      data += chunk;
      if (data.length > 4096) socket.destroy();
    });
    socket.on("end", () => {
      try {
        const info = JSON.parse(data);
        if (daemonId.safeParse(info.daemonId).success && Number.isSafeInteger(info.pid))
          resolve(info);
      } catch {
        resolve(undefined);
      }
    });
  });
}

// Call only while holding the daemon process lock. A dead process can leave its socket behind.
export async function publish(host: Host, initial: Status, installation?: string) {
  let current = initial;
  let lastError: string | undefined;
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(1000, () => socket.destroy());
    socket.end(JSON.stringify({ ...current, error: lastError, pid: process.pid, installation }));
  });
  if (lstatSync(host.socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(host.socket);
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(host.socket, resolve),
  );
  chmodSync(host.socket, 0o600);
  return {
    report(this: void, status: Status) {
      current = status;
      if (status.state === "online" || status.error) lastError = status.error;
      const line = [
        new Date().toISOString(),
        status.mode,
        status.daemonId,
        status.state,
        status.error,
      ]
        .filter(Boolean)
        .join(" ");
      if (status.mode === "run") {
        if (status.error) console.error(line);
        else console.log(line);
      }
      try {
        appendFileSync(host.log, line + "\n", { mode: 0o600 });
      } catch {
        if (status.mode === "run") console.error("Could not write daemon.log.");
      }
    },
    close() {
      server.close();
    },
  };
}
