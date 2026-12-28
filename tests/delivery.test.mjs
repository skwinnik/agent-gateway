import { afterEach, expect, test } from "vite-plus/test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const roots = [];
function scratch() {
  const root = mkdtempSync(join(tmpdir(), "delivery-test-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
const sha = "a".repeat(40);
const digest = `sha256:${"c".repeat(64)}`;
function block(name) {
  const text = readFileSync(".github/workflows/delivery.yml", "utf8");
  const value = text.split(`# BEGIN ${name}\n`)[1]?.split(`# END ${name}`)[0];
  if (!value) throw new Error(`Missing ${name}`);
  return value
    .split("\n")
    .map((line) => line.replace(/^          /, ""))
    .join("\n");
}
function shell(code, env = {}, cwd = scratch()) {
  return spawnSync("bash", ["-euo", "pipefail", "-c", code], {
    cwd,
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin", ...env },
  });
}
const binding = {
  EVENT: "push",
  REF: "refs/heads/main",
  RESULT: "success",
  SOURCE: sha,
  EXPECTED_SOURCE: sha,
  RUN: "123",
  EXPECTED_RUN: "123",
  ATTEMPT: "1",
  EXPECTED_ATTEMPT: "1",
  ARTIFACT: "456",
  CHECKSUM: "d".repeat(64),
  MANIFEST: digest,
};
test("current successful producer passes", () =>
  expect(shell(block("BINDING"), binding).status).toBe(0));
test.each([
  { EVENT: "pull_request" },
  { REF: "refs/heads/topic" },
  { RESULT: "failure" },
  { RESULT: "skipped" },
  { RESULT: "" },
  { ARTIFACT: "" },
  { ARTIFACT: "1,2" },
  { SOURCE: "b".repeat(40) },
  { RUN: "122" },
  { ATTEMPT: "2" },
  { CHECKSUM: "" },
  { MANIFEST: "" },
])("rejects invalid producer binding %j", (change) => {
  expect(shell(block("BINDING"), { ...binding, ...change }).status).not.toBe(0);
});
function registryStub(root) {
  writeFileSync(
    join(root, "regctl"),
    `#!/bin/bash
set -eu
case "$1 $2" in
  'image import') test -f "$4" ;;
  'manifest head') printf '%s\\n' "$ACTUAL_DIGEST" ;;
  'registry login') cat >/dev/null ;;
  'tag ls') printf '%s\\n' "$TAGS" ;;
  'image copy') test "$3" = "ocidir://$RUNNER_TEMP/layout@$MANIFEST"; touch "$RUNNER_TEMP/copied" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
}
test.each(["matching", "checksum mismatch", "manifest mismatch"])(
  "archive verification: %s",
  (scenario) => {
    const root = scratch();
    registryStub(root);
    writeFileSync(join(root, "image.tar"), "synthetic archive");
    const checksum = createHash("sha256").update("synthetic archive").digest("hex");
    const result = shell(
      block("ARCHIVE"),
      {
        PATH: `${root}:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        MANIFEST: digest,
        ACTUAL_DIGEST: scenario === "manifest mismatch" ? `sha256:${"e".repeat(64)}` : digest,
        CHECKSUM: scenario === "checksum mismatch" ? "f".repeat(64) : checksum,
      },
      root,
    );
    expect(result.status === 0).toBe(scenario === "matching");
  },
);
const manifestBody = JSON.stringify({
  schemaVersion: 2,
  mediaType: "application/vnd.oci.image.manifest.v1+json",
  config: { mediaType: "application/vnd.oci.image.config.v1+json", digest, size: 12 },
  layers: [],
});
const nameUnknownCases = [
  .../** @type {Array<[string, unknown]>} */ ([
    ["without detail", undefined],
    ["null detail", null],
    ["string detail", "repository unavailable"],
    ["numeric detail", 7],
    ["boolean detail", false],
    ["empty object detail", {}],
    ["alternative object detail", { reason: "not created" }],
    ["array detail", ["not created", { reason: null }]],
    ["matching Name", { Name: "example/agent-gateway" }],
    ["matching array identity", [{ Name: "example/agent-gateway" }]],
  ]).map(([label, detail]) => ({
    label: `NAME_UNKNOWN ${label}`,
    success: true,
    status: 404,
    body: { errors: [{ code: "NAME_UNKNOWN", ...(detail === undefined ? {} : { detail }) }] },
  })),
  .../** @type {Array<[string, unknown]>} */ ([
    ["wrong Name", { Name: "other/agent-gateway" }],
    ["conflicting names", { name: "example/agent-gateway", Name: "other/agent-gateway" }],
    ["array identity", { name: ["example/agent-gateway"] }],
    ["object identity", { Name: { name: "example/agent-gateway" } }],
    ["null identity", { name: null }],
    ["nested array contradiction", [{ Name: "other/agent-gateway" }]],
    ["nested object contradiction", { context: { name: "other/agent-gateway" } }],
  ]).map(([label, detail]) => ({
    label: `NAME_UNKNOWN ${label}`,
    success: false,
    status: 404,
    body: { errors: [{ code: "NAME_UNKNOWN", detail }] },
  })),
  ...[200, 204, 301, 401, 403, 500, "404"].map((status) => ({
    label: `NAME_UNKNOWN status ${JSON.stringify(status)}`,
    success: false,
    status,
    body: { errors: [{ code: "NAME_UNKNOWN" }] },
  })),
  .../** @type {Array<[string, unknown]>} */ ([
    ["mixed errors without detail", { errors: [{ code: "NAME_UNKNOWN" }, { code: "DENIED" }] }],
    ["duplicate errors", { errors: [{ code: "NAME_UNKNOWN" }, { code: "NAME_UNKNOWN" }] }],
    ["empty errors", { errors: [] }],
    ["object errors", { errors: { code: "NAME_UNKNOWN" } }],
    ["null error", { errors: [null] }],
    ["missing code", { errors: [{}] }],
    ["wrong code type", { errors: [{ code: ["NAME_UNKNOWN"] }] }],
    [
      "contradictory error identity",
      { errors: [{ code: "NAME_UNKNOWN", Name: "other/agent-gateway" }] },
    ],
    ["ambiguous listing", { errors: [{ code: "NAME_UNKNOWN" }], tags: [] }],
  ]).map(([label, body]) => ({
    label: `NAME_UNKNOWN ${label}`,
    success: false,
    status: 404,
    body,
  })),
];
const publicationCases = [
  ...nameUnknownCases.map(({ label }) => label),
  "uncreated",
  "empty",
  "null tags",
  "other tags",
  "identical",
  "conflict",
  "unauthorized",
  "forbidden",
  "network",
  "server",
  "redirect",
  "unknown 404",
  "mixed errors",
  "wrong error name",
  "invalid json",
  "duplicate json",
  "wrong name",
  "missing tags",
  "bad tags",
  "bad tag",
  "duplicate tags",
  "pagination",
  "empty pagination",
  "bad status",
  "errors on success",
  "pull only",
  "push only",
  "no grants",
  "wrong grant",
  "bad jwt",
  "conflicting token",
  "token denied",
  "bad digest",
  "copy failure",
  "post-copy mismatch",
  "anonymous denied",
  "anonymous unavailable",
  "anonymous malformed",
  "anonymous mismatch",
  "digest denied",
  "digest mismatch",
  "identical anonymous denied",
  "invalid source",
  "invalid manifest",
  "invalid username",
  "http error uncreated",
  "ambiguous content type",
  "malformed status",
  "non-object json",
  "head unavailable",
  "termination",
  "checked malformed",
  "checked schema",
  "identical anonymous unavailable",
  "identical anonymous malformed",
  "identical anonymous mismatch",
  "identical digest denied",
  "identical digest mismatch",
];
test.each(publicationCases)("publication fails closed or verifies public bytes: %s", (scenario) => {
  const root = scratch();
  const code = block("PUBLISH").split("<<'PY'\n")[1]?.split("\nPY")[0];
  expect(code, "publisher must retain raw HTTP status and JSON").toBeTruthy();
  const harness = `
import base64, io, json, os, pathlib, signal, socket, subprocess, sys, urllib.request, urllib.error
socket.create_connection = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("network forbidden"))
from email.message import Message
root = pathlib.Path(os.environ["RUNNER_TEMP"])
scenario = os.environ["SCENARIO"]
repository = "example/agent-gateway"
tag = "sha-" + "a" * 40
expected = os.environ["MANIFEST"]
body = os.environ["BODY"].encode()
events = []
def record(value):
    events.append(value)
    (root / "events.json").write_text(json.dumps(events))
def require(value):
    if not value: raise RuntimeError("synthetic raw error example synthetic-secret")
def response(status, data, link=None):
    result = io.BytesIO(data if isinstance(data, bytes) else json.dumps(data).encode())
    result.status = status
    result.headers = Message()
    result.headers["Content-Type"] = "application/json"
    if scenario == "ambiguous content type": result.headers["Content-Type"] = "text/plain"
    if link is not None: result.headers["Link"] = link
    return result
class Opener:
    def open(self, request, timeout=None):
        url = urllib.parse.urlsplit(request.full_url)
        require(url.scheme == "https" and timeout is not None)
        if url.hostname == "auth.docker.io":
            record("token")
            require(url.path == "/token")
            require(urllib.parse.parse_qs(url.query) == {"service": ["registry.docker.io"], "scope": ["repository:" + repository + ":pull,push"]})
            require(request.get_header("Authorization") == "Basic " + base64.b64encode(b"example:synthetic-secret").decode())
            if scenario == "token denied": return response(401, {})
            actions = ["pull", "push"]
            if scenario == "pull only": actions = ["pull"]
            if scenario == "push only": actions = ["push"]
            grants = [{"type": "repository", "name": "wrong" if scenario == "wrong grant" else repository, "actions": actions}]
            if scenario == "no grants": grants = []
            payload = base64.urlsafe_b64encode(json.dumps({"access": grants}).encode()).decode().rstrip("=")
            token = "e30." + payload + ".c2ln"
            if scenario == "bad jwt": token = "invalid"
            data = {"token": token}
            if scenario == "conflicting token": data["access_token"] = "different"
            self.token = token
            return response(200, data)
        require(url.hostname == "registry-1.docker.io" and url.path == "/v2/" + repository + "/tags/list" and not url.query)
        require(request.get_header("Authorization") == "Bearer " + self.token)
        record("listing")
        if scenario.startswith("NAME_UNKNOWN "):
            fixture = json.loads(os.environ["ERROR_FIXTURE"])
            value = response(fixture["status"], fixture["body"])
            if fixture["status"] == 404:
                raise urllib.error.HTTPError(request.full_url, 404, "synthetic raw error", value.headers, value)
            return value
        if scenario == "network": raise OSError("synthetic-secret")
        if scenario == "http error uncreated":
            value = response(404, {"errors": [{"code": "NAME_UNKNOWN", "detail": {"name": repository}}]})
            raise urllib.error.HTTPError(request.full_url, 404, "synthetic raw error", value.headers, value)
        if scenario == "malformed status": return response("200", {"name": repository, "tags": []})
        if scenario == "non-object json": return response(200, [])
        statuses = {"unauthorized": 401, "forbidden": 403, "server": 500, "redirect": 302, "bad status": 204}
        if scenario in statuses: return response(statuses[scenario], {})
        if scenario in ["uncreated", "unknown 404", "mixed errors", "wrong error name"]:
            error = {"code": "NAME_UNKNOWN", "message": "synthetic raw error", "detail": {"name": repository}}
            if scenario == "unknown 404": error["code"] = "MANIFEST_UNKNOWN"
            if scenario == "wrong error name": error["detail"]["name"] = "wrong"
            errors = [error]
            if scenario == "mixed errors": errors.append({"code": "DENIED"})
            return response(404, {"errors": errors})
        if scenario == "invalid json": return response(200, b"not json")
        if scenario == "duplicate json": return response(200, b'{"name":"wrong","name":"example/agent-gateway","tags":[]}')
        data = {"name": repository, "tags": []}
        if scenario.startswith("identical") or scenario in ["conflict", "bad digest", "head unavailable"]: data["tags"] = [tag]
        if scenario == "null tags": data["tags"] = None
        if scenario == "other tags": data["tags"] = ["other"]
        if scenario == "wrong name": data["name"] = "wrong"
        if scenario == "missing tags": del data["tags"]
        if scenario == "bad tags": data["tags"] = "wrong"
        if scenario == "bad tag": data["tags"] = [1]
        if scenario == "duplicate tags": data["tags"] = ["other", "other"]
        if scenario == "errors on success": data["errors"] = []
        return response(200, data, "" if scenario == "empty pagination" else '<https://other.invalid/>; rel="next"' if scenario == "pagination" else None)
def opener(*handlers):
    require(any(isinstance(h, urllib.request.ProxyHandler) and h.proxies == {} for h in handlers))
    redirects = [h for h in handlers if isinstance(h, urllib.request.HTTPRedirectHandler)]
    require(len(redirects) == 1)
    try:
        redirected = redirects[0].redirect_request(urllib.request.Request("https://auth.docker.io/token"), None, 302, "redirect", {}, "https://other.invalid/")
        require(redirected is None)
    except (urllib.error.HTTPError, ValueError):
        pass
    return Opener()
urllib.request.build_opener = opener
# No test path can reach a real transport or executable.
urllib.request.urlopen = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("network forbidden"))
import shutil
shutil.which = lambda name: "/synthetic/regctl"
def run(args, **kwargs):
    require(args[0] == "/synthetic/regctl")
    require("synthetic-secret" not in " ".join(args))
    env = kwargs["env"]
    require(set(env) == {"PATH", "HOME", "DOCKER_CONFIG", "REGCTL_CONFIG"})
    require(env["PATH"] == "/usr/bin:/bin")
    docker = json.loads((pathlib.Path(env["DOCKER_CONFIG"]) / "config.json").read_text())
    require(json.loads(pathlib.Path(env["REGCTL_CONFIG"]).read_text()) == {})
    require(kwargs.get("check") and kwargs.get("stderr") == subprocess.DEVNULL)
    if args[1:3] == ["config", "set"]:
        require(args[3:] == ["--docker-cred=false", "--docker-cert=false", "--default-cred-helper="])
        require(docker == {"auths": {}})
        record("anonymous configured")
        return subprocess.CompletedProcess(args, 0, stdout=b"")
    if args[1:3] == ["manifest", "get"]:
        require("anonymous configured" in events)
        require(docker == {"auths": {}})
        require(args[4:] == ["--format", "raw-body"])
        ref = args[3]
        kind = "digest" if "@" in ref else "tag"
        require(ref == "docker.io/" + repository + ("@" + expected if kind == "digest" else ":" + tag))
        record("anonymous " + kind)
        if scenario in ["anonymous denied", "anonymous unavailable", "identical anonymous denied", "identical anonymous unavailable"] or (scenario in ["digest denied", "identical digest denied"] and kind == "digest"):
            raise RuntimeError("synthetic raw error example synthetic-secret")
        output = body
        if scenario in ["anonymous malformed", "identical anonymous malformed"]: output = b"not json"
        if scenario in ["anonymous mismatch", "identical anonymous mismatch"] or (scenario in ["digest mismatch", "identical digest mismatch"] and kind == "digest"): output += b" "
        return subprocess.CompletedProcess(args, 0, stdout=output)
    require(docker == {"auths": {"https://index.docker.io/v1/": {"auth": base64.b64encode(b"example:synthetic-secret").decode()}}})
    if args[1:3] == ["image", "copy"]:
        require(args[3:] == ["ocidir://" + str(root) + "/layout@" + expected, "docker.io/" + repository + ":" + tag])
        record("copy")
        if scenario == "copy failure": raise RuntimeError("synthetic-secret")
        if scenario == "termination": os.kill(os.getpid(), signal.SIGTERM)
        return subprocess.CompletedProcess(args, 0, stdout=b"")
    require(args[1:] == ["manifest", "head", "docker.io/" + repository + ":" + tag])
    record("head")
    if scenario == "head unavailable": raise RuntimeError("synthetic-secret")
    output = "invalid" if scenario == "bad digest" else "sha256:" + "f" * 64 if scenario in ["conflict", "post-copy mismatch"] else expected
    return subprocess.CompletedProcess(args, 0, stdout=(output + "\\n").encode())
subprocess.run = run
exec(compile(sys.stdin.read(), "publisher", "exec"))
`;
  const checkedBody =
    scenario === "checked malformed"
      ? "not json"
      : scenario === "checked schema"
        ? "{}"
        : manifestBody;
  const checkedDigest = `sha256:${createHash("sha256").update(checkedBody).digest("hex")}`;
  const result = spawnSync("python3", ["-c", harness], {
    input: code,
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      RUNNER_TEMP: root,
      SCENARIO: scenario,
      ERROR_FIXTURE: JSON.stringify(
        nameUnknownCases.find(({ label }) => label === scenario) ?? null,
      ),
      SOURCE: scenario === "invalid source" ? "bad" : sha,
      MANIFEST: scenario === "invalid manifest" ? "bad" : checkedDigest,
      DOCKERHUB_USERNAME: scenario === "invalid username" ? "bad/name" : "example",
      DOCKERHUB_TOKEN: "synthetic-secret",
      BODY: checkedBody,
      REGCTL_CONFIG: "inherited",
      DOCKER_CONFIG: "inherited",
      HOME: "inherited",
    },
  });
  const acceptedErrors = nameUnknownCases
    .filter(({ success }) => success)
    .map(({ label }) => label);
  const success = [
    ...acceptedErrors,
    "uncreated",
    "http error uncreated",
    "empty",
    "null tags",
    "other tags",
    "identical",
  ].includes(scenario);
  expect(result.status === 0, result.stderr).toBe(success);
  expect(result.stdout + result.stderr).toBe("");
  const files = readdirSync(root);
  expect(files.filter((name) => name !== "events.json")).toEqual([]);
  const events = files.includes("events.json")
    ? JSON.parse(readFileSync(join(root, "events.json")))
    : [];
  const copied = [
    ...acceptedErrors,
    "uncreated",
    "empty",
    "null tags",
    "other tags",
    "copy failure",
    "http error uncreated",
    "termination",
    "checked malformed",
    "checked schema",
    "post-copy mismatch",
    "anonymous denied",
    "anonymous unavailable",
    "anonymous malformed",
    "anonymous mismatch",
    "digest denied",
    "digest mismatch",
  ].includes(scenario);
  expect(events.includes("copy")).toBe(copied);
  if (success) expect(events.slice(-2)).toEqual(["anonymous tag", "anonymous digest"]);
});

test("publication serializes across commits without cancelling active publication", () => {
  const workflow = readFileSync(".github/workflows/delivery.yml", "utf8");
  const concurrency = workflow.split("    concurrency:\n")[1].split("    steps:")[0];
  expect(concurrency).toContain("group: publication-dockerhub-agent-gateway");
  expect(concurrency).not.toContain("${{");
  expect(concurrency).toContain("cancel-in-progress: false");
  expect(concurrency).not.toContain("queue:");
});
const packageCases = [
  "valid",
  "extra",
  "metadata",
  "duplicate",
  "link",
  "missing manifest",
  "missing bundle",
  "missing dependency",
  "wrong dependency",
  "missing storage",
  "wrong storage",
  "unrewritten storage",
  "hardlink",
  "unknown dependency",
  "unknown field",
  "unrewritten",
  "duplicate json",
  "numeric boolean",
  "missing admin-ui",
  "wrong admin-ui",
  "unrewritten admin-ui",
  "missing jose",
  "wrong jose",
  "range jose",
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "nested duplicate json",
  "string boolean",
  "array object",
  "object array",
  "null metadata",
  "duplicate bundle",
  "manifest link",
  "manifest hardlink",
  "source missing dependency",
  "source wrong dependency",
  "source missing storage",
  "source wrong storage",
  "source missing admin-ui",
  "source wrong admin-ui",
  "source missing jose",
  "source wrong jose",
  "source range jose",
  "source unknown dependency",
  "source dependencies",
  "source optionalDependencies",
  "source peerDependencies",
];
test.each(packageCases.flatMap((scenario) => [0, 1].map((optimized) => ({ scenario, optimized }))))(
  "packed package: $scenario (optimization $optimized)",
  ({ scenario, optimized }) => {
    const root = scratch();
    const archive = join(root, "gateway.tgz");
    const manifest = readFileSync("apps/gateway/package.json", "utf8");
    const shared = JSON.parse(readFileSync("packages/gateway-probes/package.json", "utf8"));
    const storage = JSON.parse(readFileSync("packages/process-storage/package.json", "utf8"));
    const admin = JSON.parse(readFileSync("packages/admin-ui/package.json", "utf8"));
    const dockerfile = readFileSync("apps/gateway/Dockerfile", "utf8");
    const fixture = spawnSync(
      "python3",
      [
        "-c",
        `
import copy, io, json, pathlib, sys, tarfile
source = json.loads(sys.argv[2])
scenario = sys.argv[3]
root = pathlib.Path(sys.argv[1]).parent
versions = dict(zip(('gateway-probes', 'process-storage', 'admin-ui'), sys.argv[4:7]))
fields = ('dependencies', 'optionalDependencies', 'peerDependencies')
source_case = scenario.removeprefix('source ')
if scenario.startswith('source '):
 for label, name in (('dependency', 'gateway-probes'), ('storage', 'process-storage'), ('admin-ui', 'admin-ui')):
  if source_case == 'missing ' + label: del source['devDependencies']['@agent-gateway/' + name]
  if source_case == 'wrong ' + label: source['devDependencies']['@agent-gateway/' + name] = '9.9.9'
 if source_case == 'missing jose': del source['devDependencies']['jose']
 if source_case == 'wrong jose': source['devDependencies']['jose'] = '6.3.0'
 if source_case == 'range jose': source['devDependencies']['jose'] = '^6.3.1'
 if source_case == 'unknown dependency': source['devDependencies']['@agent-gateway/unknown'] = '0.0.0'
 if source_case in fields: source[source_case] = {}
 (root / 'source.json').write_text(json.dumps(source))
manifest = copy.deepcopy(source)
for name, version in versions.items():
 key = '@agent-gateway/' + name
 if manifest['devDependencies'].get(key) == 'workspace:*': manifest['devDependencies'][key] = version
if scenario == 'unrewritten': manifest['devDependencies']['@agent-gateway/gateway-probes'] = 'workspace:*'
if scenario == 'unrewritten storage': manifest['devDependencies']['@agent-gateway/process-storage'] = 'workspace:*'
if scenario == 'unrewritten admin-ui': manifest['devDependencies']['@agent-gateway/admin-ui'] = 'workspace:*'
if scenario == 'missing storage': del manifest['devDependencies']['@agent-gateway/process-storage']
if scenario == 'wrong storage': manifest['devDependencies']['@agent-gateway/process-storage'] = '9.9.9'
if scenario == 'missing admin-ui': del manifest['devDependencies']['@agent-gateway/admin-ui']
if scenario == 'wrong admin-ui': manifest['devDependencies']['@agent-gateway/admin-ui'] = '9.9.9'
if scenario == 'missing jose': del manifest['devDependencies']['jose']
if scenario == 'wrong jose': manifest['devDependencies']['jose'] = '6.3.0'
if scenario == 'range jose': manifest['devDependencies']['jose'] = '^6.3.1'
if scenario == 'metadata': manifest['version'] = '9.9.9'
if scenario == 'missing dependency': del manifest['devDependencies']['@agent-gateway/gateway-probes']
if scenario == 'wrong dependency': manifest['devDependencies']['@agent-gateway/gateway-probes'] = '9.9.9'
if scenario == 'unknown dependency': manifest['devDependencies']['@agent-gateway/unknown'] = '0.0.0'
if scenario == 'unknown field': manifest['unexpected'] = True
if scenario == 'numeric boolean': manifest['private'] = 1
if scenario == 'string boolean': manifest['private'] = 'true'
if scenario == 'array object': manifest['scripts'] = list(manifest['scripts'])
if scenario == 'object array': manifest['files'] = {'0': 'dist'}
if scenario == 'null metadata': manifest['engines'] = None
if scenario in fields: manifest[scenario] = {}
text = json.dumps(manifest)
if scenario == 'duplicate json': text = '{"private":false,' + text[1:]
if scenario == 'nested duplicate json': text = text.replace('"jose": "6.3.1"', '"jose": "6.3.1", "jose": "6.3.1"')
entries = [('package/package.json', text), ('package/dist/index.mjs', 'export {};')]
if scenario == 'extra': entries.append(('package/extra.txt', 'extra'))
if scenario == 'duplicate': entries.append(entries[0])
if scenario == 'duplicate bundle': entries.append(entries[1])
if scenario == 'missing manifest': entries = entries[1:]
if scenario == 'missing bundle': entries = entries[:1]
with tarfile.open(sys.argv[1], 'w:gz') as archive:
 for name, value in entries:
  member = tarfile.TarInfo(name); data = value.encode(); member.size = len(data)
  linked_bundle = scenario in ('link', 'hardlink') and name.endswith('index.mjs')
  linked_manifest = scenario in ('manifest link', 'manifest hardlink') and name.endswith('package.json')
  if linked_bundle or linked_manifest:
   member.type = tarfile.LNKTYPE if 'hardlink' in scenario else tarfile.SYMTYPE; member.linkname = 'other'; member.size = 0
  archive.addfile(member, io.BytesIO(data))
`,
        archive,
        manifest,
        scenario,
        shared.version,
        storage.version,
        admin.version,
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    expect(fixture.status).toBe(0);
    const script = readFileSync("scripts/package.sh", "utf8")
      .split("<<'PY'\n")[1]
      ?.split("\nPY")[0];
    const context = join(root, "context");
    const result = spawnSync(
      "python3",
      [
        "-c",
        script ?? "",
        archive,
        context,
        sha,
        scenario.startsWith("source ") ? join(root, "source.json") : "apps/gateway/package.json",
        "apps/gateway/Dockerfile",
      ],
      {
        encoding: "utf8",
        timeout: 5000,
        env: { PATH: "/usr/bin:/bin", PYTHONOPTIMIZE: String(optimized) },
      },
    );
    if (scenario === "valid") {
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      const files = readdirSync(context, { withFileTypes: true });
      expect(files.map((file) => file.name).sort()).toEqual(["Dockerfile", "index.mjs"]);
      expect(files.every((file) => file.isFile())).toBe(true);
      expect(files.every((file) => lstatSync(join(context, file.name)).nlink === 1)).toBe(true);
      expect(readFileSync(join(context, "index.mjs"))).toEqual(Buffer.from("export {};"));
      const stamped = readFileSync(join(context, "Dockerfile"), "utf8");
      expect(stamped).toBe(dockerfile.replaceAll("__REVISION__", sha));
      expect(stamped).toContain(sha);
      expect(stamped).not.toContain("__REVISION__");
    } else {
      let category = "Packed metadata mismatch";
      if (
        ["extra", "duplicate", "duplicate bundle", "missing manifest", "missing bundle"].includes(
          scenario,
        )
      ) {
        category = "Unexpected package members";
      } else if (["link", "hardlink", "manifest link", "manifest hardlink"].includes(scenario)) {
        category = "Expected regular files";
      } else if (["duplicate json", "nested duplicate json"].includes(scenario)) {
        category = "Duplicate JSON key";
      } else if (
        ["source dependencies", "source optionalDependencies", "source peerDependencies"].includes(
          scenario,
        )
      ) {
        category = "Unexpected dependency field";
      } else if (scenario.startsWith("source ")) {
        category = "Unexpected gateway dependencies";
      }
      expect(result.status).toBe(1);
      expect(result.stderr.trim().split("\n").at(-1)).toBe(`ValueError: ${category}`);
      expect(readdirSync(root)).not.toContain("context");
    }
  },
);

test.each([
  "classic",
  "containerd",
  "containerd config identity",
  "mismatch",
  "swapped",
  "missing",
  "duplicate",
  "ambiguous",
  "link",
  "container mismatch",
])("smoke verifies config before execution: %s", (scenario) => {
  const root = scratch();
  const config = `sha256:${createHash("sha256").update("synthetic config").digest("hex")}`;
  const candidate = scenario === "classic" ? config : digest;
  const fixture = spawnSync(
    "python3",
    [
      "-c",
      `
import io, json, sys, tarfile
scenario = sys.argv[2]
entries = [{"Config": "config.json"}]
if scenario == "ambiguous": entries *= 2
with tarfile.open(sys.argv[1], "w") as archive:
 for name, value in [("manifest.json", json.dumps(entries)), ("config.json", "swapped" if scenario in ("mismatch", "swapped") else "synthetic config")]:
  if scenario == "missing" and name == "config.json": continue
  member = tarfile.TarInfo(name); data = value.encode(); member.size = len(data)
  if scenario == "link" and name == "config.json":
   member.type = tarfile.SYMTYPE; member.linkname = "other"; member.size = 0
  archive.addfile(member, io.BytesIO(data))
  if scenario == "duplicate": archive.addfile(member, io.BytesIO(data))
`,
      join(root, "saved.tar"),
      scenario,
    ],
    { encoding: "utf8" },
  );
  expect(fixture.status).toBe(0);
  writeFileSync(
    join(root, "regctl"),
    `#!/bin/bash
case "$1 $2" in
 'manifest head') echo '${digest}';;
 'image export') touch "$4";;
 *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, "docker"),
    `#!/bin/bash
set -eu
case "$1 $2" in
 'load --input') exit 0;;
 'image inspect') echo '${candidate}';;
 'image save') test "$3" = --output; test "$5" = '${candidate}'; cp '${root}/saved.tar' "$4";;
 'run --pull=never') touch '${root}/ran'; test "\${!#}" = '${candidate}'; echo synthetic-container;;
 'inspect --format') echo '${scenario === "container mismatch" ? `sha256:${"f".repeat(64)}` : scenario === "containerd config identity" ? config : candidate}';;
 'port synthetic-container') echo '127.0.0.1:12345';;
 'rm -f') exit 0;;
 *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(root, "curl"),
    `#!/bin/bash
if [[ "$*" == *healthz* ]]; then printf ok > "\${!#}"; else printf '${sha}' > "\${!#}"; fi
`,
    { mode: 0o755 },
  );
  const actual = shell(
    `set -- 'ocidir://synthetic@${digest}' '${digest}' '${sha}' '${config}'\n${readFileSync("scripts/smoke.sh", "utf8")}`,
    { PATH: `${root}:/usr/bin:/bin` },
  );
  const accepted = ["classic", "containerd", "containerd config identity"].includes(scenario);
  expect(actual.status === 0, actual.stderr).toBe(accepted);
  expect(readdirSync(root).includes("ran")).toBe(accepted || scenario === "container mismatch");
});

test.each(["unchanged", "import swap", "smoke swap"])(
  "producer archive continuity: %s",
  (scenario) => {
    const root = scratch();
    writeFileSync(join(root, "image.tar"), "approved archive");
    const code = block("SMOKE")
      .replace('bash scripts/bootstrap-regctl.sh "$RUNNER_TEMP/regctl"', ":")
      .replace(
        /bash scripts\/smoke.sh[^\n]+/,
        scenario === "smoke swap" ? "printf swapped > image.tar" : ":",
      );
    writeFileSync(
      join(root, "regctl"),
      `#!/bin/bash
case "$1 $2" in
 'image import') ${scenario === "import swap" ? "printf swapped > image.tar" : ":"};;
 'manifest head') echo '${digest}';;
 'manifest get') echo '{"mediaType":"application/vnd.oci.image.manifest.v1+json","config":{"digest":"${digest}"}}';;
 *) exit 1;;
esac
`,
      { mode: 0o755 },
    );
    const result = shell(
      code,
      {
        PATH: `${root}:/usr/bin:/bin`,
        RUNNER_TEMP: root,
        SOURCE: sha,
        GITHUB_OUTPUT: join(root, "output"),
      },
      root,
    );
    expect(result.status === 0, result.stderr).toBe(scenario === "unchanged");
  },
);

test("Buildx checksum failure prevents any execution", () => {
  const root = scratch();
  writeFileSync(
    join(root, "curl"),
    '#!/bin/bash\nprintf "#!/bin/bash\\ntouch executed\\n" > "${!#}"\n',
    { mode: 0o755 },
  );
  const result = shell(block("BUILDX"), { PATH: `${root}:/usr/bin:/bin`, RUNNER_TEMP: root }, root);
  expect(result.status).not.toBe(0);
  expect(readdirSync(root)).not.toContain("executed");
  const workflow = readFileSync(".github/workflows/delivery.yml", "utf8");
  expect(workflow).not.toContain("docker buildx");
  expect(workflow).toContain('"$buildx" create');
  expect(workflow).toContain('"$buildx" build');
  expect(workflow).toContain("9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f");
});

test("workflow passes approved manifest config to smoke before handoff", () => {
  const code = block("SMOKE");
  expect(code).toContain('print(manifest["config"]["digest"])');
  expect(code).toContain(
    'bash scripts/smoke.sh "ocidir://$RUNNER_TEMP/layout@$manifest" "$manifest" "$SOURCE" "$config"',
  );
  expect(code.indexOf("checksum=$(sha256sum image.tar")).toBeLessThan(
    code.indexOf("regctl image import"),
  );
  expect(code).toContain('echo "checksum=$checksum"');
});
