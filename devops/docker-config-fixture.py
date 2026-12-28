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
