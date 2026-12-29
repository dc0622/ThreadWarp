#!/usr/bin/env python3
"""Offline packaging regressions. Writes only in a disposable .work checkout."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile

if not __debug__:
    raise RuntimeError('Distribution checks require Python without -O')

ROOT = Path(__file__).resolve().parents[1]
# Import the actual pre-publication packager. Its CLI/installation verification
# belongs to the real release gate, never to this browser-free offline check.
MAC = """import runpy
m = runpy.run_path('scripts/package-mac.py')
m['kit'].write_bytes(m['payload'])
"""


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot(directory):
    result = {}
    for path in directory.rglob('*'):
        if path.is_symlink():
            raise ValueError('Link in distribution')
        info = path.stat()
        result[path.relative_to(directory)] = (info.st_ino, info.st_mode, info.st_mtime_ns,
                                                None if path.is_dir() else digest(path))
    return result


def unpack(package, folder, expected, commands, destination):
    prefix = folder + '/' if folder else ''
    destination.mkdir()
    with zipfile.ZipFile(package) as archive:
        assert archive.testzip() is None
        assert sorted(archive.namelist()) == sorted(prefix + name for name in expected)
        for rel, data in expected.items():
            info = archive.getinfo(prefix + rel)
            mode = stat.S_IFREG | (0o755 if rel in commands else 0o644)
            assert info.external_attr >> 16 == mode, rel
            assert Path(archive.extract(info, destination)).read_bytes() == data, rel
    return len(expected)


def check_release(base, packages, counts, version):
    # Exercise the verifier delivered in the source ZIP. Give it only the
    # release ZIPs, a fresh home and no tools on PATH.
    source = packages['source']
    checkout = base/'source'/source.stem
    dist = checkout/'dist'
    home, temp = base/'verify-home', base/'verify-tmp'
    for directory in (dist, home, temp):
        directory.mkdir()
    env = {'HOME': str(home), 'PATH': '', 'TMPDIR': str(temp)+'/', 'LANG': 'en_US.UTF-8'}
    for package in packages.values():
        shutil.copyfile(package, dist/package.name)
    hashes = {p.name: digest(p) for p in sorted(packages.values())}
    members = {p.name: counts[key] for key, p in packages.items()}
    sums = dist/'SHA256SUMS'
    expected = ''.join(value+'  '+name+'\n' for name, value in hashes.items()).encode('ascii')
    rejected = []

    def run(status=None, *, write=False, failure=None, core_only='portable' not in packages):
        before = snapshot(dist)
        args = [sys.executable, '-IB', 'scripts/verify-release.py']
        if core_only:
            args.append('--core-only')
        if write:
            args.append('--write-checksums')
        proc = subprocess.run(args, cwd=checkout, capture_output=True, text=True, timeout=30, env=env)
        after = snapshot(dist)
        if failure:
            assert proc.returncode == 1 and not proc.stdout and failure in proc.stderr, (failure, proc.stderr)
            assert after == before, 'Rejected verification changed an artifact or checksum'
            return
        assert proc.returncode == 0 and not proc.stderr, proc.stderr
        report = json.loads(proc.stdout)
        assert report['version'] == version and report['files'] == members and report['sha256'] == hashes
        assert report['checksums'] == status, report
        if status in ('created', 'updated'):
            assert sums.read_bytes() == expected and stat.S_IMODE(sums.stat().st_mode) == 0o644
            if status == 'updated':
                assert before[Path(sums.name)][0] != sums.stat().st_ino, 'Checksum was overwritten in place'
            before.pop(Path(sums.name), None)
            after.pop(Path(sums.name))
        assert after == before, 'Verification unexpectedly rewrote files'

    def reject(label, reason):
        for write in (False, True):
            run(write=write, failure=reason)
        rejected.append(label)

    if 'portable' not in packages:
        run(core_only=False, write=True, failure='缺少文件或路径包含链接 conversation-recap-windows-portable-x64')
    else:
        run(core_only=True, write=True, failure='dist 含其他版本或未列出的文件')
    run('absent')
    run('created', write=True)
    run('verified')
    run('verified', write=True)
    # Keep a well-formed but outdated checksum file throughout the bad cases.
    # A --write-checksums implementation must not replace it before validating.
    stale = (b'0' if expected[:1] != b'0' else b'1') + expected[1:]
    sums.write_bytes(stale)
    run(failure='SHA256SUMS 与发布包不一致')

    if 'portable' in packages:
        package = packages['portable']
        target = dist/package.name
        reader = runpy.run_path(str(checkout/'scripts/package-portable.py'))
        inputs = reader['SOURCE']['sources']()
        lock = json.loads(inputs[reader['LOCK']])
        folder = 'ThreadWarp-Reader-x64-' + version
        files, streams = reader['runtime_files'](package.read_bytes(), lock, folder + '/runtime/')
        kit = reader['reader_files'](inputs, files, version, lock['version'])
        assert reader['archive'](kit, folder, streams) == package.read_bytes()
        # Recreate valid headers for a changed launcher / license stream.
        # The runtime pins must hold even when the manifest is not trusted.
        for path in ('Read.cmd', 'reader.json', 'runtime/LICENSE', 'runtime/node.exe'):
            if path.startswith('runtime/'):
                content = streams[path]
                modified = {**streams, path: bytes([content[0] ^ 1]) + content[1:]}
                target.write_bytes(reader['archive'](kit, folder, modified))
                reject('portable/'+path, 'ZIP 完整性')
            else:
                content = kit[path]
                modified = {**kit, path: bytes([content[0] ^ 1]) + content[1:]}
                target.write_bytes(reader['archive'](modified, folder, streams))
                reject('portable/'+path, '文件与源码不一致')
        shutil.copyfile(package, target)
        del modified, content, files, streams, kit

    # Rewrite a single member, keeping valid ZIP headers and CRCs so rejection
    # must come from comparing the package with the trusted source inventory.
    mac = 'ThreadWarp '+version+'/'
    windows = 'ThreadWarp-Windows-'+version+'/'
    for key, member, change, reason in (
        ('standard', 'README.md', 'content', '文件与源码不一致'),
        ('mac', mac+packages['standard'].name, 'embedded-zip', '文件与源码不一致'),
        ('mac', mac+'manifest.sha256.json', 'embedded-manifest', '文件与源码不一致'),
        ('mac', mac+'安装 ThreadWarp.command', 'mode', '文件类型或权限不符'),
        ('windows', windows+'Read.cmd', 'launcher', '文件与源码不一致'),
        ('windows', windows+'windows-upgrades.json', 'upgrade-map', '文件与源码不一致'),
        ('windows', windows+'plugin/README.md', 'plugin', '文件与源码不一致'),
        ('windows', windows+'scripts/windows/reader.mjs', 'reader', '文件与源码不一致'),
        ('source', source.stem+'/README.md', 'path', 'ZIP 文件列表或顺序不符'),
        ('source', source.stem+'/scripts/check-distribution.py', 'content', '文件与源码不一致'),
    ):
        package = packages[key]
        target = dist/package.name
        with zipfile.ZipFile(package) as original, zipfile.ZipFile(target, 'w') as changed:
            assert member in original.namelist()
            for info in original.infolist():
                data = original.read(info)
                if info.filename == member:
                    if change == 'mode':
                        info.external_attr = (stat.S_IFREG | 0o644) << 16
                    elif change == 'path':
                        info.filename += '.bak'
                    else:
                        data = bytes([data[0] ^ 1]) + data[1:]
                changed.writestr(info, data)
        reject(key+'/'+change, reason)
        shutil.copyfile(package, target)

    backup = dist/'.local-backups'
    backup.mkdir()
    shutil.copyfile(sums, backup/sums.name)
    reject('extra-backup', 'dist 含其他版本或未列出的文件')
    assert (backup/sums.name).read_bytes() == stale
    shutil.rmtree(backup)
    saved = base/'previous-checksums'
    os.link(sums, saved)
    reject('linked-checksums', '文件有多个链接或过大')
    assert sums.samefile(saved) and saved.read_bytes() == stale
    saved.unlink()
    run('updated', write=True)
    run('verified')
    assert not (checkout/'verification').exists() and not any(temp.iterdir())
    return {'rejected': rejected, 'staleChecksumsRejected': True, 'priorFilesIntact': True,
            'atomicReplacement': True, 'repeatWriteUnchanged': True}


def check(base, node_zip=None):
    recipe = runpy.run_path(str(ROOT/'scripts/package-source.py'))
    inputs = recipe['sources']()
    assert {'scripts/check-headline.mjs', 'scripts/check-host.mjs'} <= inputs.keys()
    root = base/'checkout'
    for name, data in inputs.items():
        path = root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    # Local scratch documents and early proposals must never change the source
    # inventory. unpack() below compares the ZIP with the original inputs.
    (root/'docs/private-draft.md').write_text('Unpublished draft\n')
    proposal = root/'.agents/notes/proposed/2026-12-29-draft.md'
    proposal.parent.mkdir(parents=True, exist_ok=True)
    note = next(path for path in sorted(inputs) if path.startswith('.agents/notes/implemented/'))
    proposal.write_bytes(inputs[note].replace(b'Status: implemented', b'Status: proposed'))
    tools, home = base/'tools', base/'home'
    tools.mkdir()
    home.mkdir()
    for name in ('node', 'zip', 'unzip', 'zsh'):
        exe = shutil.which(name)
        if not exe and name == 'zsh':
            continue
        assert exe, 'Required executable missing: ' + name
        (tools/name).symlink_to(Path(exe).resolve())
    env = {'HOME': str(home), 'PATH': str(tools) + ':/usr/bin:/bin', 'LANG': 'en_US.UTF-8',
           'TZ': 'UTC', 'TMPDIR': str(base)+'/', 'RECAP_DISABLE_OS_CLIPBOARD': '1'}
    jobs = {'standard': [str(tools/'node'), 'scripts/build.mjs'],
            'mac': [sys.executable, '-IB', '-c', MAC],
            'windows': [sys.executable, '-IB', 'scripts/package-windows.py'],
            'source': [sys.executable, '-IB', 'scripts/package-source.py']}
    if node_zip:
        jobs['portable'] = [sys.executable, '-IB', 'scripts/package-portable.py', str(node_zip)]

    def run(key, failure=None, **overrides):
        proc = subprocess.run(jobs[key], cwd=root, capture_output=True, text=True, timeout=180,
                              env={**env, **overrides})
        if failure is None:
            assert proc.returncode == 0, (key, proc.stderr[-1400:])
            if key == 'source':
                assert '"validatedPairs":' in proc.stdout, 'Missing headline verification'
        else:
            assert proc.returncode != 0 and failure in proc.stderr, (key, failure, proc.stderr[-1000:])

    dist = root/'dist'
    for key in jobs:
        run(key)
    metadata = dist/'manifest.sha256.json'
    manifest = json.loads(metadata.read_bytes())
    version = manifest['version']
    standard = dist/f'conversation-recap-sidecar-v{version}.zip'
    mac = dist/f'conversation-recap-mac-v{version}.zip'
    windows = dist/f'conversation-recap-windows-v{version}.zip'
    source = dist/f'conversation-recap-source-v{version}.zip'
    assert digest(standard) == manifest['zipSha256']
    packed = {name.removeprefix('plugin/'): data for name, data in inputs.items() if name.startswith('plugin/')}
    assert manifest['files'] == {name: hashlib.sha256(data).hexdigest() for name, data in packed.items()}
    commands = recipe['COMMANDS']
    kit = {name: data for name, data in inputs.items() if name in commands or name.startswith('plugin/')
           or name in ('安装说明.md', 'scripts/manage.mjs', 'scripts/desktop-link.mjs', 'scripts/release.mjs')}
    kit.update({f.name: f.read_bytes() for f in (standard, metadata)})
    win_recipe = runpy.run_path(str(root/'scripts/package-windows.py'))
    win_kit = win_recipe['windows_files'](inputs, metadata.read_bytes())
    cmd_files = {'Install.cmd', 'Status.cmd', 'Restore.cmd', 'Preview.cmd', 'Read.cmd'}
    assert win_kit.keys() == {'plugin/'+name for name in packed} | cmd_files | {
        'README.txt', 'windows-upgrades.json', 'manifest.sha256.json', 'scripts/preview.mjs',
        'scripts/windows/launch.mjs', 'scripts/windows/reader.mjs', 'scripts/windows/paths.mjs', 'scripts/windows/manage-windows.mjs'}
    for filename in cmd_files:
        script = win_kit[filename].decode('ascii')
        assert '\r\n' in script and '\n' not in script.replace('\r\n', '')
        assert 'TW_ACTION' not in script and ('" '+filename[:-4].lower()+' %TW_CHECK%') in script
    upgrades = json.loads(win_kit['windows-upgrades.json'])
    baselines = json.loads(subprocess.check_output(
        [str(tools/'node'), 'scripts/windows/check-native.mjs', '--list-baselines'],
        cwd=root, env=env, timeout=15))
    assert [b['version'] for b in baselines] == list(upgrades), 'Windows upgrade coverage differs from the shipped kit'
    for entry in baselines:
        assert entry['file'] == f"conversation-recap-sidecar-v{entry['version']}.zip"
        assert re.fullmatch(r'[a-f0-9]{64}', entry['sha256'])
    for baseline in ['0.8.0','0.9.0','0.10.0','0.11.0']:
        assert baseline in upgrades and upgrades[baseline].encode() in inputs['scripts/manage.mjs']
    counts = {
        'standard': unpack(standard, '', packed, set(), base/'standard'),
        'mac': unpack(mac, 'ThreadWarp '+version, kit, commands, base/'mac'),
        'windows': unpack(windows, 'ThreadWarp-Windows-'+version, win_kit, set(), base/'windows'),
        'source': unpack(source, source.stem, inputs, commands, base/'source'),
    }
    if sys.platform == 'darwin':
        location = base/'ditto'
        subprocess.run(['/usr/bin/ditto', '-x', '-k', mac, location], env=env, check=True, timeout=30)
        extracted = location/('ThreadWarp '+version)
        assert {p.relative_to(extracted).as_posix(): p.read_bytes()
                for p in extracted.rglob('*') if p.is_file()} == kit
        assert all(os.access(extracted/name, os.X_OK) for name in commands)

    packages = {'standard': standard, 'mac': mac, 'windows': windows, 'source': source}
    if node_zip:
        reader = runpy.run_path(str(root/'scripts/package-portable.py'))
        reader_zip = dist/reader['VERIFY']['portable_name'](version)
        folder, files, payload = reader['assemble'](inputs, version, node_zip.read_bytes(), embedded=False)
        assert reader_zip.read_bytes() == payload
        assert {f for f in files if f.endswith('.cmd')} == {'Preview.cmd', 'Read.cmd'}
        assert not {'plugin/plugin.json', 'windows-upgrades.json', 'scripts/windows/manage-windows.mjs'} & files.keys()
        assert {f for f in files if f.startswith('runtime/')} == {'runtime/LICENSE', 'runtime/node.exe'}
        assert json.loads(files['reader.json'])['files'] == {
            f: hashlib.sha256(content).hexdigest() for f, content in files.items() if f != 'reader.json'}
        counts['portable'] = unpack(reader_zip, folder, files, set(), base/'portable')
        packages['portable'] = reader_zip
        del files, payload
    hashes = {file.name: digest(file) for file in (*packages.values(), metadata)}
    for key in jobs:
        run(key, TZ='Asia/Shanghai')
    assert hashes == {name: digest(dist/name) for name in hashes}
    good = snapshot(dist)
    rejected = []
    if node_zip:
        bad = base/'truncated-node.zip'
        bad.write_bytes(node_zip.read_bytes()[:512])
        jobs['portable'][-1] = str(bad)
        run('portable', 'Unexpected Windows Node.js size or SHA-256')
        assert snapshot(dist) == good
        jobs['portable'][-1] = str(node_zip)
        rejected.append('portable/runtime-digest')
    # Simulate another edit between staging and the final source recheck.
    # The previous ZIP (including inode and timestamp) and dist must survive.
    verify = runpy.run_path(str(root/'scripts/verify-release.py'))
    variants = {'windows': {}}
    if node_zip:
        variants['portable'] = {'node_zip': node_zip, 'reader': reader['prepare']}
    for key, options in variants.items():
        snapshots = iter([inputs, {**inputs, 'README.md': inputs['README.md'] + b'\n'}])
        try:
            win_recipe['build']({**recipe, 'sources': lambda: next(snapshots)}, verify, **options)
        except ValueError as error:
            assert 'changed during' in str(error), str(error)
        else:
            raise AssertionError(key + ' published despite a late source change')
        assert snapshot(dist) == good, 'A late edit changed a previous release'
        rejected.append(key + '/late-source')
    for name, reasons in [
        ('plugin/local-notes.txt', {key: 'Plugin file list changed' for key in jobs}),
        ('plugin/README.md', {'standard': 'Hygiene gate failed (email)', 'mac': 'Plugin contents do not match',
                              'windows': 'Unexpected private, binary or empty content',
                              **({'portable': 'Unexpected private, binary or empty content'} if node_zip else {}),
                              'source': 'Unexpected private, binary or empty content'}),
    ]:
        path = root/name
        if name in inputs:
            address = b'review' + bytes([64]) + b'example.invalid'
            path.write_bytes(inputs[name] + b'\n' + address + b'\n')
        else:
            path.write_text('Private release notes\n')
        # Check all builders by name, including on macOS Python 3.9.
        assert jobs.keys() == reasons.keys(), 'Missing negative case for a release builder'
        for key, reason in reasons.items():
            run(key, reason)
            assert good == snapshot(dist), 'Failed package attempt modified a prior release'
            rejected.append(key + '/' + path.name)
        if name in inputs:
            path.write_bytes(inputs[name])
        else:
            path.unlink()

    manager = root/'scripts/manage.mjs'
    original = manager.read_bytes()
    for key in (b'release_0_3_7', b'release_0_3_8', b'release_0_3_9', b'release_0_3_10'):
        line, = [row for row in original.splitlines(True) if row.startswith(b'export const ' + key + b'=')]
        unlisted = original.replace(b',' + key + b',', b',').replace(b',' + key + b']', b']')
        assert unlisted != original
        for label, broken in [('set', unlisted), ('export', original.replace(line, b'')),
                              ('both', unlisted.replace(line, b''))]:
            manager.write_bytes(broken)
            run('source', '旧版升级记录')
            assert good == snapshot(dist), 'Invalid upgrade history changed a prior release'
            rejected.append('source/' + key.decode() + '/' + label)
        manager.write_bytes(original)

    # A stale standard manifest must never produce a plausible Windows kit.
    saved_manifest = base/'correct-manifest'
    metadata.rename(saved_manifest)
    metadata.write_bytes(saved_manifest.read_bytes() + b' ')
    stale = snapshot(dist)
    run('windows', 'Standard ZIP manifest mismatch')
    if node_zip:
        run('portable', 'Standard ZIP manifest mismatch')
        rejected.append('portable/stale-manifest')
    assert stale == snapshot(dist)
    rejected.append('windows/stale-manifest')
    metadata.unlink()
    saved_manifest.rename(metadata)
    assert good == snapshot(dist)
    run('standard', 'ENOENT', PATH=str(home))
    assert good == snapshot(dist), 'Missing zip command destroyed prior artifacts'
    # Force failure at the final rename boundary, after the other two moves.
    saved = base/'prior-manifest'
    metadata.rename(saved)
    metadata.mkdir()
    run('standard', 'Unexpected release output type')
    metadata.rmdir()
    saved.rename(metadata)
    assert good == snapshot(dist), 'Failed manifest publication left a partial release'
    release = check_release(base, packages, counts, version)
    assert good == snapshot(dist), 'Verification tests changed the original release'
    assert not (root/'verification').exists()
    print(json.dumps({'members': counts, 'reproducible': True, 'rejected': rejected, 'priorReleaseIntact': True,
                      'compressorFailure': 'preserved', 'publishFailure': 'rolled back', 'sha256': hashes,
                      'releaseVerification': release}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--node-zip', type=Path, help='Include portable tests using the pinned, local Windows x64 ZIP')
    args = parser.parse_args()
    work = ROOT/'.work'
    if work.is_symlink():
        raise ValueError('Refuse a linked test directory')
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='distribution-', dir=work) as temp:
        check(Path(temp), args.node_zip.absolute() if args.node_zip else None)
