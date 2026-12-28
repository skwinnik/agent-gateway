import copy, io, json, pathlib, sys, tarfile
sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(__file__).parent))
from package_notices import required_notices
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
 for name, version in (('http-message-sig', '0.4.0'), ('structured-headers', '2.1.1'), ('ws', '8.23.4')):
  if source_case == 'missing ' + name: del source['devDependencies'][name]
  if source_case == 'wrong ' + name: source['devDependencies'][name] = '0.0.0'
  if source_case == 'range ' + name: source['devDependencies'][name] = '^' + version
 if source_case == 'missing pkijs': del source['devDependencies']['pkijs']
 if source_case == 'wrong pkijs': source['devDependencies']['pkijs'] = '4.0.0'
 if source_case == 'missing asn1js': del source['devDependencies']['asn1js']
 if source_case == 'wrong asn1js': source['devDependencies']['asn1js'] = '4.0.0'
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
for name, version in (('http-message-sig', '0.4.0'), ('structured-headers', '2.1.1'), ('ws', '8.23.4')):
 if scenario == 'missing ' + name: del manifest['devDependencies'][name]
 if scenario == 'wrong ' + name: manifest['devDependencies'][name] = '0.0.0'
 if scenario == 'range ' + name: manifest['devDependencies'][name] = '^' + version
if scenario == 'missing pkijs': del manifest['devDependencies']['pkijs']
if scenario == 'wrong pkijs': manifest['devDependencies']['pkijs'] = '4.0.0'
if scenario == 'missing asn1js': del manifest['devDependencies']['asn1js']
if scenario == 'wrong asn1js': manifest['devDependencies']['asn1js'] = '4.0.0'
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
bundle = (pathlib.Path(__file__).parent / 'fixtures' / 'minimal-bundle.txt').read_text()
for name, license_bytes in required_notices():
 notice = license_bytes.decode().replace('\r\n', '\n').replace('\n    ', '\n').replace('\n  ', '\n')
 if scenario == 'altered ws notice' and name == 'ws':
  altered_notice = notice.replace('Permission is hereby granted', 'Permission is hereby withheld', 1)
  if altered_notice == notice: raise ValueError('The ws notice mutation must change the installed license text')
  notice = altered_notice
 bundle += '/*! ' + name + ' LICENSE\n' + notice + '\n*/\n'
if scenario == 'missing notices': bundle = bundle.replace('/*! pkijs LICENSE\n', '/*! omitted LICENSE\n')
if scenario == 'missing ws notice': bundle = bundle.replace('/*! ws LICENSE\n', '/*! omitted LICENSE\n')
entries = [('package/package.json', text), ('package/dist/index.mjs', bundle)]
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
