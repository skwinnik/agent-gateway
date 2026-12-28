import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite-plus";

export interface GatewayResource {
  readonly body: string;
  readonly contentType: string;
}

export interface GatewayResources {
  readonly "/": GatewayResource;
  readonly "/assets/admin.css": GatewayResource;
  readonly "/assets/admin.js": GatewayResource;
  readonly "/assets/gate.svg": GatewayResource;
}

const source = fileURLToPath(new URL("../src/", import.meta.url));

function artifact(result: Awaited<ReturnType<typeof build>>, name: string): string {
  if (!result || typeof result !== "object" || Array.isArray(result) || !("output" in result)) {
    throw new Error("Expected one build output");
  }
  const found = result.output.filter((item) => item.fileName === name);
  if (found.length !== 1) throw new Error(`Missing or duplicate build resource: ${name}`);
  const item = found[0];
  if (!item) throw new Error(`Missing resource: ${name}`);
  return item.type === "chunk"
    ? item.code
    : typeof item.source === "string"
      ? item.source
      : new TextDecoder().decode(item.source);
}

async function license(name: string): Promise<string> {
  const file =
    name === "scheduler"
      ? pathToFileURL(
          createRequire(import.meta.resolve("react-dom/package.json")).resolve(
            "scheduler/package.json",
          ),
        ).href
      : import.meta.resolve(`${name}/package.json`);
  return await readFile(new URL("LICENSE", file), "utf8");
}

export async function buildGatewayResources(): Promise<GatewayResources> {
  const client = await build({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    root: source,
    mode: "production",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      minify: true,
      cssCodeSplit: false,
      rollupOptions: {
        input: join(source, "gateway-entry.tsx"),
        output: {
          entryFileNames: "admin.js",
          assetFileNames: "admin.css",
          codeSplitting: false,
        },
      },
    },
  });
  if (
    !client ||
    typeof client !== "object" ||
    Array.isArray(client) ||
    !("output" in client) ||
    client.output.length !== 2 ||
    client.output.some(
      (item) =>
        (item.fileName !== "admin.js" || item.type !== "chunk") &&
        (item.fileName !== "admin.css" || item.type !== "asset"),
    )
  ) {
    throw new Error("Unexpected protected client output");
  }
  const ssr = await build({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    root: source,
    mode: "production",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    oxc: { jsx: { runtime: "automatic", development: false } },
    ssr: { noExternal: true },
    build: {
      ssr: join(source, "gateway-ssr.tsx"),
      write: false,
      minify: false,
      rollupOptions: { output: { codeSplitting: false } },
    },
  });
  if (
    !ssr ||
    typeof ssr !== "object" ||
    Array.isArray(ssr) ||
    !("output" in ssr) ||
    ssr.output.length !== 1 ||
    ssr.output[0]?.type !== "chunk" ||
    ssr.output[0].fileName !== "gateway-ssr.js"
  )
    throw new Error("Unexpected protected renderer output");
  const directory = await mkdtemp(join(tmpdir(), "gateway-ui-build-"));
  try {
    const entry = join(directory, "render.mjs");
    await writeFile(entry, artifact(ssr, "gateway-ssr.js"));
    const renderer: unknown = await import(pathToFileURL(entry).href);
    if (
      renderer === null ||
      typeof renderer !== "object" ||
      !("renderInitial" in renderer) ||
      typeof renderer.renderInitial !== "function"
    ) {
      throw new Error("Invalid protected renderer");
    }
    const markup: unknown = renderer.renderInitial();
    if (typeof markup !== "string") throw new Error("Invalid protected markup");
    const shell = await readFile(join(source, "gateway-shell.html"), "utf8");
    if (shell.split("<!-- APP -->").length !== 2) throw new Error("Invalid protected shell");
    const js = artifact(client, "admin.js");
    const notices = await Promise.all(
      ["react", "react-dom", "scheduler"].map(
        async (name) => `/* ${name} LICENSE\n${await license(name)}\n*/`,
      ),
    );
    return Object.freeze({
      "/": Object.freeze({
        body: shell.replace("<!-- APP -->", markup),
        contentType: "text/html; charset=utf-8",
      }),
      "/assets/admin.css": Object.freeze({
        body: artifact(client, "admin.css"),
        contentType: "text/css; charset=utf-8",
      }),
      "/assets/admin.js": Object.freeze({
        body: `${js}\n${notices.join("\n")}`,
        contentType: "text/javascript; charset=utf-8",
      }),
      "/assets/gate.svg": Object.freeze({
        body: await readFile(join(source, "gate.svg"), "utf8"),
        contentType: "image/svg+xml",
      }),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
