export type StorageRole = "gateway" | "agent-host" | "telegram";

export type StorageMetadata = Readonly<{
  role: StorageRole;
  schemaVersion: 1 | 2 | 3 | 4;
  identity: string;
  generation: number;
  journalMode: "wal";
}>;

export type FileIdentity = Readonly<{
  dev: bigint;
  ino: bigint;
  size: bigint;
  blocks: bigint;
  mtime: bigint;
  ctime: bigint;
}>;

export type Inventory = (FileIdentity | null)[];
