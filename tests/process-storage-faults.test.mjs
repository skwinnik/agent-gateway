import { test, expect } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const worker = new URL("./fixtures/process-storage-worker.mjs", import.meta.url).pathname;
const interposer = new URL("./fixtures/process-storage-eio.c", import.meta.url).pathname;
for (const mode of ["full", "write", "sync"]) {
  test("real " + mode + " failure withholds ACK, retires handle and reconciles", () => {
    const root = mkdtempSync(join(tmpdir(), "storage-fault-"));
    try {
      let preload;
      if (mode !== "full") {
        preload = join(root, "wal-eio.so");
        const cc = spawnSync(
          "cc",
          ["-shared", "-fPIC", "-Wall", "-Wextra", "-Werror", "-o", preload, interposer, "-ldl"],
          { encoding: "utf8" },
        );
        expect(cc.status, cc.stderr).toBe(0);
      }
      for (const control of [true, false]) {
        const file = join(root, control ? "control.sqlite" : "fault.sqlite");
        const result = spawnSync(
          process.execPath,
          [worker, file, control ? (mode === "full" ? "full-control" : "control") : mode],
          {
            env: preload
              ? {
                  LD_PRELOAD: preload,
                  STORAGE_FAULT: control ? "control" : mode,
                  STORAGE_TARGET: file + "-wal",
                  STORAGE_ARM: file + ".arm",
                }
              : {},
            stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"],
            encoding: "utf8",
            timeout: 10000,
          },
        );
        expect(result.status, result.stderr).toBe(0);
        const report = JSON.parse(result.stdout);
        const ack = result.output[3];
        const hits = result.output[4];
        if (control) {
          expect(ack).toBe("ACK attempt\n");
          expect(report.success).toBe(true);
          if (preload) {
            expect(hits).toMatch(/CONTROL (write|pwrite|pwrite64)/);
            expect(hits).toMatch(/CONTROL (fsync|fdatasync)/);
          }
        } else {
          expect(ack).toBe("");
          expect(report.retired).toBe(true);
          expect(report.code & 255).toBe(mode === "full" ? 13 : 10);
          if (preload)
            expect(hits).toMatch(
              new RegExp(
                "EIO " + (mode === "write" ? "(write|pwrite|pwrite64)" : "(fsync|fdatasync)"),
              ),
            );
        }
        const read = spawnSync(
          process.execPath,
          [worker, file, "read", mode === "full" ? "expanded" : "small"],
          {
            env: {},
            encoding: "utf8",
          },
        );
        expect(read.status, read.stderr).toBe(0);
        const state = JSON.parse(read.stdout);
        expect(state.payloadsExact).toBe(true);
        expect(state.baselineBytes).toBe(257);
        expect(state.attemptBytes).toBe(
          state.attempt.parents ? (mode === "full" ? 1048576 : 513) : null,
        );
        expect(state.identity).toBe("synthetic-storage-fixture-v1");
        expect(state.baseline).toEqual({ parents: 1, children: 2 });
        expect([
          { parents: 0, children: 0 },
          { parents: 1, children: 2 },
        ]).toContainEqual(state.attempt);
        if (control) expect(state.attempt).toEqual({ parents: 1, children: 2 });
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
