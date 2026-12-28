import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export function hostTlsMaterial(hostname = "agent.example.test"): { key: Buffer; ca: Buffer } {
  if (!["agent.example.test", "wrong.example.test"].includes(hostname))
    throw new Error("Unexpected synthetic hostname");
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-tls-"));
  chmodSync(directory, 0o700);
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
        "-nodes",
        "-days",
        "1",
        "-subj",
        `/CN=${hostname}`,
        "-addext",
        `subjectAltName=DNS:${hostname}`,
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
      ],
      { cwd: directory, timeout: 5000, stdio: "ignore" },
    );
    chmodSync(join(directory, "key.pem"), 0o600);
    return {
      key: readFileSync(join(directory, "key.pem")),
      ca: readFileSync(join(directory, "cert.pem")),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
