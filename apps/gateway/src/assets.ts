import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
};

export async function asset(path: string, res: ServerResponse) {
  const file = path === "/docs" ? "docs.html" : path === "/" ? "index.html" : path;
  const type = types[extname(file)];
  if (!type || (file !== "docs.html" && file !== "index.html" && !/^\/assets\/[\w.-]+$/.test(file)))
    return false;
  try {
    const data = await readFile(join(import.meta.dirname, "client", file));
    res.writeHead(200, { "Content-Type": type }).end(data);
    return true;
  } catch {
    return false;
  }
}
