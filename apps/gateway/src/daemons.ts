import { daemonId } from "@agent-gateway/protocol";
import { z } from "zod";
import { version } from "../package.json";
import { creation, mode, type Created, type Daemon } from "./contract";
import type { RecordInfo, Store } from "./store";

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export type Registration = { assistants?: boolean; os: "darwin" | "linux"; version: string };
export type Lookup = (id: string) => Registration | undefined;

export class Daemons {
  onChange?: () => void;
  localCertificate?: string;

  constructor(
    private store: Store,
    private url: string,
    readonly registration: Lookup,
    private localDaemon?: string,
    readonly worktree?: string,
  ) {}

  private launcher() {
    if (this.localDaemon) return `node ${quote(this.localDaemon)}`;
    const pkg = `@skwinnik/agent-gateway-daemon@${version}`;
    // Let older daemons use the local certificate without granting npm extra trust.
    return this.localCertificate
      ? `npx -y --package=${pkg} -- /usr/bin/env NODE_EXTRA_CA_CERTS="$HOME/.agent-gateway-server/${this.localCertificate}" agent-gateway-daemon`
      : `npx -y ${pkg}`;
  }

  private command(launch: "run" | "setup", token: string, id: string) {
    if (this.worktree)
      return `pnpm --silent --dir ${quote(this.worktree)} dev:daemon --url ${quote(this.url)} --token ${quote(token)} --id ${quote(id)}`;
    return `${this.launcher()} ${launch} --url ${quote(this.url)} --token ${quote(token)}`;
  }

  create(input: unknown): Created {
    const { name, mode } = creation.parse(input);
    if (this.worktree) z.literal("run").parse(mode);
    const { daemonId, token, expires } = this.store.create(name);
    this.onChange?.();
    return {
      daemonId,
      name,
      state: "pending",
      command: this.command(mode, token, daemonId),
      expiresAt: new Date(expires).toISOString(),
    };
  }

  defaultDaemon() {
    return this.store.defaultDaemon();
  }

  provisionDefault() {
    const result = this.store.provisionDefault();
    if (result.token) this.onChange?.();
    return result;
  }

  private view({ daemonId, name, firstRegistration }: RecordInfo): Daemon {
    const live = this.registration(daemonId);
    return {
      daemonId,
      name,
      state: live ? "online" : firstRegistration === null ? "pending" : "offline",
      os: live?.os ?? null,
      version: live?.version ?? null,
    };
  }

  list() {
    return { daemons: this.store.records().map((record) => this.view(record)) };
  }

  detail(target: string) {
    return this.view(this.store.record(daemonId.parse(target)));
  }

  reconnect(target: string, launch: string) {
    const selected = this.worktree ? z.literal("run").parse(launch) : mode.parse(launch);
    const info = this.detail(target);
    return {
      ...info,
      command: this.command(selected, this.store.issue(info.daemonId), info.daemonId),
    };
  }

  revoke(target: string) {
    this.store.revoke(daemonId.parse(target));
    return this.detail(target);
  }

  delete(target: string) {
    this.store.delete(daemonId.parse(target));
    this.onChange?.();
  }
}
