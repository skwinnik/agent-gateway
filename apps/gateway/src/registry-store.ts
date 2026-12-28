import type { IssuerState, PreparedEnrollment } from "./enrollment-crypto.ts";

export type AgentCredential = Readonly<{
  agentId: string;
  certificatePem: string;
  spkiSha256: string;
  disabled: boolean;
}>;
export type AgentNonceInput = Readonly<{
  agentId: string;
  fingerprint: string;
  nonce: string;
  expiresAt: number;
  now: number;
}>;

export type RegistrySnapshot = {
  defaultTtlMinutes: number;
  links: { id: string; createdAt: number; expiresAt: number }[];
  agents: { id: string; createdAt: number; disabled: boolean; online: false }[];
};
export type RegistryTransaction = {
  readAgentCredential?(fingerprint: string): AgentCredential | null;
  admitAgentNonce?(input: AgentNonceInput): boolean;
  readIssuer(): IssuerState | null;
  initializeRegistry(issuer: IssuerState): void;
  registrySnapshot(now: number): RegistrySnapshot;
  setDefaultTtl(ttlMinutes: number): void;
  issueLink(input: {
    id: string;
    tokenDigest: string;
    now: number;
  }): { id: string; expiresAt: number } | null;
  revokeLink(id: string, now: number): boolean;
  setAgentDisabled(id: string, disabled: boolean): boolean;
  canEnroll(tokenDigest: string, now: number): boolean;
  consumeLink(
    input: Pick<
      PreparedEnrollment,
      | "tokenDigest"
      | "agentId"
      | "spkiSha256"
      | "certificatePem"
      | "issuerCertificatePem"
      | "expiresAt"
    >,
    now: number,
  ): "registered" | "denied" | "capacity";
};
export type RegistryStore = {
  transaction<T>(
    callback: (tx: RegistryTransaction) => T,
    ...sync: T extends PromiseLike<unknown> ? [never] : []
  ): T;
  close(): void;
};
