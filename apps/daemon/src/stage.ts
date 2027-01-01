import {
  copyFileSync,
  mkdirSync,
  renameSync,
  chmodSync,
  rmSync,
  constants,
  lstatSync,
  readFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { daemonId } from "@agent-gateway/protocol";
import { privatePath, type Host } from "./local";

const files = [
  "index.mjs",
  ...["index.mjs", "LICENSE", "LICENSE.pi", "NOTICE", "package.json", "THIRD-PARTY"].map(
    (file) => "runtimes/pi/" + file,
  ),
];

export function distribution(host: Host, installation: string) {
  return join(host.releases, daemonId.parse(installation));
}

function matches(host: Host, source: string, dest: string) {
  for (const dir of [
    dirname(host.releases),
    host.releases,
    dest,
    join(dest, "runtimes"),
    join(dest, "runtimes/pi"),
  ])
    if (!privatePath(host, dir, true)) return false;
  return files.every((file) => {
    const from = join(dirname(source), file),
      to = join(dest, file);
    const info = lstatSync(from);
    return (
      info.isFile() &&
      info.size > 0 &&
      privatePath(host, to) &&
      readFileSync(from).equals(readFileSync(to))
    );
  });
}

export function currentDistribution(host: Host, source: string, installation?: string) {
  try {
    return !!installation && matches(host, source, distribution(host, installation));
  } catch {
    return false;
  }
}

// Each service definition refers to an immutable tree by installation ID.
// A failed copy cannot change the path used by the running service.
export function stage(host: Host, source: string, installation: string) {
  const dest = distribution(host, installation);
  for (const path of [dirname(host.releases), host.releases]) {
    if (!privatePath(host, path, true)) mkdirSync(path, { mode: 0o700 });
  }
  const temp = join(host.releases, "." + randomUUID());
  mkdirSync(temp, { mode: 0o700 });
  try {
    mkdirSync(join(temp, "runtimes/pi"), { recursive: true, mode: 0o700 });
    for (const file of files) {
      const path = join(temp, file);
      copyFileSync(join(dirname(source), file), path, constants.COPYFILE_EXCL);
      chmodSync(path, file === "index.mjs" ? 0o700 : 0o600);
    }
    if (!matches(host, source, temp)) throw Error("Incomplete service distribution");
    renameSync(temp, dest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
