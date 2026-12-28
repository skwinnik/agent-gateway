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

export type ChannelTransaction = {
  initializeChannels(): void;
  listChannels(): { channels: { id: string; enabled: boolean; hasCredential: boolean }[] };
  createChannel(input: {
    id: string;
    enabled: boolean;
  }): { id: string; enabled: boolean; hasCredential: boolean } | null;
  setChannelState(input: {
    id: string;
    enabled: boolean;
  }): { id: string; enabled: boolean; hasCredential: boolean } | null;
  rotateChannelCredential(input: { id: string; verifier: string }): boolean;
  createChat(input: {
    channelId: string;
    chatId: string;
  }): { channelId: string; chatId: string; agentIds: string[] } | null;
  replaceChatGrants(input: {
    channelId: string;
    chatId: string;
    agentIds: string[];
  }): { channelId: string; chatId: string; agentIds: string[] } | null;
  pageChats(input: {
    channelId: string;
    after: string | null;
    limit: number;
  }): { items: { id: string; agentIds: string[] }[]; nextAfter: string | null } | null;
  checkChannelAccess(input: {
    verifier: string;
    destination: string;
    agentId: string;
    topic?: { id: string; parentChatId: string };
  }): "unauthorized" | "denied" | "conflict" | Readonly<object>;
  isCurrent(scope: Readonly<object>): boolean;
};
export type ChannelStore = {
  transaction<T>(
    callback: (tx: ChannelTransaction) => T,
    ...sync: T extends PromiseLike<unknown> ? [never] : []
  ): T;
};
function isChannelTransaction(
  tx: RegistryTransaction,
): tx is RegistryTransaction & ChannelTransaction {
  return (
    "initializeChannels" in tx &&
    typeof tx.initializeChannels === "function" &&
    "listChannels" in tx &&
    typeof tx.listChannels === "function" &&
    "createChannel" in tx &&
    typeof tx.createChannel === "function" &&
    "setChannelState" in tx &&
    typeof tx.setChannelState === "function" &&
    "rotateChannelCredential" in tx &&
    typeof tx.rotateChannelCredential === "function" &&
    "createChat" in tx &&
    typeof tx.createChat === "function" &&
    "replaceChatGrants" in tx &&
    typeof tx.replaceChatGrants === "function" &&
    "pageChats" in tx &&
    typeof tx.pageChats === "function" &&
    "checkChannelAccess" in tx &&
    typeof tx.checkChannelAccess === "function" &&
    "isCurrent" in tx &&
    typeof tx.isCurrent === "function"
  );
}
export function channelStoreFrom(store: RegistryStore): ChannelStore {
  return {
    transaction<T>(
      callback: (tx: ChannelTransaction) => T,
      ..._sync: T extends PromiseLike<unknown> ? [never] : []
    ): T {
      return store.transaction(
        (tx): T => {
          if (!isChannelTransaction(tx)) throw new Error("Channel storage unavailable");
          return callback(tx);
        },
        ..._sync,
      );
    },
  };
}
