import { z } from "zod";
import {
  RuntimeError,
  settings,
  type Definition,
  type RegistryChoice,
} from "@agent-gateway/protocol";
import { executable } from "./discovery";
import { download } from "./download";
import { fingerprint, uniqueJson } from "./store";

const registryURL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const text = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const runner = z.object({ package: text, ...settings });
const binary = z.object({
  archive: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  cmd: text,
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional(),
  ...settings,
});
export type Asset = z.infer<typeof binary>;
const registry = z.object({
  version: z.string().regex(/^1\.\d+\.\d+$/),
  agents: z.array(
    z.object({
      id: text,
      name: text,
      version: text.regex(/^\d+\.\d+\.\d+$/),
      distribution: z.object({
        npx: runner.optional(),
        uvx: runner.optional(),
        binary: z.record(z.string(), binary).optional(),
      }),
    }),
  ),
});

export function hostTarget(
  platform: string = process.platform,
  cpu: string = process.arch,
  musl?: boolean,
) {
  if (cpu !== "arm64" && cpu !== "x64") return "unsupported";
  const target = platform + "-" + (cpu === "arm64" ? "aarch64" : "x86_64");
  if (platform === "darwin") return target;
  if (platform !== "linux") return "unsupported";
  const isMusl =
    musl ?? !("glibcVersionRuntime" in (process.report.getReport() as { header: object }).header);
  return target + (isMusl ? "-musl" : "");
}

export function pinned(tool: "npx" | "uvx", spec: string, version: string) {
  const match =
    tool === "npx"
      ? /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:@(\d+\.\d+\.\d+(?:-[\w.-]+)?))?$/.exec(spec)
      : /^[a-zA-Z0-9][\w.-]*(?:(?:==|@)(\d+(?:\.\d+)+(?:[a-z]+\d+)?))?$/.exec(spec);
  if (!match) return;
  if (match[1]) return spec.replace("==", "@");
  if (/^\d+\.\d+\.\d+$/.test(version)) return spec + "@" + version;
}

type Source = NonNullable<Definition["source"]>;
type Option = { choice: RegistryChoice; launch?: Definition; asset?: Asset };

export async function catalog(dirs: string[], signal: AbortSignal, target = hostTarget()) {
  try {
    const data = await download(
      registryURL,
      AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      4 * 1024 * 1024,
    );
    const { agents } = registry.parse(
      uniqueJson(new TextDecoder("utf8", { fatal: true }).decode(data)),
    );
    const ids = new Set<string>();
    const entries: Option[] = [];
    const tools = { npx: executable("npx", dirs), uvx: executable("uvx", dirs) };
    for (const { id: registryId, name, version, distribution } of agents) {
      if (ids.has(registryId)) throw Error();
      ids.add(registryId);
      const base = { registryId, version };
      for (const tool of ["npx", "uvx"] as const) {
        const dist = distribution[tool];
        if (!dist) continue;
        const source = { ...base, distribution: tool };
        const command = tools[tool];
        const spec = pinned(tool, dist.package, version);
        const reason = !spec
          ? "Unsupported package reference"
          : !command
            ? "Requires " + tool
            : undefined;
        const launch =
          command && spec
            ? {
                command,
                args: [...(tool === "npx" ? ["-y"] : []), spec, ...(dist.args ?? [])],
                env: dist.env,
                source,
              }
            : undefined;
        const hash = fingerprint(JSON.stringify([source, dist, command, spec]));
        entries.push({
          choice: { ...source, name, reference: spec ?? dist.package, reason, fingerprint: hash },
          launch,
        });
      }
      if (distribution.binary) {
        const asset = distribution.binary[target];
        const source = { ...base, distribution: "binary" as const };
        const reason = !asset
          ? "No build for " + target
          : !/^https:\/\//i.test(asset.archive) ||
              !URL.canParse(asset.archive) ||
              /\.(dmg|pkg|deb|rpm|msi|appimage)$/i.test(new URL(asset.archive).pathname)
            ? "Unsupported binary source"
            : undefined;
        const hash = fingerprint(JSON.stringify([source, target, asset]));
        entries.push({
          choice: {
            ...source,
            name,
            reference: asset?.archive ?? target,
            target,
            sha256: asset?.sha256,
            reason,
            fingerprint: hash,
          },
          asset,
        });
      }
      if (!distribution.binary && !distribution.uvx && !distribution.npx) throw Error();
    }
    return entries;
  } catch {
    throw new RuntimeError("registry_unavailable");
  }
}

export async function selectRegistry(
  dirs: string[],
  signal: AbortSignal,
  selection: Source & { fingerprint: string },
) {
  const option = (await catalog(dirs, signal)).find(
    ({ choice: c }) =>
      c.registryId === selection.registryId &&
      c.version === selection.version &&
      c.distribution === selection.distribution &&
      c.fingerprint === selection.fingerprint,
  );
  if (!option) throw new RuntimeError("selection_changed");
  if (option.choice.reason) throw new RuntimeError("unsupported_distribution");
  return option;
}
