import json
import re
import sys


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate manifest key")
        result[key] = value
    return result


def invalid_constant(value):
    raise ValueError("Invalid manifest constant")


manifest = json.load(sys.stdin, object_pairs_hook=unique, parse_constant=invalid_constant)
required = {"schemaVersion", "mediaType", "config", "layers"}
if (not isinstance(manifest, dict) or not required.issubset(manifest)
        or set(manifest) - required - {"annotations"}):
    raise ValueError("Expected one OCI image manifest")
if manifest["schemaVersion"] != 2 or manifest["mediaType"] != "application/vnd.oci.image.manifest.v1+json":
    raise ValueError("Expected one OCI image manifest")
config = manifest["config"]
if (not isinstance(config, dict) or not isinstance(config.get("digest"), str)
        or not re.fullmatch(r"sha256:[a-f0-9]{64}", config["digest"])):
    raise ValueError("Invalid config digest")
if not isinstance(manifest["layers"], list):
    raise ValueError("Invalid layers")
if ("annotations" in manifest and
        (not isinstance(manifest["annotations"], dict) or not all(
            isinstance(key, str) and isinstance(value, str)
            for key, value in manifest["annotations"].items()))):
    raise ValueError("Invalid annotations")
print(config["digest"])
