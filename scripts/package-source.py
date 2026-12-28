#!/usr/bin/env python3
"""Create and test a clean, reproducible source archive without publishing it."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
COMMANDS = {'安装 ThreadWarp.command', '检查安装状态.command', '恢复安装前.command', '启动增强模式.command'}
DOCS = {'README.md', '安装说明.md', 'LICENSE.md', 'CONTRIBUTING.md', 'SECURITY.md', 'MAINTAINING.md', 'CHANGELOG.md'}
SCRIPTS = {
    'build.mjs', 'manage.mjs', 'release.mjs', 'desktop-link.mjs', 'package-mac.py', 'package-source.py', 'test-public.mjs',
    'verify-release.py', 'check-distribution.py', 'check-docs.py',
    'prepare-next.mjs', 'check-version.mjs', 'doc-images.json', 'test-browser.cjs', 'check-interactions.cjs', 'check-stop.cjs',
    'check-source.mjs', 'check-bridge.mjs', 'check-navigation.cjs', 'check-editorial.mjs', 'check-usage.mjs',
    'recap-cases.mjs', 'plugin-files.json', 'check-paragraphs.mjs', 'check-headline.mjs', 'check-host.mjs', 'check-privacy.mjs', 'check-selection.mjs', 'test-shell.cjs',
}
IMAGES = {'docs/images/' + name + '.png' for name in
          ('recap', 'search', 'dark', 'keyword-menu', 'source-highlight', 'entry-wide', 'entry-compact')}
PANE = 'plugin/sidecars/recap_pane/'
inventory = ROOT / 'scripts/plugin-files.json'
if inventory.resolve() != inventory or not inventory.is_file():
    raise ValueError('Missing or linked plugin file list')
relative = json.loads(inventory.read_text(encoding='utf-8'))
if not isinstance(relative, list) or relative != sorted(set(relative)) or not all(
        re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', part) for rel in relative for part in rel.split('/')):
    raise ValueError('Invalid plugin file list')
PLUGIN = {'plugin/' + name for name in relative}
FILES = DOCS | COMMANDS | PLUGIN | IMAGES | {'scripts/' + script for script in SCRIPTS}
FORBIDDEN = re.compile(
    r'/(?:Users|home|private/var/folders)/[\w.@+-][^/\n]*?/|[A-Z]:\\Users\\[^\\\s]+\\'
    r'|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b'
    r'|\b(?:sk-|ghp_|github_pat_|AIza)[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
    r'|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b|\?(?:token|access_token|api_key)=[\w-]{8,}', re.I)
IMPORTS = re.compile(r'''(?:(?<!['"])\b(?:from|import)\s*|\b(?:require|import)\s*\(\s*)['"]([^'"]+)['"]''')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sources():
    require((ROOT/'plugin').resolve() == ROOT/'plugin', 'Refusing a linked plugin directory')
    hashes = ROOT / 'scripts/doc-images.json'
    require(hashes.resolve() == hashes and hashes.is_file(), 'Missing or linked image manifest')
    approved = json.loads(hashes.read_text(encoding='utf-8'))
    require(isinstance(approved, dict) and set(approved) == IMAGES, 'Review the documentation image list')
    actual = set()
    for item in (ROOT/'plugin').rglob('*'):
        require(not item.is_symlink(), 'Plugin contains a symbolic link')
        if item.name != '.DS_Store' and not item.is_dir():
            actual.add(item.relative_to(ROOT).as_posix())
    require(actual == PLUGIN, 'Plugin file list changed. Review the source allowlist before packaging.')
    inputs = {}
    for rel in sorted(FILES):
        path = ROOT / rel
        require(path.is_file() and path.resolve() == path, 'Missing file or linked path: ' + rel)
        data = path.read_bytes()
        if rel in IMAGES:
            require(data.startswith(b'\x89PNG\r\n\x1a\n') and len(data) <= 2_000_000 and
                    hashlib.sha256(data).hexdigest() == approved[rel],
                    'Unreviewed screenshot: ' + rel)
            inputs[rel] = data
            continue
        text = data.decode('utf-8')
        require(text.strip() and '\0' not in text and not FORBIDDEN.search(text) and str(ROOT) not in text,
                'Unexpected private, binary or empty content: ' + rel)
        if path.suffix in ('.js', '.mjs', '.cjs'):
            for name in IMPORTS.findall(text):
                if name.startswith('node:') or (name == 'sidecar_sdk' and rel == PANE + 'main.mjs'):
                    continue
                target = (path.parent / name).resolve()
                require(name.startswith('.') and target.is_relative_to(ROOT)
                        and target.relative_to(ROOT).as_posix() in FILES, 'Unbundled dependency: ' + rel)
        if path.suffix == '.py':
            compile(text, rel, 'exec')
        inputs[rel] = data
    return inputs


def archive(inputs, folder):
    # Stored entries avoid compression-library differences between platforms.
    memory = io.BytesIO()
    with zipfile.ZipFile(memory, 'w') as out:
        for rel, data in sorted(inputs.items()):
            info = zipfile.ZipInfo(folder + '/' + rel, (2026, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (stat.S_IFREG | (0o755 if rel in COMMANDS else 0o644)) << 16
            out.writestr(info, data)
    return memory.getvalue()


def verify(data, folder, inputs, version):
    node = shutil.which('node')
    require(node and shutil.which('zip') and shutil.which('unzip'), 'node, zip and unzip are required')
    with tempfile.TemporaryDirectory(prefix='recap-src-') as tmp:
        base = Path(tmp)
        checkout = base / folder
        with zipfile.ZipFile(io.BytesIO(data)) as package:
            require(package.namelist() == [folder + '/' + rel for rel in sorted(FILES)], 'Unexpected ZIP layout')
            for rel in sorted(FILES):
                info = package.getinfo(folder + '/' + rel)
                mode = info.external_attr >> 16
                require(stat.S_ISREG(mode) and stat.S_IMODE(mode) == (0o755 if rel in COMMANDS else 0o644), rel)
                path = Path(package.extract(info, base))
                require(path.read_bytes() == inputs[rel], 'Source bytes changed: ' + rel)
                path.chmod(stat.S_IMODE(mode))
        home = base / 'home'
        home.mkdir()
        env = {'HOME': str(home), 'TMPDIR': str(base) + '/', 'PATH': os.environ['PATH'],
               'LANG': 'en_US.UTF-8', 'TZ': 'UTC', 'RECAP_DISABLE_OS_CLIPBOARD': '1'}

        def run(*args):
            subprocess.run(args, cwd=checkout, env=env, check=True, timeout=120)

        # check-host.mjs is a separate macOS integration test requiring a
        # dedicated headless shell. Packaging checks its syntax, never runs it.
        for rel in sorted(FILES):
            if rel.endswith(('.mjs', '.cjs', '.js')):
                run(node, '--check', rel)
            if rel in COMMANDS and shutil.which('zsh'):
                run('zsh', '-n', rel)
        run(node, 'scripts/test-public.mjs')
        run(node, 'scripts/build.mjs')
        plugin_zip = checkout / 'dist' / ('conversation-recap-sidecar-v' + version + '.zip')
        with zipfile.ZipFile(plugin_zip) as built:
            require(sorted('plugin/' + rel for rel in built.namelist()) == sorted(PLUGIN), 'Plugin ZIP layout changed')
            for rel in built.namelist():
                require(built.read(rel) == inputs['plugin/' + rel], 'Plugin ZIP bytes changed: ' + rel)
        unpacked = {rel: (checkout / rel).read_bytes() for rel in sorted(FILES)}
        require(data == archive(unpacked, folder), 'Repackaging from the extracted tree was not reproducible')


def main():
    inputs = sources()
    meta = json.loads(inputs['plugin/plugin.json'])
    version = meta['version']
    require(meta['name'] == 'conversation-recap-sidecar' and re.fullmatch(r'\d+\.\d+\.\d+', version),
            'Invalid name or version')
    folder = 'conversation-recap-source-v' + version
    data = archive(inputs, folder)
    verify(data, folder, inputs, version)
    require(inputs == sources(), 'Sources changed during validation. Retry with a stable checkout.')
    dist = ROOT / 'dist'
    require(not dist.is_symlink(), 'Refusing a linked output directory')
    dist.mkdir(exist_ok=True)
    output = dist / (folder + '.zip')
    with tempfile.TemporaryDirectory(dir=dist) as stage:
        payload = Path(stage) / output.name
        payload.write_bytes(data)
        os.replace(payload, output)
    print(json.dumps({'package': output.name, 'files': len(inputs), 'bytes': len(data),
                      'sha256': hashlib.sha256(data).hexdigest(), 'reproducible': True}))


if __name__ == '__main__':
    main()
