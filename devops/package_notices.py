import pathlib

gateway = pathlib.Path('apps/gateway/node_modules')
pkijs_modules = (gateway / 'pkijs').resolve().parent
asn1js_modules = (gateway / 'asn1js').resolve().parent
LICENSES = (
    ('ws', gateway / 'ws' / 'LICENSE'),
    ('jose', gateway / 'jose' / 'LICENSE.md'),
    ('http-message-sig', gateway / 'http-message-sig' / 'LICENSE'),
    ('structured-headers', gateway / 'structured-headers' / 'LICENSE'),
    ('pkijs', pkijs_modules / 'pkijs' / 'LICENSE'),
    ('asn1js', asn1js_modules / 'asn1js' / 'LICENSE'),
    ('@noble/hashes', pkijs_modules / '@noble' / 'hashes' / 'LICENSE'),
    ('@peculiar/utils', pkijs_modules / '@peculiar' / 'utils' / 'LICENSE'),
    ('bytestreamjs', pkijs_modules / 'bytestreamjs' / 'LICENSE'),
)

def required_notices():
    return tuple((name, path.read_bytes()) for name, path in LICENSES)
