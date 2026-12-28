import { validStateDir } from "@agent-gateway/process-storage/command";
import { openStore } from "@agent-gateway/process-storage";
import {
  parseEnrollmentLink,
  parseEnrollmentOrigin,
  register,
  verifyEnrollment,
} from "./enrollment-client.ts";
import { readHiddenLink } from "./enrollment-input.ts";
import { createHostKeyAndCsr, csrFromPrivateKey } from "./host-identity.ts";
import { loadProxyHeaderConfig } from "./proxy-headers.ts";

function stateDirectory(args: string[]): string {
  if (args.length !== 3 || args[1] !== "--state-dir" || !validStateDir(args[2]))
    throw new Error("Expected --state-dir with an absolute directory");
  return args[2];
}

export async function connectCommand(args: string[]): Promise<number> {
  let durable = false;
  try {
    const stateDir = stateDirectory(args);
    const link = parseEnrollmentLink(await readHiddenLink());
    const proxyConfig = loadProxyHeaderConfig();
    // Check the link before creating durable identity or sending registration.
    if (proxyConfig && proxyConfig.origin !== link.origin)
      throw new Error("Enrollment origin unavailable");
    const store = openStore({ role: "agent-host", stateDir });
    try {
      const identity = store.transaction((tx) => tx.readHostIdentity());
      if (identity?.state === "enrolled") throw new Error("Already enrolled");
      if (identity?.state === "pending" && identity.origin !== link.origin)
        throw new Error("Origin differs from pending identity");
      let privateKeyPem: string;
      let csrPem: string;
      if (identity?.state === "pending") {
        privateKeyPem = identity.privateKeyPem;
        csrPem = await csrFromPrivateKey(privateKeyPem);
        durable = true;
      } else {
        const created = await createHostKeyAndCsr();
        privateKeyPem = created.privateKeyPem;
        csrPem = created.csrPem;
        store.transaction((tx) => tx.beginHostIdentity({ origin: link.origin, privateKeyPem }));
        durable = true;
      }
      const response = await register(link, csrPem, proxyConfig);
      const verified = await verifyEnrollment(response, privateKeyPem);
      store.transaction((tx) =>
        tx.completeHostIdentity({
          origin: link.origin,
          agentId: verified.agentId,
          certificatePem: verified.certificatePem,
          issuerCertificatePem: verified.issuerCertificatePem,
          issuerFingerprint: verified.issuerFingerprint,
        }),
      );
    } finally {
      store.close();
    }
    console.log("Agent enrollment complete.");
    return 0;
  } catch {
    console.error(
      durable
        ? "Enrollment outcome uncertain. Local identity was retained; run start to inspect it. If still pending, use a new link for the same origin."
        : "Enrollment unavailable. No registration was sent.",
    );
    return 1;
  }
}

export async function startCommand(args: string[]): Promise<number> {
  try {
    const stateDir = stateDirectory(args);
    const store = openStore({ role: "agent-host", stateDir });
    let readyId: string;
    try {
      const identity = store.transaction((tx) => tx.readHostIdentity());
      if (!identity || identity.state !== "enrolled") {
        console.error("Host identity pending or unavailable.");
        return 1;
      }
      const verified = await verifyEnrollment(
        {
          agentId: identity.agentId,
          certificatePem: identity.certificatePem,
          issuerCertificatePem: identity.issuerCertificatePem,
        },
        identity.privateKeyPem,
      );
      if (
        verified.agentId !== identity.agentId ||
        verified.issuerFingerprint !== identity.issuerFingerprint ||
        parseEnrollmentOrigin(identity.origin) !== identity.origin
      )
        throw new Error("Invalid stored identity");
      readyId = verified.agentId;
    } finally {
      store.close();
    }
    console.log(`Agent ready: ${readyId}`);
    return 0;
  } catch {
    console.error("Host identity unavailable.");
    return 1;
  }
}
