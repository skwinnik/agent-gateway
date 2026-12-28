import base64, hashlib, io, json, os, pathlib, signal, socket, subprocess, sys, urllib.request, urllib.error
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
(root / "regctl").mkdir()
(root / "regctl" / "regctl").write_bytes(b"synthetic verified tool")
original_hash = hashlib.sha256
class VerifiedToolHash:
    def hexdigest(self):
        return "b2450ad4ed69ed668ffc168d1b9e0b1371ac038e3d645eed3858791bf828909c"
def controlled_hash(data):
    if data == b"synthetic verified tool" and scenario != "tool drift":
        record("tool verified")
        return VerifiedToolHash()
    return original_hash(data)
hashlib.sha256 = controlled_hash
def run(args, **kwargs):
    require(args[0] == str(root / "regctl" / "regctl"))
    require(kwargs.get("cwd") == "/" and events[0] == "tool verified")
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
    return subprocess.CompletedProcess(args, 0, stdout=(output + "\n").encode())
subprocess.run = run
import runpy
runpy.run_path(str(pathlib.Path(__file__).parent / "publish" / "registry.py"), run_name="__main__")
