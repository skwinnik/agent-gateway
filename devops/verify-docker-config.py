import hashlib, json, re, sys, tarfile

def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate Docker manifest key")
        result[key] = value
    return result

with tarfile.open(sys.argv[1]) as archive:
    def regular(name):
        members = [member for member in archive.getmembers() if member.name == name]
        if len(members) != 1 or not members[0].isfile():
            sys.exit("Expected one regular archive member")
        return archive.extractfile(members[0])

    manifest = json.load(regular("manifest.json"), object_pairs_hook=unique)
    if not isinstance(manifest, list) or len(manifest) != 1:
        sys.exit("Expected one Docker image")
    config = manifest[0].get("Config")
    if not isinstance(config, str) or not re.fullmatch(r"[A-Za-z0-9._/-]+", config) or config.startswith("/") or ".." in config.split("/"):
        sys.exit("Missing Docker config")
    with regular(config) as stream:
        actual = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != sys.argv[2]:
        sys.exit("Docker config mismatch")
