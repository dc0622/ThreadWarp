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
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
COMMANDS = {'安装 ThreadWarp.command', '检查安装状态.command', '恢复安装前.command', '启动增强模式.command'}
DOCS = {'README.md', 'README_EN.md', 'docs/INSTALL_AGENT.md', '安装说明.md', 'LICENSE.md', 'CONTRIBUTING.md', 'SECURITY.md', 'MAINTAINING.md', 'CHANGELOG.md'}
SCRIPTS = {
    'windows/check-edge.mjs',
    'windows/check-save-as.ps1', 'windows/check-save-as.mjs',
    'fetch-windows-node.py', 'package-portable.py', 'windows/node-runtime.json', 'windows/check-portable.mjs', 'windows/check-progress.mjs',
    'windows/portable.cmd', 'windows/portable.txt', 'windows/portable.mjs',
    'package-windows.py', 'windows/README.txt', 'windows/launcher.cmd', 'windows/launch.mjs',
    'windows/check-extraction.ps1', 'windows/check-dialog.ps1', 'windows/check-launchers.mjs', 'windows/reader.mjs', 'windows/paths.mjs', 'windows/manage-windows.mjs', 'windows/check-manager.mjs', 'windows/check-native.mjs',
    'build.mjs', 'manage.mjs', 'release.mjs', 'desktop-link.mjs', 'package-mac.py', 'package-source.py', 'test-public.mjs',
    'verify-release.py', 'check-distribution.py', 'check-docs.py', 'check-governance.mjs', 'doc-budgets.json',
    'prepare-next.mjs', 'check-version.mjs', 'doc-images.json', 'test-browser.cjs', 'check-interactions.cjs', 'check-stop.cjs',
    'check-source.mjs', 'check-windows.mjs', 'check-bridge.mjs', 'check-navigation.cjs', 'check-editorial.mjs', 'check-usage.mjs',
    'preview.mjs', 'recap-cases.mjs', 'plugin-files.json', 'check-paragraphs.mjs', 'check-headline.mjs', 'check-host.mjs', 'check-privacy.mjs', 'check-selection.mjs',
    'check-updates.mjs', 'check-update-install.mjs', 'check-update-ui.cjs', 'check-enhanced.mjs', 'check-enhanced-ui.cjs', 'test-shell.cjs',
}
IMAGES = {'docs/images/' + name + '.png' for name in
          ('recap', 'search', 'search-mobile', 'dark', 'keyword-menu', 'source-highlight', 'decisions', 'entry-wide', 'entry-compact', 'update-prompt', 'workflow', 'workflow-mobile', 'windows-reader',
           'windows-save', 'windows-restore', 'windows-report', 'resume', 'read-line', 'export', 'follow-up', 'enhanced',
           'selection', 'selection-unread')}
PANE = 'plugin/sidecars/recap_pane/'
inventory = ROOT / 'scripts/plugin-files.json'
if inventory.resolve() != inventory or not inventory.is_file():
    raise ValueError('Missing or linked plugin file list')
relative = json.loads(inventory.read_text(encoding='utf-8'))
if not isinstance(relative, list) or relative != sorted(set(relative)) or not all(
        re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', part) for rel in relative for part in rel.split('/')):
    raise ValueError('Invalid plugin file list')
PLUGIN = {'plugin/' + name for name in relative}


def public_governance_docs():
    # Named budgets double as the reviewed inventory. Directory budgets cover
    # work in progress, but do not authorize publishing it. No Git is needed.
    budgets = ROOT / 'scripts/doc-budgets.json'
    if budgets.resolve() != budgets or not budgets.is_file():
        raise ValueError('Missing or linked documentation budgets')
    named = json.loads(budgets.read_bytes())['files']
    rules = {'AGENTS.md', 'scripts/AGENTS.md', 'docs/AGENTS.md', '.agents/notes/AGENTS.md'}
    if not isinstance(named, dict) or not rules <= named.keys():
        raise ValueError('Missing governance rules in the documentation inventory')
    for rel in named.keys() - rules:
        if not re.fullmatch(r'docs/(?:[A-Za-z0-9][A-Za-z0-9_.-]*/)*[A-Za-z0-9][A-Za-z0-9_.-]*\.md', rel):
            raise ValueError('Invalid public document path: ' + rel)

    # Decision notes have no global index. Include only the public lifecycle
    # stages. check-governance validates categories, names, status and links.
    docs = set(named)
    for stage in ('implemented', 'archived'):
        base = ROOT / '.agents/notes' / stage
        if base.resolve() != base:
            raise ValueError('Linked note directory: ' + stage)
        if not base.exists():
            continue
        for category in base.iterdir():
            if category.name == '.DS_Store' and not category.is_symlink() and category.is_file():
                continue
            if category.is_symlink() or not category.is_dir() or not re.fullmatch('[a-z]+', category.name):
                raise ValueError('Invalid note directory: ' + category.name)
            for item in category.glob('*.md'):
                if not re.fullmatch(r'\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*\.md', item.name):
                    raise ValueError('Invalid note name: ' + item.name)
                docs.add(item.relative_to(ROOT).as_posix())
    return docs


GOVERNANCE_DOCS = public_governance_docs()
FILES = DOCS | GOVERNANCE_DOCS | COMMANDS | PLUGIN | IMAGES | {'scripts/' + script for script in SCRIPTS}
FORBIDDEN = re.compile(
    r'/(?:Users|home|private/var/folders)/[\w.@+-][^/\n]*?/|[A-Z]:\\Users\\[^\\\s]+\\'
    r'|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b'
    r'|\b(?:sk-|ghp_|github_pat_|AIza)[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
    r'|\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b|\?(?:token|access_token|api_key)=[\w-]{8,}', re.I)
IMPORTS = re.compile(r'''(?:(?<!['"])\b(?:from|import)\s*|\b(?:require|import)\s*\(\s*)['"]([^'"]+)['"]''')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_upgrades(manager, notes, version):
    # Match prepare-next's declarations and the actual installer's membership.
    exports = re.findall(r"(?m)^export const (candidate030|release03[123]|release_\d+_\d+_\d+)='([a-f0-9]{64})';\r?$", manager)
    sets = re.findall(r'(?m)^[ \t]*const independent=new Set\(\[([\w,]+)\]\);\r?$', manager)
    members = sets[0].split(',') if len(sets) == 1 else []
    names = {name for name, _ in exports}
    # Keep all pre-public builds. Future releases may skip numbers or change major versions.
    required = {'candidate030', 'release031', 'release032', 'release033'}
    required.update(f'release_0_3_{n}' for n in range(4, 10))
    headings = re.findall(r'(?m)^##[ \t]+v?(\d+\.\d+\.\d+)(?=[ \t]|$)', notes)
    required.update('release_' + v.replace('.', '_') for v in headings[1:]
                    if tuple(map(int, v.split('.'))) > (0, 3, 9))
    current = tuple(map(int, version.split('.')))
    require(required <= names == set(members) and len(names) == len(members) == len(exports) ==
            len({digest for _, digest in exports}) and all(
                tuple(map(int, name[8:].split('_'))) < current for name in names if name.startswith('release_')),
            'scripts/manage.mjs 的旧版升级记录缺失、重复或与版本不符。')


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
    # Reject stale notes at the shared entry point used by documentation,
    # source packaging, and release verification.
    version = json.loads(inputs['plugin/plugin.json'])['version']
    notes = inputs['CHANGELOG.md'].decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
    notes = re.sub(r'(?ms)^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[ \t]*$|\Z)|<!--.*?(?:-->|\Z)', '', notes)
    entries = re.split(r'(?m)^##[ \t]+', notes, maxsplit=2)
    title, _, body = entries[1].partition('\n') if len(entries) > 1 else ('', '', '')
    require(re.match(r'^v?' + re.escape(version) + r'(?:[ \t]|$)', title) and body.strip(),
            '请在 CHANGELOG.md 的第一个二级标题写入 ' + version + '，并补充本次变更。')
    check_upgrades(inputs['scripts/manage.mjs'].decode('utf-8'), notes, version)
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
        run(node, 'scripts/check-governance.mjs')
        run(sys.executable, '-IB', 'scripts/check-docs.py')
        run(node, 'scripts/test-public.mjs')
        run(node, 'scripts/build.mjs')
        run(sys.executable, '-IB', 'scripts/package-windows.py')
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
