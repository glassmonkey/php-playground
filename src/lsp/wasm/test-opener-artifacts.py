"""Finite Cargo-message binding controls; fake files are never compiled or executed."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('binding', Path(__file__).with_name('opener-artifacts.py'))
sut = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sut)


class BindingTests(unittest.TestCase):
    def fixture(self, directory):
        root = Path(directory)
        workspace, target, home = root / 'workspace', root / 'target', root / 'cargo-home'
        deps = target / 'debug/deps'
        deps.mkdir(parents=True)
        messages, packages, expected = [], [], {}
        names = ['mago_syntax', 'mago_syntax_core', 'mago_database', 'mago_allocator', 'mago_span', 'serde_json']
        profile = {'opt_level': '0', 'debuginfo': 0, 'debug_assertions': True,
                   'overflow_checks': True, 'test': False}
        for name in names:
            package = name.replace('_', '-') if name != 'serde_json' else name
            version = '1.0.154' if name == 'serde_json' else '1.58.2'
            if name == 'mago_syntax':
                folder = workspace / 'mago-syntax'
                package_id = 'path+' + folder.as_uri() + '#1.58.2'
                lock = f'[[package]]\nname="{package}"\nversion="{version}"\n'
            else:
                folder = home / 'registry/src/index.crates.io-fixed' / (package + '-' + version)
                source = 'registry+https://github.com/rust-lang/crates.io-index'
                package_id = source + '#' + package + '@' + version
                lock = f'[[package]]\nname="{package}"\nversion="{version}"\nsource="{source}"\nchecksum="fixed-unit-fixture"\n'
            folder.mkdir(parents=True)
            (folder / 'Cargo.toml').write_text('[package]\nname="'+package+'"\nversion="'+version+'"\n')
            packages.append(lock)
            library = deps / ('lib' + name + '-123abc.rlib')
            body = ('authored fake output for ' + name).encode()
            library.write_bytes(body)
            expected[name] = hashlib.sha256(body).hexdigest()
            features = ['alloc', 'default', 'indexmap', 'preserve_order', 'std'] if name == 'serde_json' else ['default']
            messages.append({'reason': 'compiler-artifact', 'package_id': package_id,
                             'manifest_path': str(folder / 'Cargo.toml'),
                             'target': {'name': name, 'kind': ['lib'], 'crate_types': ['lib'], 'src_path': str(folder / 'src/lib.rs')},
                             'profile': dict(profile), 'features': features,
                             'filenames': [str(library)], 'executable': None, 'fresh': False})
        folder = workspace / 'phpantom-source'
        folder.mkdir()
        (folder / 'Cargo.toml').write_text('[package]\nname="phpantom_lsp"\nversion="0.11.1"\n')
        (workspace / 'Cargo.lock').write_text('\n'.join(packages))
        executable = deps / 'phpantom_lsp-abc123'
        executable.write_bytes(b'authored fake consumer; never executed')
        messages.append({'reason': 'compiler-artifact', 'package_id': 'path+' + folder.as_uri() + '#phpantom_lsp@0.11.1',
                         'manifest_path': str(folder / 'Cargo.toml'),
                         'target': {'name': 'phpantom_lsp', 'kind': ['lib'], 'crate_types': ['lib']},
                         'profile': dict(profile, test=True), 'features': ['default', 'mimalloc'],
                         'filenames': [str(executable)], 'executable': str(executable), 'fresh': False})
        messages.append({'reason': 'build-finished', 'success': True})
        return root, workspace, target, home, messages, expected

    def select(self, state, messages):
        root, workspace, target, home, _, _ = state
        log = root / 'cargo.jsonl'
        log.write_text(''.join(json.dumps(m, separators=(',', ':')) + '\n' for m in messages))
        return sut.select(log, workspace, target, home)

    def test_valid_duplicate_notification_and_unreferenced_directory_artifact(self):
        with tempfile.TemporaryDirectory() as directory:
            state = self.fixture(directory)
            messages = state[4]
            duplicate = copy.deepcopy(messages[0])
            duplicate['fresh'] = True
            messages.insert(1, duplicate)
            # A different file in the directory has no authority over this Cargo invocation.
            (state[2] / 'debug/deps/libmago_syntax-deadbeef.rlib').write_bytes(b'other consumer graph')
            binding = self.select(state, messages)
            self.assertEqual({k: v['sha256'] for k, v in binding['libraries'].items()}, state[5])
            self.assertEqual(binding['duplicateNotifications']['mago_syntax'], 1)
            sut.verify(binding)

    def test_distinct_instances_and_wrong_artifacts_fail_before_link(self):
        for mutation in ['distinct-instance', 'package', 'manifest', 'profile', 'features',
                         'target', 'outside-path', 'missing', 'consumer', 'unfinished']:
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                state = self.fixture(directory)
                messages = state[4]
                if mutation == 'distinct-instance':
                    other = copy.deepcopy(messages[0])
                    path = state[2] / 'debug/deps/libmago_syntax-deadbeef.rlib'
                    path.write_bytes(b'different compiled instance')
                    other['filenames'] = [str(path)]
                    messages.insert(1, other)
                elif mutation == 'package':
                    messages[0]['package_id'] = messages[0]['package_id'].replace('1.58.2', '1.58.3')
                elif mutation == 'manifest':
                    messages[0]['manifest_path'] = str(state[0] / 'foreign/Cargo.toml')
                elif mutation == 'profile':
                    messages[0]['profile']['opt_level'] = '3'
                elif mutation == 'features':
                    messages[0]['features'].append('serde')
                elif mutation == 'target':
                    messages[0]['target']['kind'] = ['custom-build']
                elif mutation == 'outside-path':
                    messages[0]['filenames'] = [str(state[0] / 'libmago_syntax-123abc.rlib')]
                elif mutation == 'missing':
                    messages.pop(0)
                elif mutation == 'consumer':
                    messages[-2]['package_id'] = 'wrong consumer'
                else:
                    messages[-1]['success'] = False
                sentinel = state[0] / 'link-sentinel'
                with self.assertRaises((ValueError, KeyError, OSError)):
                    self.select(state, messages)
                    sentinel.write_text('link must not run')
                self.assertFalse(sentinel.exists())

    def test_bound_bytes_and_log_cannot_change_after_selection(self):
        for mutation in ['rlib', 'manifest', 'consumer', 'log']:
            with self.subTest(mutation=mutation), tempfile.TemporaryDirectory() as directory:
                state = self.fixture(directory)
                binding = self.select(state, state[4])
                path = {'rlib': Path(binding['libraries']['mago_syntax']['path']),
                        'manifest': Path(binding['libraries']['mago_syntax']['artifact']['manifest_path']),
                        'consumer': Path(binding['consumer']['executable']),
                        'log': Path(binding['cargoLog'])}[mutation]
                path.write_bytes(path.read_bytes() + b'tampered')
                with self.assertRaises(ValueError):
                    sut.verify(binding)


if __name__ == '__main__':
    unittest.main(verbosity=2)
