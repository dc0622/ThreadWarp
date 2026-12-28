#!/usr/bin/env python3
"""Build and verify the Finder kit in disposable homes. Never launch the desktop."""
import datetime
import hashlib
import io
import json
import os
import re
import shutil
import socket
import stat
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

if not __debug__:
    raise RuntimeError('Verification requires Python without -O')

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
verification = root / 'verification'
assert not dist.is_symlink() and not verification.is_symlink()
install, status, restore, enhanced = (
    '安装 ThreadWarp.command', '检查安装状态.command', '恢复安装前.command', '启动增强模式.command')
commands = {install, status, restore, enhanced}
node = shutil.which('node')
agy = shutil.which('agy')
if not node or (not agy and __name__ == '__main__'):
    raise RuntimeError('Both node and agy must be on PATH')
node = Path(node).resolve()
if agy:
    agy = Path(agy).resolve()
manifest_path = dist / 'manifest.sha256.json'
# A fresh source checkout has no artifacts. Never rebuild over a mismatched
# manifest, which could conceal a modified input to the distribution.
if not manifest_path.exists() and __name__ == '__main__':
    assert not manifest_path.is_symlink()
    subprocess.run([node, 'scripts/build.mjs'], cwd=root, check=True, timeout=120, stdout=subprocess.PIPE)
assert manifest_path.is_file() and not manifest_path.is_symlink()
manifest_bytes = manifest_path.read_bytes()
manifest = json.loads(manifest_bytes)
inventory = root / 'scripts/plugin-files.json'
assert inventory.resolve() == inventory and inventory.is_file(), 'Missing or linked plugin file list'
assert json.loads(inventory.read_text(encoding='utf-8')) == sorted(manifest['files']), 'Unexpected plugin file list'
version, plugin = manifest['version'], manifest['plugin']
assert plugin == 'conversation-recap-sidecar' and re.fullmatch(r'\d+\.\d+\.\d+', version)
archive = dist / f'{plugin}-v{version}.zip'
kit = dist / f'conversation-recap-mac-v{version}.zip'
assert manifest['displayName'] == 'ThreadWarp'
folder = f'ThreadWarp {version}'
files = {rel: root / rel for rel in (*commands, '安装说明.md', 'scripts/desktop-link.mjs',
                                    'scripts/manage.mjs', 'scripts/release.mjs')}
files.update({archive.name: archive, manifest_path.name: manifest_path})


def sha(data):
    return hashlib.sha256(data).hexdigest()


def tree(path):
    assert path.is_dir() and not path.is_symlink(), path
    result = {}
    for member in path.rglob('*'):
        assert not member.is_symlink(), member
        if member.is_dir() or member.name == '.DS_Store':
            continue
        assert member.is_file(), member
        result[member.relative_to(path).as_posix()] = sha(member.read_bytes())
    return result


for rel in manifest['files']:
    assert all(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*', part) for part in rel.split('/'))
    files['plugin/' + rel] = root / 'plugin' / rel
assert len(files) == 10 + manifest['fileCount']


def check_inputs():
    source = tree(root / 'plugin')
    assert sorted(source) == sorted(manifest['files']), 'Plugin file list changed'
    assert source == tree(dist / plugin) == manifest['files'], 'Plugin contents do not match the reviewed manifest'
    assert manifest_path.read_bytes() == manifest_bytes, 'Manifest changed during verification'
    assert inventory.resolve() == inventory and json.loads(inventory.read_bytes()) == sorted(source)


check_inputs()
assert archive.is_file() and not archive.is_symlink()
assert sha(archive.read_bytes()) == manifest['zipSha256'] and archive.stat().st_size == manifest['zipBytes']
with ZipFile(archive) as standard:
    assert sorted(standard.namelist()) == sorted(manifest['files'])
    for name in standard.namelist():
        assert sha(standard.read(name)) == manifest['files'][name]


def mode(rel):
    return stat.S_IFREG | (0o755 if rel in commands else 0o644)


def build():
    memory = io.BytesIO()
    with ZipFile(memory, 'w') as out:
        for rel, source in sorted(files.items()):
            assert source.is_file() and source.resolve() == source, rel
            data = source.read_bytes()
            if source != archive:
                text = data.decode('utf-8')
                assert text.strip() and '\0' not in text and str(root) not in text, rel
                assert not re.search(
                    r'/(?:Users|home|private/var/folders)/[\w.@+-][^/\n]*?/|[A-Z]:\\Users\\[^\\\s]+\\'
                    r'|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b'
                    r'|\b(?:sk-|ghp_|github_pat_|AIza)[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
                    r'|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b|\?(?:token|access_token|api_key)=[\w-]{8,}', text, re.I), rel
                assert not any(v in text for v in ['transcript contents below', '?token=', 'BEGIN PRIVATE KEY']), rel
            item = ZipInfo(folder + '/' + rel, (2026, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = mode(rel) << 16
            out.writestr(item, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    return memory.getvalue()


def snapshot(directory):
    # Include the inode and timestamps to catch even a byte-identical rewrite.
    result = {}
    for name, digest in tree(directory).items():
        info = (directory / name).stat()
        result[name] = (digest, info.st_ino, info.st_mode, info.st_mtime_ns)
    return result


def verify(base, with_sibling):
    home = base / 'home'
    local = home / '.local/bin'
    local.mkdir(parents=True)
    (local / 'agy').symlink_to(agy)
    (local / 'node').symlink_to(node)
    env = {'HOME': str(home), 'PATH': str(local) + ':/usr/bin:/bin',
           'TMPDIR': str(base) + '/', 'LANG': 'en_US.UTF-8'}

    def run(*args):
        return subprocess.run(args, cwd=base, check=True, capture_output=True,
                              timeout=120, env=env, text=True).stdout

    download = base / kit.name
    download.write_bytes(payload)
    app = base / 'extract' / folder
    run('/usr/bin/ditto', '-x', '-k', download, app.parent)
    assert tree(app) == {rel: sha(path.read_bytes()) for rel, path in files.items()}
    for command in commands:
        executable = app / command
        assert executable.stat().st_mode == mode(command) and os.access(executable, os.X_OK)
        run('/bin/zsh', '-fn', executable)

    # Run the extracted launcher only in its no-launch mode. A process listening
    # on loopback is not sufficient proof of an Antigravity session.
    def check_only(code, message, *args, remote=False):
        probe_env = dict(env)
        if remote:
            probe_env['SSH_CLIENT'] = 'localhost'
        result = subprocess.run([app / enhanced, '--check', *args], cwd=base, env=probe_env,
                                timeout=15, capture_output=True, text=True)
        assert result.returncode == code and message in result.stderr, (result.returncode, result.stderr)
        assert str(base) not in result.stdout + result.stderr
        if code == 1:
            assert '只读检查' in result.stdout and 'ThreadWarp 标准侧栏' in result.stderr
            assert '若已安装并启用插件' in result.stderr

    checkout = snapshot(app)
    profile = home / 'Library/Application Support/Antigravity'
    check_only(1, '没有确认可用的本机调试接口')
    check_only(2, '仅支持双击启动', '--unexpected')
    check_only(2, '仅支持本机操作', remote=True)
    assert not profile.exists()
    profile.mkdir(mode=0o700, parents=True)
    marker = profile / 'DevToolsActivePort'
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(1)
        marker.write_text(str(listener.getsockname()[1]) + '\n', encoding='ascii')
        marker.chmod(0o600)
        original = snapshot(profile)
        check_only(1, '没有确认可用的本机调试接口')
        listener.setblocking(False)
        try:
            connection, _ = listener.accept()
        except BlockingIOError:
            pass
        else:
            connection.close()
            raise AssertionError('Launcher contacted an unrelated process')
        assert snapshot(profile) == original and snapshot(app) == checkout
    marker.unlink()
    profile.rmdir()

    def launch(command):
        if command not in (install, status, restore):
            raise ValueError('Desktop launch is not part of release verification')
        return run(app / command)

    def registered():
        entries = json.loads(run(agy, 'plugin', 'list', '--json'))
        result = {entry['name']: entry for entry in entries}
        assert len(result) == len(entries)
        return result

    plugins = home / '.gemini/config/plugins'
    installed = plugins / plugin
    assert registered() == {}
    others = set()
    if with_sibling:
        # A standalone skills-only plugin registered by the real CLI. It has
        # no process, dependencies or account access and is never invoked.
        sibling = 'plain-text-review'
        others.add(sibling)
        source = base / sibling
        skill = source / 'skills/plain-text-review'
        skill.mkdir(parents=True)
        (source / 'plugin.json').write_text(json.dumps({
            'name': sibling, 'version': '1.0.0', 'displayName': 'Plain text review',
            'description': 'Check plain text for readability.', 'logo': 'logo.svg'}))
        (source / 'logo.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
                                         '<path d="M3 6h18M3 12h18M3 18h12" stroke="#275681" stroke-width="2"/></svg>')
        (skill / 'SKILL.md').write_text('---\nname: plain-text-review\ndescription: Review headings and paragraphs for clarity.\n---\n\nFlag unclear headings and long paragraphs.\n')
        assert not json.loads(run(agy, 'plugin', 'validate', source, '--strict', '--json'))['findings']
        run(agy, 'plugin', 'install', source)
        run(agy, 'plugin', 'disable', sibling)
        sibling_dir = plugins / sibling
        sibling_files = snapshot(sibling_dir)
        assert tree(source) == tree(sibling_dir)

    def verify_state(present):
        entries = registered()
        assert set(entries) == others | ({plugin} if present else set())
        if with_sibling:
            assert entries[sibling]['enabled'] is False and Path(entries[sibling]['path']) == sibling_dir
            assert snapshot(sibling_dir) == sibling_files
        assert installed.exists() == present
        if present:
            entry = entries[plugin]
            assert entry['version'] == version and entry['enabled'] is True and Path(entry['path']) == installed
            assert tree(installed) == manifest['files']

    verify_state(False)
    fresh = launch(status)
    assert '尚未安装 ThreadWarp' in fresh and install in fresh and not (app / '.local-backups').exists(), fresh
    for message in (launch(install), launch(status)):
        assert 'ThreadWarp ' + version in message and '概览 → 插件' in message and enhanced in message, message
        assert '输入框旁的 W' not in message, message
        assert '另存未发送的草稿' in message and '等回复结束' in message and '⌘Q' in message, message
    verify_state(True)
    validation = json.loads(run(agy, 'plugin', 'validate', installed, '--strict', '--json'))
    assert not validation['findings'] and validation['components']['sidecars'] == 1
    first = snapshot(installed)
    backups = app / '.local-backups'
    saved = snapshot(backups)
    assert saved

    # Finder starts outside the extraction folder and need not inherit a
    # terminal's PATH. Failures must preserve both the live copy and receipt.
    def refused(command, *expected):
        args = ['--check'] if command == enhanced else []
        result = subprocess.run([app / command, *args], cwd=base, env=dict(env, PATH='/usr/bin:/bin'),
                                timeout=15, capture_output=True, text=True)
        assert result.returncode > 0 and all(s in result.stderr for s in expected), result
        assert not any(s in result.stdout + result.stderr for s in
                       (str(base), 'ERR_MODULE_NOT_FOUND', 'ENOENT', 'node:internal')), result
        assert snapshot(installed) == first and snapshot(backups) == saved

    for tool, target, faulty in [('node', node, 'false'), ('agy', agy, 'false'), ('agy', agy, 'true')]:
        binary = local / tool
        assert binary.is_symlink() and binary.resolve() == target
        binary.unlink()
        try:
            binary.symlink_to('/usr/bin/' + faulty)
            for command in (install, status, restore):
                refused(command, tool, '~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin')
            if tool == 'node':
                refused(enhanced, 'Node.js 22.4', '~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin')
        finally:
            binary.unlink(missing_ok=True)
            binary.symlink_to(target)
    for rel in ('scripts/manage.mjs', 'scripts/release.mjs', 'plugin/bridge/host.mjs'):
        missing = app / rel
        stored = base / 'withdrawn-module'
        missing.rename(stored)
        try:
            for command in (install, status, restore):
                refused(command, '安装包不完整', '保留原安装文件夹', '隐藏备份', '同版本')
            if rel == 'plugin/bridge/host.mjs':
                refused(enhanced, '保留原安装文件夹', '隐藏备份', '同版本')
        finally:
            stored.rename(missing)
    verify_state(True)
    assert snapshot(installed) == first and snapshot(backups) == saved
    assert 'ThreadWarp ' + version in launch(install)
    verify_state(True)
    assert snapshot(installed) == first and snapshot(backups) == saved
    assert 'ThreadWarp 已移除' in launch(restore)
    verify_state(False)
    assert 'ThreadWarp 已移除' in launch(status)
    # Restore saves a snapshot of the version being removed. Previous records
    # must survive unchanged, and failed installations must preserve both.
    restored = snapshot(backups)
    assert saved.items() <= restored.items()
    snapshots = list((backups / 'versions').iterdir())
    assert len(snapshots) == 1 and tree(snapshots[0]) == manifest['files']
    # A partial extraction must explain which file to restore in the original
    # kit. Never transfer the installation receipt into a second directory.
    for rel in (archive.name, manifest_path.name, 'plugin/plugin.json'):
        missing = app / rel
        saved_file = base / 'temporary-missing-file'
        missing.rename(saved_file)
        try:
            launch(install)
        except subprocess.CalledProcessError as exc:
            assert '安装包缺少' in exc.stderr and rel in exc.stderr and 'ENOENT' not in exc.stderr
            assert '保留原安装文件夹' in exc.stderr and '同版本' in exc.stderr
        else:
            raise AssertionError('Incomplete Mac kit was installed')
        finally:
            saved_file.rename(missing)
        verify_state(False)
        assert snapshot(backups) == restored
    for path in (app / 'plugin/README.md', app / archive.name):
        original = path.read_bytes()
        path.write_bytes(original + b'\nmodified\n')
        try:
            launch(install)
        except subprocess.CalledProcessError as exc:
            assert '不一致' in exc.stderr, exc.stderr
            assert '保留原安装文件夹' in exc.stderr and '重新下载' in exc.stderr and '新文件夹' in exc.stderr
        else:
            raise AssertionError('Modified release unexpectedly accepted')
        path.write_bytes(original)
        verify_state(False)
        assert snapshot(backups) == restored


payload = build()
assert payload == build()
with ZipFile(io.BytesIO(payload)) as package:
    assert package.namelist() == [folder + '/' + rel for rel in sorted(files)]
    for rel, source in files.items():
        member = package.getinfo(folder + '/' + rel)
        assert member.external_attr >> 16 == mode(rel)
        assert package.read(member) == source.read_bytes()


# Importing this module builds and verifies the archive in memory only.
# Publishing always requires the full isolated CLI and launcher checks.
def publish():
    with tempfile.TemporaryDirectory(prefix='recap-mac-') as tmp:
        base = Path(tmp).resolve()
        verify(base / 'clean', False)
        verify(base / 'coexist', True)
    check_inputs()
    assert payload == build(), 'Sources changed during verification'
    report = {
        'testedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'version': version,
        'package': kit.name, 'sha256': sha(payload), 'bytes': len(payload), 'files': len(files),
        'standardSha256': manifest['zipSha256'], 'reproducible': True,
        'isolation': 'real agy, separate empty HOME and HOME with a disabled skills plugin',
        'launchers': sorted(commands), 'syntaxAndModeOnly': [], 'readOnlyChecked': [enhanced], 'desktopLaunched': False,
        'checks': ['allowlist and per-file digests', 'deterministic build', 'ditto extraction and exact member modes',
                   'four launcher syntax and permissions', 'clean install and status', 'strict CLI validation of installed plugin',
                   'all installed files', 'idempotent reinstall and backup preservation', 'restore and removal',
                   'unrelated plugin files and disabled state preserved', 'modified plugin refused', 'modified archive refused',
                   'missing archive, manifest and plugin.json reported with backups preserved',
                   'Finder tool failures explain lookup paths and preserve the live plugin and backups',
                   'missing manager, release or bridge module fails with recovery guidance',
                   'quit advice protects unsent drafts and waits for replies',
                   'read-only launcher rejects invalid arguments, remote use and absent port',
                   'unrelated loopback listener not contacted, launcher and profile unchanged']
    }
    verification.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dist) as stage:
        package_path = Path(stage) / kit.name
        record = Path(stage) / 'mac-package-check.json'
        package_path.write_bytes(payload)
        record.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n')
        assert package_path.read_bytes() == payload and json.loads(record.read_bytes()) == report
        output = verification / record.name
        for path in (kit, output):
            assert not path.is_symlink() and (not path.exists() or path.is_file()), 'Invalid release destination'
        # Preserve the last matching pair if replacing the report fails.
        previous = Path(stage) / 'previous.zip'
        if kit.exists():
            os.link(kit, previous)
        os.replace(package_path, kit)
        try:
            os.replace(record, output)
        except OSError:
            if previous.exists():
                os.replace(previous, kit)
            else:
                kit.unlink()
            raise
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    publish()
