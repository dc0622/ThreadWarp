#!/usr/bin/env python3
"""Build the Windows ZIP from the reviewed source inventory and verified standard ZIP."""
import json
import os
from pathlib import Path
import re
import runpy
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MAX_NODE_ZIP = 48 * 1024 * 1024
ACTIONS = ('Preview', 'Read', 'Install', 'Status', 'Restore')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def crlf(data):
    return data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')


def windows_files(inputs, manifest):
    kit = {name: data for name, data in inputs.items() if name.startswith('plugin/')}
    for name in ('preview.mjs', 'windows/reader.mjs', 'windows/paths.mjs', 'windows/launch.mjs', 'windows/manage-windows.mjs'):
        kit['scripts/' + name] = inputs['scripts/' + name]
    kit['manifest.sha256.json'] = manifest
    exports = re.findall(r"(?m)^export const release_(\d+_\d+_\d+)='([0-9a-f]{64})';\r?$",
                         inputs['scripts/manage.mjs'].decode('utf-8'))
    # sources() checks the same declarations against CHANGELOG and the manager's set.
    known = {version.replace('_', '.'): digest for version, digest in exports
             if tuple(map(int, version.split('_'))) >= (0, 8, 0)}
    require('0.8.0' in known, 'Missing Windows upgrade baseline')
    kit['windows-upgrades.json'] = (json.dumps(known, indent=2) + '\n').encode('ascii')
    kit['README.txt'] = crlf(inputs['scripts/windows/README.txt'])
    launcher = crlf(inputs['scripts/windows/launcher.cmd'])
    require(launcher.isascii() and launcher.count(b'TW_ACTION') == 1, 'Invalid Windows launcher')
    for action in ACTIONS:
        kit[action + '.cmd'] = launcher.replace(b'TW_ACTION', action.lower().encode('ascii'))
    return kit


def check_standard(inputs, verify):
    plugin = {name[7:]: data for name, data in inputs.items() if name.startswith('plugin/')}
    meta = json.loads(plugin['plugin.json'])
    version = meta['version']
    require(meta['name'] == verify['PLUGIN'] and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version)
            and json.loads(plugin['sidecars/recap_pane/package.json'])['version'] == version,
            'Invalid plugin name or version')
    dist = ROOT / 'dist'
    require(dist.resolve() == dist and dist.is_dir(), 'Build the standard plugin first')
    standard = f'{verify["PLUGIN"]}-v{version}.zip'
    read = verify['read_file']
    data = read(dist / standard)
    verify['check_zip'](standard, data, '', plugin, set())
    manifest = verify['manifest_bytes'](meta, plugin, standard, data)
    require(read(dist / verify['MANIFEST']) == manifest, 'Standard ZIP manifest mismatch')
    return version, dist, standard, data, manifest


def build(source, verify, *, node_zip=None, reader=None):
    """Build one Windows ZIP, validating both recipes at the same rename boundary."""
    require((reader is None) == (node_zip is None), 'Provide the reader and its runtime together')
    inputs = source['sources']()
    version, dist, standard, data, manifest = check_standard(inputs, verify)
    read, sha = verify['read_file'], verify['sha']
    if node_zip is None:
        files = windows_files(inputs, manifest)
        folder = 'ThreadWarp-Windows-' + version
        output = dist / f'conversation-recap-windows-v{version}.zip'
        payload = source['archive'](files, folder)
        limit, prefix, extra = verify['MAX_FILE'], '.windows-', {}
        changed = 'Inputs changed during Windows build'
    else:
        runtime = read(node_zip, limit=MAX_NODE_ZIP)
        folder, files, payload, node = reader(inputs, version, runtime)
        output = dist / verify['portable_name'](version)
        limit, prefix, extra = verify['MAX_PORTABLE'], '.reader-', {'node': node}
        changed = 'Inputs or output changed during build'
    verify['check_zip'](output.name, payload, folder + '/', files, set())

    def current():
        return read(output, limit=limit) if output.exists() or output.is_symlink() else None

    # Recheck all inputs and preserve any prior output until the final rename.
    prior = current()
    with tempfile.TemporaryDirectory(dir=dist, prefix=prefix) as tmp:
        stage = Path(tmp) / output.name
        stage.write_bytes(payload)
        stage.chmod(0o644)
        require(read(stage, limit=limit) == payload and inputs == source['sources']() and
                (node_zip is None or read(node_zip, limit=MAX_NODE_ZIP) == runtime) and
                read(dist / standard) == data and read(dist / verify['MANIFEST']) == manifest and
                current() == prior, changed)
        os.replace(stage, output)
    print(json.dumps({'package': output.name, 'files': len(files), 'bytes': len(payload),
                      'sha256': sha(payload), **extra, 'standardSha256': sha(data)}))


def main():
    source = runpy.run_path(str(ROOT / 'scripts/package-source.py'))
    verify = runpy.run_path(str(ROOT / 'scripts/verify-release.py'))
    build(source, verify)


if __name__ == '__main__':
    main()
