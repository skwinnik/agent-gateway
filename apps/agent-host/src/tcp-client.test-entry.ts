// Source process fixture for proving the CLI's fixed native HTTPS transport.
import { parseEnrollmentLink, register } from "./enrollment-client.ts";
import { createHostKeyAndCsr } from "./host-identity.ts";

const chunks: Buffer[] = [];
let size = 0;
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 2048) throw new Error("Invalid synthetic input");
  chunks.push(chunk);
}
const link = parseEnrollmentLink(Buffer.concat(chunks).toString("utf8").trimEnd());
const host = await createHostKeyAndCsr();
const response = await register(link, host.csrPem);
if (!/^[0-9a-f-]{36}$/.test(response.agentId)) throw new Error("Invalid synthetic response");
