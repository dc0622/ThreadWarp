#!/usr/bin/env python3
"""Check release ZIPs against a trusted checkout. Never execute or extract a ZIP."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import stat
import struct
import sys
import tempfile
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
SUMS = DIST / 'SHA256SUMS'
PLUGIN = 'conversation-recap-sidecar'
MANIFEST = 'manifest.sha256.json'
MAX_FILE = 32 * 1024 * 1024
MAX_PORTABLE = 40 * 1024 * 1024
STAMP = (2026, 1, 1, 0, 0, 0)
DOS_DATE = ((STAMP[0] - 1980) << 9) | (STAMP[1] << 5) | STAMP[2]


class ReleaseError(Exception):
    pass


def require(ok, message):
    if not ok:
        raise ReleaseError(message)


def portable_name(version):
    return f'conversation-recap-windows-portable-x64-v{version}.zip'


def read_file(path, *, limit=MAX_FILE):
    require(path.is_file() and path.resolve() == path, '缺少文件或路径包含链接 ' + path.name)
    info = path.stat()
    require(info.st_nlink == 1 and info.st_size <= limit, '文件有多个链接或过大 ' + path.name)
    with path.open('rb') as handle:
        data = handle.read(info.st_size + 1)
    require(len(data) == info.st_size, '校验时文件有变化 ' + path.name)
    return data


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check_zip(name, data, prefix, expected, launchers):
    # Release builders emit ordinary UTF-8 ZIPs with fixed dates, no directories,
    # comments, extra fields, data descriptors, or prepended/appended payloads.
    names = [prefix + rel for rel in sorted(expected)]
    require(len(data) >= 22 and data[-22:-18] == b'PK\x05\x06', 'ZIP 结尾异常 ' + name)
    with zipfile.ZipFile(io.BytesIO(data)) as package:
        require(not package.comment and package.namelist() == names, 'ZIP 文件列表或顺序不符 ' + name)
        offset, directory_size = 0, 0
        for rel, info in zip(sorted(expected), package.infolist()):
            key = name + ' / ' + rel
            path = (prefix + rel).encode('utf-8')
            mode = stat.S_IFREG | (0o755 if rel in launchers else 0o644)
            require(info.create_system == 3 and info.external_attr == mode << 16, '文件类型或权限不符 ' + key)
            require(info.orig_filename == info.filename and not info.extra and not info.comment and
                    info.date_time == STAMP and info.flag_bits in (0, 0x800) and
                    info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and
                    info.file_size == len(expected[rel]), 'ZIP 条目属性不符 ' + key)
            # Check local headers as well as the central directory. Python can
            # otherwise accept hidden gaps, a second name, or truncated names.
            head = struct.unpack_from('<4s5H3I2H', data, offset)
            require(info.header_offset == offset and head[0] == b'PK\x03\x04' and
                    head[1:6] == (info.extract_version, info.flag_bits, info.compress_type, 0, DOS_DATE) and
                    head[6:] == (info.CRC, info.compress_size, info.file_size, len(path), 0) and
                    data[offset + 30:offset + 30 + len(path)] == path, 'ZIP 路径或文件头不符 ' + key)
            require(package.read(info) == expected[rel], '文件与源码不一致 ' + key)
            offset += 30 + len(path) + info.compress_size
            directory_size += 46 + len(path)
        end = struct.unpack_from('<4s4H2IH', data, len(data) - 22)
        require(package.start_dir == offset and len(data) == offset + directory_size + 22 and
                end[1:] == (0, 0, len(names), len(names), directory_size, offset, 0),
                'ZIP 附带了未列出的数据 ' + name)


def check_expanded(path, expected):
    require(path.is_dir() and path.resolve() == path, '展开目录不存在或包含链接')
    seen = set()
    for child in path.rglob('*'):
        require(not child.is_symlink(), '展开目录包含链接')
        rel = child.relative_to(path).as_posix()
        if child.is_dir():
            require(any(k.startswith(rel + '/') for k in expected), '展开目录有额外子目录')
        elif child.name == '.DS_Store' and child.is_file():
            continue
        else:
            require(rel in expected and child.is_file() and stat.S_IMODE(child.stat().st_mode) == 0o644 and
                    read_file(child) == expected[rel], '展开目录含额外文件或内容、权限不符')
            seen.add(rel)
    require(seen == set(expected), '展开目录缺少文件')


def manifest_bytes(meta, plugin, standard, data):
    # Match build.mjs. The evaluated manifest must not supply its own allowlist.
    document = {
        'plugin': PLUGIN, 'displayName': meta['displayName'], 'version': meta['version'],
        'deterministicTimestamp': '2026-01-01T00:00:00.000Z', 'fileCount': len(plugin),
        'unpackedDir': 'dist/' + PLUGIN, 'zipArchive': 'dist/' + standard,
        'zipSha256': sha(data), 'zipBytes': len(data),
        'files': {name: sha(plugin[name]) for name in sorted(plugin)},
    }
    return (json.dumps(document, indent=2, ensure_ascii=False) + '\n').encode('utf-8')


def read_archive(name, version):
    return read_file(DIST / name, limit=MAX_PORTABLE if name == portable_name(version) else MAX_FILE)


def verify(*, core_only=False):
    require(DIST.is_dir() and DIST.resolve() == DIST, '缺少 dist 或目录包含链接')
    # The trusted checkout defines the public inventory and privacy checks.
    recipe = ROOT / 'scripts/package-source.py'
    read_file(recipe)
    source = runpy.run_path(str(recipe))
    inputs = source['sources']()
    require('scripts/verify-release.py' in inputs, '源码包清单缺少校验工具')
    launchers = source['COMMANDS']
    plugin = {rel[7:]: data for rel, data in inputs.items() if rel.startswith('plugin/')}
    meta = json.loads(plugin['plugin.json'])
    version = meta['version']
    require(meta['name'] == PLUGIN and meta['displayName'] == 'ThreadWarp' and
            re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', version) and
            json.loads(plugin['sidecars/recap_pane/package.json'])['version'] == version, '源码标识或版本不一致')
    standard = f'{PLUGIN}-v{version}.zip'
    mac = f'conversation-recap-mac-v{version}.zip'
    src = f'conversation-recap-source-v{version}.zip'
    windows = f'conversation-recap-windows-v{version}.zip'
    portable = portable_name(version)
    names = sorted([standard, mac, src, windows] + ([] if core_only else [portable]))
    present = {entry.name for entry in DIST.iterdir()}
    require(not present.difference(names, {PLUGIN, MANIFEST, SUMS.name, '.DS_Store'}),
            'dist 含其他版本或未列出的文件，请只保留本次产物')
    if '.DS_Store' in present:
        read_file(DIST / '.DS_Store')
    archives = {name: read_archive(name, version) for name in names}
    check_zip(standard, archives[standard], '', plugin, set())
    manifest = manifest_bytes(meta, plugin, standard, archives[standard])
    if MANIFEST in present:
        require(read_file(DIST / MANIFEST) == manifest, 'dist 清单与标准包或源码不一致')
    if PLUGIN in present:
        check_expanded(DIST / PLUGIN, plugin)
    mac_files = launchers | {'安装说明.md', 'scripts/manage.mjs', 'scripts/release.mjs', 'scripts/desktop-link.mjs'}
    kit = {rel: inputs[rel] for rel in mac_files | source['PLUGIN']}
    kit.update({standard: archives[standard], MANIFEST: manifest})
    check_zip(mac, archives[mac], f'ThreadWarp {version}/', kit, launchers)
    windows_recipe = runpy.run_path(str(ROOT / 'scripts/package-windows.py'))
    windows_kit = windows_recipe['windows_files'](inputs, manifest)
    folder = f'ThreadWarp-Windows-{version}'
    check_zip(windows, archives[windows], folder + '/', windows_kit, set())
    require(archives[windows] == source['archive'](windows_kit, folder), 'Windows 套件无法从当前仓库逐字节重建')
    check_zip(src, archives[src], src[:-4] + '/', inputs, launchers)
    require(archives[src] == source['archive'](inputs, src[:-4]), '源码包无法从当前仓库逐字节重建')
    files = {standard: len(plugin), mac: len(kit), windows: len(windows_kit), src: len(inputs)}
    if not core_only:
        reader = runpy.run_path(str(ROOT / 'scripts/package-portable.py'))
        folder, expected, payload = reader['assemble'](inputs, version, archives[portable], embedded=True)
        check_zip(portable, archives[portable], folder + '/', expected, set())
        require(archives[portable] == payload, '便携版无法由当前仓库与固定的运行时逐字节重建')
        files[portable] = len(expected)
    require(source['sources']() == inputs and all(read_archive(k, version) == archives[k] for k in names),
            '校验过程中源码或发布包发生了变化')
    return {'version': version, 'files': files,
            'sha256': {name: sha(archives[name]) for name in names}}


def checksums(hashes, write, version):
    payload = ''.join(digest + '  ' + name + '\n' for name, digest in hashes.items()).encode('ascii')
    previous = read_file(SUMS) if SUMS.exists() or SUMS.is_symlink() else None
    if previous == payload:
        return 'verified'
    if not write:
        require(previous is None, 'SHA256SUMS 与发布包不一致')
        return 'absent'
    # A failed check or incomplete write must leave the old checksum file intact.
    with tempfile.TemporaryDirectory(dir=DIST, prefix='.checksums-') as tmp:
        staged = Path(tmp) / SUMS.name
        with staged.open('xb') as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        staged.chmod(0o644)
        require(read_file(staged) == payload and
                (read_file(SUMS) if SUMS.exists() or SUMS.is_symlink() else None) == previous and
                all(sha(read_archive(name, version)) == digest for name, digest in hashes.items()),
                '写入前校验和或发布包发生了变化')
        os.replace(staged, SUMS)
    return 'created' if previous is None else 'updated'


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--core-only', action='store_true',
                        help='仅供未准备 Windows 运行时的离线开发检查。正式发布必须验证全部五个 ZIP。')
    parser.add_argument('--write-checksums', action='store_true',
                        help='校验成功后写入 dist/SHA256SUMS。默认只读，已有校验和也会核对。')
    args = parser.parse_args()
    try:
        report = verify(core_only=args.core_only)
        report['checksums'] = checksums(report['sha256'], args.write_checksums, report['version'])
        print(json.dumps(report, ensure_ascii=False))
    except ReleaseError as error:
        print('发布校验失败。' + str(error), file=sys.stderr)
        return 1
    except (OSError, ValueError, TypeError, LookupError, SyntaxError, RuntimeError, EOFError,
            struct.error, zipfile.BadZipFile, zlib.error):
        print('发布校验失败。请核对源码清单、文件类型和 ZIP 完整性。', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
