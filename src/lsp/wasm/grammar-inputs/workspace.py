"""Prepare and verify the fixed private build workspace. Never edits Cargo's registry."""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import json
import os
import subprocess
import sys
import tarfile
import tomllib

SOURCE_SHA = 'f5861b581a5503c7bf033df82390d08fbc9a971fa769afa90a310d0c623eb59d'
LOCK_SHA = '0a601fc471628943f15c4e3f97649b99417b1037cf4f824bd835e8a3a12fad1d'
MODULE = Path(__file__).resolve().parent


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def relative(name):
    p = PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts or not p.parts:
        raise ValueError(f'unsafe relative path: {name}')
    return p.as_posix()


def tree(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError(f'not a directory root: {root}')
    result = {}
    def visit(directory):
        for p in sorted(directory.iterdir()):
            name = p.relative_to(root).as_posix()
            if p.is_symlink():
                result[name] = {'type': 'symlink', 'target': os.readlink(p)}
            elif p.is_dir():
                result[name] = {'type': 'directory'}
                visit(p)
            elif p.is_file():
                result[name] = {'type': 'file', 'sha256': sha(p)}
            else:
                raise ValueError(f'unsupported file type: {p}')
    visit(root)
    return result


def compare(expected, actual, scope):
    differences = {
        'scope': scope,
        'extra': {k: actual[k] for k in sorted(actual.keys() - expected.keys())},
        'missing': {k: expected[k] for k in sorted(expected.keys() - actual.keys())},
        'changed': {k: {'expected': expected[k], 'actual': actual[k]}
                    for k in sorted(expected.keys() & actual.keys()) if expected[k] != actual[k]},
    }
    if differences['extra'] or differences['missing'] or differences['changed']:
        raise ValueError(json.dumps(differences))


def parents(entries, name):
    for p in PurePosixPath(name).parents:
        if p.as_posix() == '.':
            continue
        existing = entries.setdefault(p.as_posix(), {'type': 'directory'})
        if existing != {'type': 'directory'}:
            raise ValueError(f'parent is not a directory: {p}')


def archive_reference(archive, expected_sha):
    if sha(archive) != expected_sha:
        raise ValueError('archive hash mismatch')
    entries, data, top = {}, {}, None
    with tarfile.open(archive, 'r:*') as tar:
        for member in tar.getmembers():
            parts = PurePosixPath(relative(member.name)).parts
            top = top or parts[0]
            if parts[0] != top:
                raise ValueError('multiple archive roots')
            if len(parts) == 1:
                if not member.isdir():
                    raise ValueError('archive root type')
                continue
            name = relative('/'.join(parts[1:]))
            if name in entries:
                raise ValueError(f'duplicate archive entry: {name}')
            if member.isdir():
                entry = {'type': 'directory'}
            elif member.isfile():
                body = tar.extractfile(member).read()
                entry = {'type': 'file', 'sha256': hashlib.sha256(body).hexdigest()}
                data[name] = body
            elif member.issym():
                target = member.linkname
                resolved = os.path.normpath(str(PurePosixPath(name).parent / target))
                if target.startswith('/') or resolved == '..' or resolved.startswith('../'):
                    raise ValueError('foreign archive symlink')
                entry = {'type': 'symlink', 'target': target}
            else:
                raise ValueError(f'unsupported archive member: {name}')
            entries[name] = entry
    for name in list(entries):
        parents(entries, name)
    return entries, data


def module_inputs(expected_sha):
    p = MODULE / 'manifest.json'
    if sha(p) != expected_sha:
        raise ValueError('module manifest hash')
    manifest = json.loads(p.read_text())
    expected = {name: {'type': 'file', 'sha256': digest}
                for name, digest in manifest['files'].items()}
    expected['manifest.json'] = {'type': 'file', 'sha256': expected_sha}
    compare(expected, tree(MODULE), 'module inputs')
    return manifest


def unpack_mago(destination, manifest):
    if destination.exists():
        raise ValueError('private dependency destination already exists')
    entries, data = archive_reference(MODULE / 'mago-syntax-1.58.2.crate', manifest['archiveSHA'])
    destination.mkdir()
    for name, entry in sorted(entries.items(), key=lambda x: (x[0].count('/'), x[0])):
        p = destination / name
        if entry['type'] == 'directory':
            p.mkdir(exist_ok=True)
        elif entry['type'] == 'file':
            p.write_bytes(data[name])
        else:
            p.symlink_to(entry['target'])
    compare(entries, tree(destination), 'original dependency')
    subprocess.run(['patch', '--batch', '--forward', '--fuzz=0', '--no-backup-if-mismatch',
                    '-p1', '-d', str(destination), '-i', str(MODULE / 'attributes.patch')], stdout=sys.stderr, check=True)
    expected = json.loads((MODULE / 'mago.expected.json').read_text())
    compare(expected, tree(destination), 'patched dependency')
    return expected


def package_map(text):
    packages = tomllib.loads(text)['package']
    result = {(p['name'], p['version']): p for p in packages}
    if len(result) != len(packages):
        raise ValueError('duplicate package identity')
    return result


def workspace_lock(original, probe_lock=None):
    if hashlib.sha256(original.encode()).hexdigest() != LOCK_SHA:
        raise ValueError('original source lock hash')
    before = package_map(original)
    if len(before) != 293:
        raise ValueError('original package count')
    blocks = original.split('[[package]]')
    for i, block in enumerate(blocks[1:], 1):
        package = tomllib.loads('[[package]]' + block)['package'][0]
        if (package['name'], package['version']) == ('mago-syntax', '1.58.2'):
            block = block.replace('source = "' + package['source'] + '"\n', '')
            block = block.replace('checksum = "' + package['checksum'] + '"\n', '')
            blocks[i] = block
    result = '[[package]]'.join(blocks)
    expected = {key: dict(value) for key, value in before.items()}
    expected[('mago-syntax', '1.58.2')].pop('source')
    expected[('mago-syntax', '1.58.2')].pop('checksum')
    if probe_lock is not None:
        block = next(b for b in probe_lock.split('[[package]]')[1:]
                     if tomllib.loads('[[package]]' + b)['package'][0]['name'] == 'phpantom-versioned-native-probe')
        package = tomllib.loads('[[package]]' + block)['package'][0]
        if package['version'] != '0.1.0' or 'source' in package or 'checksum' in package:
            raise ValueError('probe package identity')
        expected[(package['name'], package['version'])] = package
        result = result.rstrip() + '\n\n[[package]]' + block.rstrip() + '\n'
    if package_map(result) != expected:
        raise ValueError('unapproved lock graph change')
    return result


def configs(workspace):
    for parent in [workspace, *workspace.parents]:
        for name in ['config', 'config.toml']:
            p = parent / '.cargo' / name
            if p.exists() or p.is_symlink():
                raise ValueError(f'ancestor Cargo configuration: {p}')
    if os.environ.get('CARGO_HOME'):
        for name in ['config', 'config.toml']:
            p = Path(os.environ['CARGO_HOME']) / name
            if p.exists() or p.is_symlink():
                raise ValueError(f'Cargo home configuration: {p}')


def prepare(args):
    manifest = module_inputs(args.module_sha)
    source = args.source.resolve()
    workspace = source.parent
    if source.name != 'phpantom-source' or source != args.source or workspace.is_symlink():
        raise ValueError('source/root path')
    expected_source, _ = archive_reference(args.archive, SOURCE_SHA)
    applied = json.loads(args.file_manifest.read_text())
    if (sha(args.patch) != manifest['runtimePatchSHA'] or
            sha(args.file_manifest) != manifest['runtimeFileManifestSHA'] or
            applied['completePatchSha256'] != sha(args.patch) or
            applied['fileCount'] != len(applied['files'])):
        raise ValueError('runtime patch/manifest binding')
    for entry in applied['files']:
        name = relative(entry['path'])
        expected_source[name] = {'type': 'file', 'sha256': entry['sha256']}
        parents(expected_source, name)
    compare(expected_source, tree(source), 'applied source')
    expected = {'phpantom-source': {'type': 'directory'}}
    expected.update({'phpantom-source/' + k: v for k, v in expected_source.items()})
    members = ['phpantom-source']
    probe_lock = None
    if args.probe:
        if args.probe != workspace / 'phpantom-native-probe':
            raise ValueError('probe path')
        probe_expected = json.loads((MODULE / 'native-probe.expected.json').read_text())
        compare(probe_expected, tree(args.probe), 'native probe')
        expected['phpantom-native-probe'] = {'type': 'directory'}
        expected.update({'phpantom-native-probe/' + k: v for k, v in probe_expected.items()})
        members.append('phpantom-native-probe')
        probe_lock = (args.probe / 'Cargo.lock').read_text()
    configs(workspace)
    mago = unpack_mago(workspace / 'mago-syntax', manifest)
    expected['mago-syntax'] = {'type': 'directory'}
    expected.update({'mago-syntax/' + k: v for k, v in mago.items()})
    cargo = ('[workspace]\nmembers=' + json.dumps(members) + '\nexclude=["mago-syntax"]\nresolver="2"\n'
             '[patch.crates-io]\nmago-syntax={path="mago-syntax"}\n'
             '[profile.dev]\ndebug=0\n[profile.test]\ndebug=0\n'
             '[profile.wasm-release]\ninherits="release"\nopt-level="s"\nlto="thin"\nstrip=true\n')
    lock = workspace_lock((source / 'Cargo.lock').read_text(), probe_lock)
    for name, body in [('Cargo.toml', cargo), ('Cargo.lock', lock)]:
        p = workspace / name
        if p.exists():
            raise ValueError(f'workspace input exists: {p}')
        p.write_text(body)
        expected[name] = {'type': 'file', 'sha256': hashlib.sha256(body.encode()).hexdigest()}
    compare(expected, tree(workspace), 'whole build workspace')
    args.proof.write_text(json.dumps({'workspace': str(workspace), 'expected': expected,
                                     'moduleSHA': args.module_sha}, indent=2) + '\n')
    print(json.dumps({'expectedSHA': sha(args.proof), 'workspace': str(workspace),
                      'packages': len(package_map(lock)), 'moduleSHA': args.module_sha}))


def verify(args):
    module_inputs(args.module_sha)
    if sha(args.proof) != args.expected_sha:
        raise ValueError('expected workspace reference hash')
    proof = json.loads(args.proof.read_text())
    workspace = Path(proof['workspace'])
    if proof['moduleSHA'] != args.module_sha or workspace.resolve() != workspace or Path.cwd() != workspace:
        raise ValueError('workspace/cwd/reference')
    configs(workspace)
    compare(proof['expected'], tree(workspace), 'whole build workspace')
    print(json.dumps({'passed': True, 'expectedSHA': args.expected_sha}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('prepare')
    for name in ['source', 'archive', 'file-manifest', 'patch', 'proof']:
        p.add_argument('--' + name, type=Path, required=True)
    p.add_argument('--module-sha', required=True)
    p.add_argument('--probe', type=Path)
    p = sub.add_parser('verify')
    p.add_argument('--proof', type=Path, required=True)
    p.add_argument('--module-sha', required=True)
    p.add_argument('--expected-sha', required=True)
    args = parser.parse_args()
    (prepare if args.command == 'prepare' else verify)(args)
