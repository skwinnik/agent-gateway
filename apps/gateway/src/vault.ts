import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  fstatSync,
  fsyncSync,
} from "node:fs";
import { HistoryError } from "./history";
export class Vault {
  private memory?: Buffer;
  constructor(
    private path: string | null,
    private failure:
      | "telegram_key_unavailable"
      | "mcp_key_unavailable"
      | "provider_key_unavailable" = "telegram_key_unavailable",
  ) {}
  private key(create: boolean) {
    if (this.path === null) return (this.memory ??= randomBytes(32));
    const { O_NOFOLLOW, O_RDONLY, O_CREAT, O_EXCL, O_RDWR, O_NONBLOCK } = constants;
    let fd: number | undefined;
    try {
      try {
        fd = openSync(this.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
      } catch (error) {
        if (!create || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        fd = openSync(this.path, O_CREAT | O_EXCL | O_RDWR | O_NOFOLLOW, 0o600);
        const key = randomBytes(32);
        writeFileSync(fd, key);
        fsyncSync(fd);
        return key;
      }
      const stat = fstatSync(fd);
      if (
        !stat.isFile() ||
        stat.size !== 32 ||
        stat.nlink !== 1 ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o777) !== 0o600
      )
        throw new Error();
      return readFileSync(fd);
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  seal(token: string, binding: string, create = true) {
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", this.key(create), iv);
      cipher.setAAD(Buffer.from(binding));
      return Buffer.concat([
        iv,
        cipher.update(token),
        cipher.final(),
        cipher.getAuthTag(),
      ]).toString("base64");
    } catch {
      throw new HistoryError(this.failure);
    }
  }
  open(secret: string, binding: string) {
    try {
      const data = Buffer.from(secret, "base64");
      const cipher = createDecipheriv("aes-256-gcm", this.key(false), data.subarray(0, 12));
      cipher.setAAD(Buffer.from(binding));
      cipher.setAuthTag(data.subarray(-16));
      return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString();
    } catch {
      throw new HistoryError(this.failure);
    }
  }
}
