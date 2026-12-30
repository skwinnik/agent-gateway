import { afterEach, expect, test, vi } from "vite-plus/test";
import { apps, type App, type Manifest } from "./artifacts.ts";
import { promote } from "./promote.ts";
import { fixedTag, TemporaryNpmError, upload, type Registries } from "./registry.ts";

afterEach(() => {
  vi.useRealTimers();
});

function release(n: number, version = "0.2.1-canary." + n): Manifest {
  const sha = String(n).repeat(40);
  return {
    sha,
    version,
    channel: version.includes("-") ? "canary" : "stable",
    daemon: { digest: "daemon" + n, integrity: "daemon" + n },
    gateway: { digest: "gateway" + n, integrity: "gateway" + n },
  };
}

function fixture() {
  const meta = () => ({ versions: {}, "dist-tags": {} });
  const packages: Record<App, Awaited<ReturnType<Registries["metadata"]>>> = {
    daemon: meta(),
    gateway: meta(),
  };
  const images = new Map<string, Manifest>();
  function client(m: Manifest): Registries {
    return {
      async metadata(app) {
        return packages[app];
      },
      tags(app) {
        return packages[app]["dist-tags"];
      },
      digest(app, tag) {
        return images.get(app + ":" + tag)?.[app].digest;
      },
      labels(app, tag) {
        return images.get(app + ":" + tag)!;
      },
      copy(app, tag) {
        images.set(app + ":" + tag, m);
      },
      upload(app, channel) {
        packages[app].versions[m.version] = {
          agentGatewayCommit: m.sha,
          dist: { integrity: m[app].integrity },
        };
        packages[app]["dist-tags"]["staging-" + channel] = m.version;
      },
      tag(app, tag, version) {
        packages[app]["dist-tags"][tag] = version;
      },
    };
  }
  return { packages, images, client };
}

test("first canary has no latest, retries skip fixed uploads and older completions keep newer tags", async () => {
  const { client, packages, images } = fixture();
  const newer = release(2);
  const older = release(1);
  const r = client(newer);
  await upload(newer, r);
  expect(packages.daemon["dist-tags"]).toEqual({ "staging-canary": newer.version });
  await promote(newer, r);
  const fail = vi.fn(() => {
    throw Error("unexpected write");
  });
  await upload(newer, { ...r, upload: fail, copy: fail });
  expect(fail).not.toHaveBeenCalled();
  await upload(older, client(older));
  expect(await promote(older, client(older), (a, b) => a < b)).toBe(false);
  for (const app of apps) {
    expect(packages[app]["dist-tags"]).toEqual({
      canary: newer.version,
      "staging-canary": older.version,
    });
    expect(images.get(app + ":canary")).toBe(newer);
    expect(images.get(app + ":" + fixedTag(older))).toBe(older);
    expect(images.has(app + ":latest")).toBe(false);
  }
});

test("retries ignore missing, stale and legacy staging tags", async () => {
  const { client, packages } = fixture();
  const m = release(2);
  const r = client(m);
  await upload(m, r);
  const legacy = "staging-" + m.sha;
  packages.daemon["dist-tags"] = { [legacy]: "0.1.0" };
  packages.gateway["dist-tags"]["staging-canary"] = "0.2.1-canary.3";
  const write = vi.fn();
  await upload(m, { ...r, upload: write, copy: write });
  expect(write).not.toHaveBeenCalled();
  expect(await promote(m, r)).toBe(true);
  expect(packages.daemon["dist-tags"]).toEqual({ [legacy]: "0.1.0", canary: m.version });
  expect(packages.gateway["dist-tags"]).toEqual({
    "staging-canary": "0.2.1-canary.3",
    canary: m.version,
  });
});

test("stable recovery repairs interrupted promotion without moving canary", async () => {
  const { client, packages, images } = fixture();
  const canary = release(1);
  await upload(canary, client(canary));
  await promote(canary, client(canary));
  const stable = release(2, "0.2.3");
  const r = client(stable);
  await upload(stable, r);
  await expect(
    promote(stable, {
      ...r,
      copy() {
        throw Error("interrupted");
      },
    }),
  ).rejects.toThrow("Incomplete promotion. Updated npm daemon@latest");
  expect(await promote(stable, r)).toBe(true);
  for (const app of apps) {
    expect(packages[app]["dist-tags"]).toEqual({
      latest: stable.version,
      canary: canary.version,
      "staging-stable": stable.version,
      "staging-canary": canary.version,
    });
    expect(images.get(app + ":canary")).toBe(canary);
    for (const tag of ["0.2.3", "0.2", "latest"]) expect(images.get(app + ":" + tag)).toBe(stable);
    expect(images.has(app + ":0")).toBe(false);
  }
});

test("canary accepts tag writes before public metadata is visible", async () => {
  const { client, packages, images } = fixture();
  const m = release(2);
  const r = client(m);
  await upload(m, r);
  const read = vi.spyOn(r, "metadata");
  r.tags = () => ({});
  expect(await promote(m, r)).toBe(true);
  expect(read).not.toHaveBeenCalled();
  for (const app of apps) {
    expect(packages[app]["dist-tags"].canary).toBe(m.version);
    expect(images.get(app + ":canary")).toBe(m);
  }
});

test("a registry assigning latest to a first canary stops promotion", async () => {
  const { client, packages, images } = fixture();
  const m = release(1, "0.1.1-canary.2");
  const r = client(m);
  await upload(m, r);
  packages.daemon["dist-tags"].latest = m.version;
  await expect(promote(m, r)).rejects.toThrow("Unexpected cross-channel npm tag");
  expect(images.has("daemon:canary")).toBe(false);
  expect(packages.gateway["dist-tags"].canary).toBeUndefined();
});

test("both latest tags and matching packages must be visible in the same round", async () => {
  vi.useFakeTimers();
  const { client, packages } = fixture();
  const m = release(3, "0.2.3");
  const r = client(m);
  await upload(m, r);
  const read = vi
    .spyOn(r, "metadata")
    .mockResolvedValueOnce(packages.daemon)
    .mockRejectedValueOnce(new TemporaryNpmError("gateway (503)"))
    .mockResolvedValueOnce({ versions: {}, "dist-tags": { latest: m.version } })
    .mockResolvedValueOnce(packages.gateway);
  const result = promote(m, r);
  await vi.advanceTimersByTimeAsync(19_999);
  expect(read).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(1);
  expect(await result).toBe(true);
  expect(read).toHaveBeenCalledTimes(6);
});

test.each(["source", "integrity", "cross-channel", "permanent error"])(
  "stable confirmation fails immediately on %s",
  async (problem) => {
    vi.useFakeTimers();
    const { client, packages } = fixture();
    const m = release(2, "0.2.3");
    const r = client(m);
    await upload(m, r);
    const observed = structuredClone(packages.gateway);
    const pkg = observed.versions[m.version];
    observed["dist-tags"].latest = m.version;
    if (problem === "source") pkg.agentGatewayCommit = "a".repeat(40);
    if (problem === "integrity") pkg.dist.integrity = m.daemon.integrity;
    if (problem === "cross-channel") observed["dist-tags"].canary = m.version;
    r.metadata = async (app) => {
      if (app === "daemon") return packages.daemon;
      if (problem === "permanent error") throw Error("gateway (403)");
      return observed;
    };
    await expect(promote(m, r)).rejects.toThrow(
      /Incomplete promotion.*(Conflicting|cross-channel|403)/,
    );
    expect(vi.getTimerCount()).toBe(0);
  },
);

test("superseded stable builds skip confirmation and keep the newer release", async () => {
  const { client } = fixture();
  const newer = release(3, "0.2.3");
  const older = release(2, "0.2.2");
  await upload(newer, client(newer));
  await promote(newer, client(newer));
  const r = client(older);
  await upload(older, r);
  const read = vi.spyOn(r, "metadata");
  const write = vi.fn();
  expect(await promote(older, { ...r, copy: write, tag: write }, (a, b) => a < b)).toBe(false);
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).not.toHaveBeenCalled();
});

test("one five-minute deadline covers both packages and retry only reads matching targets", async () => {
  vi.useFakeTimers();
  const { client, packages } = fixture();
  const m = release(4, "0.2.4");
  const r = client(m);
  await upload(m, r);
  const tag = vi.spyOn(r, "tag");
  const copy = vi.spyOn(r, "copy");
  const publish = vi.spyOn(r, "upload");
  const stale = { ...packages.gateway, "dist-tags": { latest: "0.2.3" } };
  const read = vi
    .spyOn(r, "metadata")
    .mockImplementation(async (app) => (app === "gateway" ? stale : packages.daemon));
  const failure = expect(promote(m, r)).rejects.toThrow(
    /Updated npm daemon@latest.*Docker gateway:latest.*Timed out confirming npm latest for 0\.2\.4: gateway \(latest=0\.2\.3\)/,
  );
  await vi.advanceTimersByTimeAsync(299_999);
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  await failure;
  expect(read).toHaveBeenCalledTimes(60);
  expect(vi.getTimerCount()).toBe(0);

  read.mockReset();
  await upload(m, r);
  expect(await promote(m, r)).toBe(true);
  expect(read.mock.calls.map(([app]) => app)).toEqual([...apps, ...apps]);
  expect(publish).not.toHaveBeenCalled();
  expect(tag).toHaveBeenCalledTimes(2);
  expect(copy).toHaveBeenCalledTimes(4);
});

test("unrelated provenance and conflicts block promotion", async () => {
  const { client, images } = fixture();
  const older = release(1);
  const newer = release(2);
  await upload(older, client(older));
  await promote(older, client(older));
  await upload(newer, client(newer));
  await expect(promote(newer, client(newer), () => false)).rejects.toThrow("Unknown history");
  images.set("gateway:" + fixedTag(newer), older);
  await expect(upload(newer, client(newer))).rejects.toThrow("Conflicting content");
  expect(images.get("daemon:canary")).toBe(older);
});
