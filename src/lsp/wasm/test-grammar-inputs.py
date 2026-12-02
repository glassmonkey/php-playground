from pathlib import Path
import importlib.util
import hashlib
import json
import shutil
import subprocess
import sys

import argparse
import tomllib

parser = argparse.ArgumentParser()
parser.add_argument('--proof', type=Path, required=True)
parser.add_argument('--expected-sha', required=True)
parser.add_argument('--module-sha', required=True)
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
M = Path(__file__).resolve().parent / 'grammar-inputs'
O = args.output
O.mkdir()
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(args.proof) == args.expected_sha
proof_reference = json.loads(args.proof.read_text())
module_sha = args.module_sha
assert proof_reference['moduleSHA'] == module_sha
spec = importlib.util.spec_from_file_location('workspace', M / 'workspace.py')
sut = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sut)
manifest = sut.module_inputs(module_sha)
expected = proof_reference['expected']
reference_root = Path(proof_reference['workspace'])
sut.compare(expected, sut.tree(reference_root), 'sealed archive-derived workspace')
original = (reference_root / 'phpantom-source/Cargo.lock').read_text()
original_packages = {(x['name'],x['version']):x for x in tomllib.loads(original)['package']}
actual_packages = {(x['name'],x['version']):x for x in tomllib.loads((reference_root / 'Cargo.lock').read_text())['package']}
assert len(original_packages) == 293
for key,value in original_packages.items():
    wanted = dict(value)
    if key == ('mago-syntax','1.58.2'):
        wanted.pop('source')
        wanted.pop('checksum')
    assert actual_packages.pop(key) == wanted, key
if actual_packages:
    probe_lock = (M.parent / 'native-probe/Cargo.lock').read_text()
    probe_package = next(x for x in tomllib.loads(probe_lock)['package']
                         if x['name'] == 'phpantom-versioned-native-probe')
    assert actual_packages == {('phpantom-versioned-native-probe','0.1.0'): probe_package}
    assert sut.workspace_lock(original, probe_lock).encode() == (reference_root / 'Cargo.lock').read_bytes()
else:
    assert sut.workspace_lock(original).encode() == (reference_root / 'Cargo.lock').read_bytes()
sut.unpack_mago(O / 'actual-mago', manifest)
records = []
mutations = [
    ('valid', None, None),
    ('root-build-script', 'build.rs', 'add'),
    ('root-cargo-config', '.cargo/config.toml', 'add'),
    ('empty-directory', 'unapproved-empty', 'directory'),
    ('source-extra-file', 'phpantom-source/UNAPPROVED', 'add'),
    ('source-nonlexer-edit', 'phpantom-source/src/lib.rs', 'edit'),
    ('source-file-delete', 'phpantom-source/src/lib.rs', 'delete'),
    ('dependency-nonlexer-edit', 'mago-syntax/Cargo.toml', 'edit'),
    ('dependency-extra-file', 'mago-syntax/UNAPPROVED', 'add'),
    ('dependency-file-delete', 'mago-syntax/Cargo.toml', 'delete'),
    ('valid-symlink-fixture', 'owned-link', 'valid-link'),
    ('symlink-target', 'owned-link', 'symlink'),
    ('regular-to-symlink', 'phpantom-source/src/lib.rs', 'type'),
    ('root-lock-version', 'Cargo.lock', 'lock'),
    ('expected-reference-tamper', None, 'proof'),
    ('wrong-reference-hash', None, 'sha'),
    ('wrong-module-hash', None, 'module'),
    ('valid-restored', None, None),
]
for name, path, mode in mutations:
    case = O / name
    case.mkdir()
    root = case / 'workspace'
    shutil.copytree(reference_root, root, symlinks=True)
    sut.compare(expected, sut.tree(root), 'sealed workspace reference')
    case_expected = dict(expected)
    if mode in ['symlink', 'valid-link']:
        (root / 'owned-link').symlink_to('Cargo.toml')
        case_expected['owned-link'] = {'type': 'symlink', 'target': 'Cargo.toml'}
    proof = case / 'expected.json'
    proof.write_text(json.dumps({'workspace': str(root), 'expected': case_expected, 'moduleSHA': module_sha}, indent=2) + '\n')
    expected_sha = sha(proof)
    if mode:
        p = root / path if path else None
        if mode == 'add':
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b'unapproved input\n')
        elif mode == 'directory':
            p.mkdir()
        elif mode == 'edit':
            p.write_bytes(p.read_bytes() + b'\n// changed nonlexer input\n')
        elif mode == 'delete':
            p.unlink()
        elif mode == 'symlink':
            assert p.is_symlink()
            p.unlink()
            p.symlink_to('unapproved-target')
        elif mode == 'type':
            assert p.is_file() and not p.is_symlink()
            p.unlink()
            p.symlink_to('../../Cargo.toml')
        elif mode == 'lock':
            text = p.read_text()
            p.write_text(text.replace('name = "mago-syntax"\nversion = "1.58.2"', 'name = "mago-syntax"\nversion = "1.58.3"', 1))
            assert sha(p) != expected['Cargo.lock']['sha256']
        elif mode == 'proof':
            proof.write_text(proof.read_text() + ' ')
        elif mode == 'sha':
            expected_sha = '0' * 64
    argv = [sys.executable, '-B', str(M / 'workspace.py'), 'verify', '--proof', str(proof), '--expected-sha', expected_sha, '--module-sha', ('0' * 64 if mode == 'module' else module_sha)]
    p = subprocess.run(argv, cwd=root, capture_output=True)
    (case / 'stdout').write_bytes(p.stdout)
    (case / 'stderr').write_bytes(p.stderr)
    marker = case / 'dependent-sentinel'
    if p.returncode == 0:
        marker.write_bytes(b'dependent action\n')
    wanted = 0 if mode in [None, 'valid-link'] else 1
    assert p.returncode == wanted, (name, p.returncode, p.stderr)
    assert marker.exists() == (wanted == 0)
    if wanted:
        assert b'ValueError:' in p.stderr
        assert any(reason in p.stderr for reason in [b'whole build workspace', b'Cargo configuration', b'reference hash', b'module manifest hash']), (name, p.stderr)
    records.append({'name': name, 'argv': argv, 'exit': p.returncode, 'sentinelExecuted': marker.exists(), 'stdoutSHA': sha(case / 'stdout'), 'stderrSHA': sha(case / 'stderr')})
    (O / 'results.json').write_text(json.dumps(records, indent=2) + '\n')
summary = {'cases': len(records), 'passed': True, 'moduleSHA': module_sha,
           'preparerSHA': sha(M / 'workspace.py'), 'referenceSHA': args.expected_sha,
           'realMagoArchiveAndPostimage': True, 'original293PackagesRetained': True,
           'scope': 'Finite static input guard and marker checks only; no Cargo/compiler or atomic/security claim.'}
(O / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
print(json.dumps(summary))
