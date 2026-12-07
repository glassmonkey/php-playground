"""Bind the oracle to one Cargo invocation, never to a directory-wide glob."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import tomllib

DEPENDENCIES = ['mago_syntax', 'mago_syntax_core', 'mago_database',
                'mago_allocator', 'mago_span', 'serde_json']
FEATURES = {name: ['default'] for name in DEPENDENCIES}
FEATURES['serde_json'] = ['alloc', 'default', 'indexmap', 'preserve_order', 'std']
PROFILE = {'opt_level': '0', 'debuginfo': 0, 'debug_assertions': True,
           'overflow_checks': True, 'test': False}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def select(log, workspace, target, cargo_home):
    packages = {(p['name'], p['version']): p
                for p in tomllib.loads((workspace / 'Cargo.lock').read_text())['package']}
    messages = []
    for line in log.read_text().splitlines():
        if line.startswith('{"reason":'):
            messages.append(json.loads(line))
    finished = [m for m in messages if m.get('reason') == 'build-finished']
    if len(finished) != 1 or finished[0].get('success') is not True:
        raise ValueError('one successful Cargo invocation is required')
    artifacts = [m for m in messages if m.get('reason') == 'compiler-artifact']
    unique_artifacts = {json.dumps({k: v for k, v in m.items() if k != 'fresh'}, sort_keys=True): m for m in artifacts}
    consumer = [m for m in unique_artifacts.values() if m['target']['name'] == 'phpantom_lsp'
                and m.get('executable')]
    if len(consumer) != 1:
        raise ValueError('one grammar-test consumer executable is required')
    root = consumer[0]
    if (root['manifest_path'] != str(workspace / 'phpantom-source/Cargo.toml') or
            root['package_id'] != 'path+' + (workspace / 'phpantom-source').as_uri() + '#phpantom_lsp@0.11.1' or
            root['profile'] != dict(PROFILE, test=True) or
            root['features'] != ['default', 'mimalloc']):
        raise ValueError('wrong grammar-test consumer')
    executable = Path(root['executable'])
    if (executable.parent != target / 'debug/deps' or executable.is_symlink() or
            not re.fullmatch(r'phpantom_lsp-[0-9a-f]+', executable.name) or
            root['filenames'] != [str(executable)] or
            root['target']['kind'] != ['lib'] or root['target']['crate_types'] != ['lib']):
        raise ValueError('wrong grammar-test executable path/type')
    result = {'consumer': root, 'consumerSHA': sha(Path(root['executable'])),
              'cargoLog': str(log), 'cargoLogSHA': sha(log), 'libraries': {}, 'duplicateNotifications': {}}
    for name in DEPENDENCIES:
        candidates = [m for m in artifacts if m['target']['name'] == name]
        unique = {}
        for message in candidates:
            # Repeated notifications for the same output are not a second library.
            key = json.dumps({k: v for k, v in message.items() if k != 'fresh'}, sort_keys=True)
            unique[key] = message
        if len(unique) != 1:
            raise ValueError(f'{name}: expected one invocation-bound artifact, got {len(unique)}')
        m = next(iter(unique.values()))
        package = name.replace('_', '-') if name != 'serde_json' else name
        version = '1.0.154' if name == 'serde_json' else '1.58.2'
        locked = packages[(package, version)]
        if name == 'mago_syntax':
            manifest = workspace / 'mago-syntax/Cargo.toml'
            package_id = 'path+' + (workspace / 'mago-syntax').as_uri() + '#1.58.2'
            if 'source' in locked or 'checksum' in locked:
                raise ValueError('Mago must use the approved private path')
        else:
            manifest = Path(m['manifest_path'])
            relative = manifest.relative_to(cargo_home / 'registry/src')
            if len(relative.parts) != 3 or relative.parts[1:] != (f'{package}-{version}', 'Cargo.toml'):
                raise ValueError(f'{name}: wrong registry manifest')
            package_id = locked['source'] + '#' + package + '@' + version
        if (m['package_id'] != package_id or m['manifest_path'] != str(manifest) or
                m['target']['src_path'] != str(manifest.parent / 'src/lib.rs') or
                m['target']['kind'] != ['lib'] or m['target']['crate_types'] != ['lib'] or
                m['profile'] != PROFILE or m['features'] != FEATURES[name]):
            raise ValueError(f'{name}: wrong package/target/profile/features')
        libraries = [Path(p) for p in m['filenames'] if p.endswith('.rlib')]
        if len(libraries) != 1:
            raise ValueError(f'{name}: one rlib output is required')
        library = libraries[0]
        if (library.parent != target / 'debug/deps' or library.is_symlink() or
                not re.fullmatch(r'lib' + name + r'-[0-9a-f]+\.rlib', library.name)):
            raise ValueError(f'{name}: wrong rlib path')
        result['libraries'][name] = {'artifact': m, 'path': str(library), 'sha256': sha(library),
                                     'manifestSHA': sha(manifest)}
        result['duplicateNotifications'][name] = len(candidates) - 1
    return result


def verify(binding):
    if sha(Path(binding['cargoLog'])) != binding['cargoLogSHA']:
        raise ValueError('Cargo invocation log changed')
    if sha(Path(binding['consumer']['executable'])) != binding['consumerSHA']:
        raise ValueError('consumer executable changed')
    for name, row in binding['libraries'].items():
        if sha(Path(row['path'])) != row['sha256']:
            raise ValueError(f'{name}: bound rlib changed')
        if sha(Path(row['artifact']['manifest_path'])) != row['manifestSHA']:
            raise ValueError(f'{name}: bound manifest changed')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--log', type=Path)
    parser.add_argument('--workspace', type=Path)
    parser.add_argument('--target', type=Path)
    parser.add_argument('--cargo-home', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--args-file', type=Path)
    parser.add_argument('--verify', type=Path)
    args = parser.parse_args()
    if args.verify:
        verify(json.loads(args.verify.read_text()))
        return
    binding = select(args.log, args.workspace, args.target, args.cargo_home)
    verify(binding)
    arguments = []
    for name, row in binding['libraries'].items():
        arguments.extend(['--extern', name + '=' + row['path']])
    args.output.write_text(json.dumps(binding, indent=2) + '\n')
    args.args_file.write_bytes(b'\0'.join(arg.encode() for arg in arguments) + b'\0')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
