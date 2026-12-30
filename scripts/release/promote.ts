import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { gt, valid } from "semver";
import { apps, type Manifest } from "./artifacts.ts";
import { initialCanary, stagingTag, type Registries } from "./registry.ts";

function ancestor(older: string, newer: string) {
  const result = spawnSync("git", ["merge-base", "--is-ancestor", older, newer]);
  assert(
    result.status === 0 || result.status === 1,
    `Cannot check ancestry of ${older} and ${newer}`,
  );
  return result.status === 0;
}

export async function promote(m: Manifest, r: Registries, isAncestor = ancestor) {
  const stable = m.channel === "stable";
  const alias = stable ? "latest" : "canary";
  const tags = stable ? [m.version.split(".").slice(0, 2).join("."), alias] : [alias];
  const moves: { label: string; write: () => void }[] = [];
  let superseded = false;

  function compare(target: { sha: string; version: string }, label: string) {
    const { sha, version } = target;
    assert(
      /^[a-f0-9]{40}$/.test(sha) &&
        valid(version) &&
        (stable ? /^\d+\.\d+\.\d+$/ : /-canary\.\d+$/).test(version),
      "Unknown source for " + label,
    );
    assert(sha !== m.sha && version !== m.version, "Conflicting target for " + label);
    if (isAncestor(m.sha, sha)) {
      assert(!stable || gt(version, m.version), "Inconsistent stable history at " + label);
      superseded = true;
    } else
      assert(
        isAncestor(sha, m.sha) && (!stable || gt(m.version, version)),
        `Unknown history at ${label} (${sha})`,
      );
  }

  // Decide across every alias before moving even the first one.
  for (const app of apps) {
    const npmTags = r.tags(app);
    if (npmTags[stable ? "canary" : "latest"] === m.version && !initialCanary(m.version))
      throw Error(`Unexpected cross-channel npm tag: ${app}@${m.version}`);
    const current = npmTags[alias];
    if (current !== m.version) {
      const label = `npm ${app}@${alias}`;
      if (current) {
        const { versions } = await r.metadata(app);
        const sha = versions[current]?.agentGatewayCommit;
        // npm assigned latest to the first canary before we had a stable version.
        if (stable && m.version === "0.1.0" && initialCanary(current)) {
          assert(
            /^[a-f0-9]{40}$/.test(sha) && sha !== m.sha && isAncestor(sha, m.sha),
            "Unknown canary source for " + label,
          );
        } else compare({ sha, version: current }, label);
      }
      moves.push({ label, write: () => r.tag(app, alias, m.version) });
    }
    for (const tag of tags) {
      const digest = r.digest(app, tag);
      if (digest === m[app].digest) continue;
      const label = `Docker ${app}:${tag}`;
      if (digest) {
        const target = r.labels(app, tag);
        compare(target, label);
        if (tag !== alias)
          assert(target.version.startsWith(tag + "."), "Invalid minor tag " + label);
        const fixed = stable ? target.version : "sha-" + target.sha;
        assert.equal(r.digest(app, fixed), digest, "Unverified fixed target for " + label);
      }
      moves.push({ label, write: () => r.copy(app, tag) });
    }
  }
  const completed: string[] = [];
  try {
    if (superseded)
      console.log("Newer publication already selected. Keeping fixed artifacts only.");
    else {
      for (const move of moves) {
        move.write();
        completed.push(move.label);
        console.log("Updated " + move.label);
      }
      for (const app of apps) {
        for (const tag of tags)
          assert.equal(r.digest(app, tag), m[app].digest, `Docker ${app}:${tag}`);
      }
    }
    for (const app of apps) {
      const tag = stagingTag(m);
      const npmTags = r.tags(app);
      if (!superseded) assert.equal(npmTags[alias], m.version, `npm ${app}@${alias}`);
      const value = npmTags[tag];
      if (value) {
        assert.equal(value, m.version, "Unexpected temporary tag target");
        r.tag(app, tag);
        assert(!r.tags(app)[tag], "Temporary tag remains on " + app);
      }
    }
  } catch (cause) {
    throw Error("Incomplete promotion. Updated " + (completed.join(", ") || "no confirmed tags"), {
      cause,
    });
  }
  return !superseded;
}
