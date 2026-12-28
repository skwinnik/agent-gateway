import base64, hashlib, json, os, pathlib, re, signal, stat, subprocess, sys, tempfile
import urllib.error, urllib.parse, urllib.request


def require(condition):
    if not condition:
        raise ValueError("Publication verification failed")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result)
        result[key] = value
    return result


def parse(data):
    return json.loads(data, object_pairs_hook=unique_object,
                      parse_constant=lambda value: require(False))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Redirect refused")


# Only these two fixed HTTPS endpoints receive authentication. No proxies or redirects.
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def request(url, authorization):
    req = urllib.request.Request(url, headers={"Authorization": authorization,
                                              "Accept": "application/json"})
    try:
        response = opener.open(req, timeout=30)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        require(response.headers.get_all("Link") is None)
        require(len(response.headers.get_all("Content-Type", [])) == 1)
        require(response.headers.get_content_type() == "application/json")
        data = response.read(4 * 1024 * 1024 + 1)
        require(len(data) <= 4 * 1024 * 1024)
        return response.status, parse(data)


def effective_grants(repository, basic):
    query = urllib.parse.urlencode({"service": "registry.docker.io",
                                   "scope": "repository:" + repository + ":pull,push"})
    status, tokens = request("https://auth.docker.io/token?" + query, "Basic " + basic)
    require(status == 200 and isinstance(tokens, dict) and "errors" not in tokens)
    token = tokens.get("token", tokens.get("access_token"))
    require(isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token))
    require(tokens.get("token", token) == tokens.get("access_token", token))
    # The token comes directly from Docker's HTTPS token endpoint. Inspect effective
    # grants, not requested scope: HTTP 200 can still grant only a subset.
    payload = token.split(".")[1]
    claims = parse(base64.b64decode(payload + "=" * (-len(payload) % 4), altchars=b"-_", validate=True))
    require(isinstance(claims, dict) and isinstance(claims.get("access"), list))
    grants = claims["access"]
    require(len(grants) == 1 and isinstance(grants[0], dict))
    grant = grants[0]
    require(grant.get("type") == "repository" and grant.get("name") == repository)
    actions = grant.get("actions")
    require(isinstance(actions, list) and all(isinstance(action, str) for action in actions))
    require(len(actions) == len(set(actions)) and {"pull", "push"}.issubset(actions))
    return token


def repository_listing(repository, token):
    status, listing = request("https://registry-1.docker.io/v2/" + repository + "/tags/list", "Bearer " + token)
    require(isinstance(listing, dict))
    if status == 404:
        require(set(listing) == {"errors"} and isinstance(listing["errors"], list) and len(listing["errors"]) == 1)
        error = listing["errors"][0]
        require(isinstance(error, dict) and error.get("code") == "NAME_UNKNOWN")
        # The fixed request path and verified grants establish identity.
        # Error detail is optional arbitrary JSON; reject explicit contradictions.
        pending = [error]
        while pending:
            value = pending.pop()
            if isinstance(value, dict):
                require(all(value[key] == repository for key in ("name", "Name") if key in value))
                pending.extend(value.values())
            elif isinstance(value, list):
                pending.extend(value)
        state, tags = "uncreated", []
    else:
        require(status == 200 and set(listing) == {"name", "tags"} and listing["name"] == repository)
        # Registry v2 represents an existing repository with no tags as null or [].
        tags = [] if listing["tags"] is None else listing["tags"]
        require(isinstance(tags, list))
        require(all(isinstance(tag, str) and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}", tag) for tag in tags))
        require(len(tags) == len(set(tags)))
        state = "existing-empty" if not tags else "existing-nonempty"
    return state, tags


def environment(temporary, name, auths):
    home = pathlib.Path(temporary) / name
    docker = home / "docker"
    docker.mkdir(parents=True, mode=0o700)
    (docker / "config.json").write_text(json.dumps({"auths": auths}))
    config = home / "regctl.json"
    config.write_text("{}")
    return {"PATH": "/usr/bin:/bin", "HOME": str(home),
            "DOCKER_CONFIG": str(docker), "REGCTL_CONFIG": str(config)}


def run(regctl, arguments, env):
    return subprocess.run([str(regctl), *arguments], env=env, check=True, cwd="/",
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=300).stdout


def verify_head(regctl, target, expected, authenticated):
    value = run(regctl, ["manifest", "head", target], authenticated).decode().removesuffix("\n")
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", value) and value == expected)


def copy_target(regctl, target, source, expected, tags, authenticated):
    if "sha-" + source in tags:
        verify_head(regctl, target, expected, authenticated)
    else:
        run(regctl, ["image", "copy", "ocidir://" + os.environ["RUNNER_TEMP"] + "/layout@" + expected, target], authenticated)
    verify_head(regctl, target, expected, authenticated)


def anonymous_readback(regctl, references, expected, anonymous):
    for reference in references:
        raw = run(regctl, ["manifest", "get", reference, "--format", "raw-body"], anonymous)
        require("sha256:" + hashlib.sha256(raw).hexdigest() == expected)
        manifest = parse(raw)
        require(isinstance(manifest, dict) and manifest.get("schemaVersion") == 2)
        require(manifest.get("mediaType") == "application/vnd.oci.image.manifest.v1+json")
        require(isinstance(manifest.get("config"), dict) and isinstance(manifest.get("layers"), list))


def verified_tool():
    regctl = pathlib.Path(os.environ["RUNNER_TEMP"]) / "regctl" / "regctl"
    require(regctl.is_absolute() and regctl.resolve() == regctl)
    require(stat.S_ISREG(regctl.lstat().st_mode) and regctl.stat().st_nlink == 1)
    require(hashlib.sha256(regctl.read_bytes()).hexdigest() ==
            "b2450ad4ed69ed668ffc168d1b9e0b1371ac038e3d645eed3858791bf828909c")
    return regctl


def publish():
    regctl = verified_tool()
    username = os.environ.pop("DOCKERHUB_USERNAME")
    password = os.environ.pop("DOCKERHUB_TOKEN")
    source, expected = os.environ["SOURCE"], os.environ["MANIFEST"]
    require(re.fullmatch(r"[a-z0-9][a-z0-9_-]*", username) and password)
    require(re.fullmatch(r"[a-f0-9]{40}", source))
    require(re.fullmatch(r"sha256:[a-f0-9]{64}", expected))
    repository = username + "/agent-gateway"
    target = "docker.io/" + repository + ":sha-" + source
    basic = base64.b64encode((username + ":" + password).encode()).decode()
    token = effective_grants(repository, basic)
    state, tags = repository_listing(repository, token)
    require(state in ("uncreated", "existing-empty", "existing-nonempty"))
    # TemporaryDirectory owns cleanup on success, exceptions and handled signals.
    with tempfile.TemporaryDirectory(prefix="publication-", dir=os.environ["RUNNER_TEMP"]) as temporary:
        authenticated = environment(temporary, "authenticated", {"https://index.docker.io/v1/": {"auth": basic}})
        anonymous = environment(temporary, "anonymous", {})
        run(regctl, ["config", "set", "--docker-cred=false", "--docker-cert=false",
                     "--default-cred-helper="], anonymous)
        copy_target(regctl, target, source, expected, tags, authenticated)
        anonymous_readback(regctl, (target, "docker.io/" + repository + "@" + expected), expected, anonymous)


def terminate(signum, frame):
    raise SystemExit(1)


signal.signal(signal.SIGTERM, terminate)
signal.signal(signal.SIGINT, terminate)
try:
    publish()
except Exception:
    sys.exit(1)
