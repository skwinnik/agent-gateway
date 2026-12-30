import { expect, test } from "vite-plus/test";
import { source } from "./merge.ts";

test.each(["parent", "merge"])("requires every release file at the %s revision", (ref) => {
  const files: Record<string, string> = {
    ".release-please-manifest.json": '{".":"0.1.0"}',
    "apps/daemon/package.json": '{"version":"0.1.0"}',
    "apps/gateway/package.json": '{"version":"0.1.0"}',
    "version.txt": "0.1.0",
    "CHANGELOG.md": "## 0.1.0\n\nNotes",
  };
  const read = () =>
    source(ref, (command, path) => {
      expect(command).toBe("show");
      expect(path.startsWith(ref + ":")).toBe(true);
      const content = files[path.slice(ref.length + 1)];
      if (!content) throw Error("Missing " + path);
      return content;
    });
  expect(read().record).toBe("0.1.0");
  for (const [file, content] of Object.entries(files)) {
    delete files[file];
    expect(read).toThrow("Missing " + ref + ":" + file);
    files[file] = content;
  }
  for (const manifest of ["{}", '{".":"0.1.0","extra":"0.1.0"}']) {
    files[".release-please-manifest.json"] = manifest;
    expect(read).toThrow("Expected one root release record");
  }
});
