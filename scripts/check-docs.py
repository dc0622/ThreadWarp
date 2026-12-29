#!/usr/bin/env python3
"""Check public documentation against the source ZIP inventory, entirely offline."""
from html import unescape
from html.parser import HTMLParser
import json
from pathlib import Path
import posixpath
import re
import runpy
import struct
from urllib.parse import unquote, urlsplit
from xml.etree import ElementTree
import zlib

ROOT = Path(__file__).resolve().parents[1]
DOCS = ('README.md', 'README_EN.md', 'docs/INSTALL_AGENT.md', 'CONTRIBUTING.md', 'MAINTAINING.md', 'CHANGELOG.md',
        'SECURITY.md', '安装说明.md', 'LICENSE.md', 'plugin/README.md')
HISTORY = re.compile(r'^#{1,6}\s*(?:历史|版本历史|版本记录|更新日志|更新记录|变更记录|发布历史|过往版本|Changelog|Previous releases)', re.I | re.M)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def visible(text):
    # A link shown as an example or in an HTML comment is not a displayed image.
    text = re.sub(r'(?ms)^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?(?:^ {0,3}\1[ \t]*$|\Z)', '', text)
    return re.sub(r'(?s)<!--.*?-->|(`+)[^`\n]*\1', '', text)


class Markup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'img':
            self.links.append((True, values.get('src') or ''))
        if tag == 'source' and 'srcset' in values:
            # A single repository image per breakpoint keeps the published
            # README and the offline source snapshot on the same inventory.
            src = values['srcset'] or ''
            check(re.fullmatch(r'docs/images/[a-z0-9-]+[.]png', src) and
                  re.fullmatch(r'[(]max-width: [1-9][0-9]{2}px[)]', values.get('media') or ''),
                  '响应式截图只能引用仓库内单张 PNG 与明确的窄屏断点')
            self.links.append((True, src))
        if tag == 'a' and 'href' in values:
            self.links.append((False, values['href'] or ''))


def links(text):
    parser = Markup()
    parser.feed(text)
    parser.close()
    yield from parser.links
    # Match the closing bracket separately so linked images yield both targets.
    for match in re.finditer(r'''(!\[[^\]\n]*\]|\])\(\s*(?:<([^>\n]+)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))'''
                             r'''(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)''', text):
        yield match[1].startswith('!'), unescape(match[2] or match[3])
    refs = {m[1].casefold(): m[2].strip('<>') for m in
            re.finditer(r'(?m)^ {0,3}\[([^\]\n]+)\]:\s*(\S+)', text)}
    for match in re.finditer(r'(!?)\[([^\]\n]*)\]\[([^\]\n]*)\]', text):
        label = (match[3] or match[2]).casefold()
        check(label in refs, '未定义的 Markdown 链接 ' + label)
        yield bool(match[1]), unescape(refs[label])
    for match in re.finditer(r'<(https?://[^<>\s]+)>', text):
        yield False, match[1]


def check_image(name, data):
    if name.endswith('.svg'):
        svg = ElementTree.fromstring(data)
        check(svg.tag == '{http://www.w3.org/2000/svg}svg' and len(svg), 'SVG 无法读取 ' + name)
        for item in svg.iter():
            tag = item.tag.split('}')[-1].lower()
            check(tag not in {'script', 'foreignobject', 'set', 'image'} and not tag.startswith('animate'),
                  '图标应为独立静态 SVG ' + name)
            for key, value in item.attrib.items():
                key = key.split('}')[-1].lower()
                check(not key.startswith('on') and (key != 'href' or value.startswith('#')),
                      '图标应为独立静态 SVG ' + name)
        return
    # The package recipe pins reviewed PNG hashes. Also check chunk boundaries,
    # CRCs and the compressed pixel stream when maintainers replace a screenshot.
    error = 'PNG 无法读取 ' + name
    check(data.startswith(b'\x89PNG\r\n\x1a\n'), error)
    pos, pixels = 8, bytearray()
    while pos + 12 <= len(data):
        size, kind = struct.unpack_from('>I4s', data, pos)
        end = pos + 8 + size
        check(end + 4 <= len(data) and
              zlib.crc32(data[pos + 4:end]) == struct.unpack_from('>I', data, end)[0], error)
        if pos == 8:
            check(kind == b'IHDR' and size == 13, error)
            width, height, depth, color, method, filters, interlace = struct.unpack_from('>II5B', data, 16)
            channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(color)
            check(width and height and channels and depth in (1, 2, 4, 8, 16) and
                  method == filters == 0 and interlace in (0, 1), error)
        if kind == b'IDAT':
            pixels.extend(data[pos + 8:end])
        if kind == b'IEND':
            check(size == 0 and end + 4 == len(data), error)
            stream = zlib.decompressobj()
            rows = stream.decompress(pixels, 64 * 1024 * 1024)
            check(rows and stream.eof and not stream.unused_data, error)
            if not interlace:
                stride = 1 + (width * channels * depth + 7) // 8
                check(len(rows) == stride * height and all(f <= 4 for f in rows[::stride]), error)
            return
        pos = end + 4
    raise ValueError(error)


def verify_versions(inputs, docs, intro):
    plugin = json.loads(inputs['plugin/plugin.json'])
    pane = json.loads(inputs['plugin/sidecars/recap_pane/package.json'])
    version, display = plugin['version'], plugin['displayName']
    check(isinstance(version, str) and re.fullmatch(r'\d+\.\d+\.\d+', version)
          and pane['version'] == version, '两份版本配置不一致')
    heading = re.search(r'(?ims)^[ \t]*(?:#\s+([^\n]+)|<h1\b[^>]*>(.*?)</h1>)', intro)
    check(heading and display and display in (heading[1] or heading[2]), 'README.md 标题与插件名称不一致')
    title_version = re.search(re.escape(display) + r'\s+v?(\d+\.\d+\.\d+)', heading[1] or heading[2])
    check(not title_version or title_version[1] == version, 'README.md 标题版本不一致')
    labels = re.findall(r'当前版本[\s：:*]*v?(\d+\.\d+\.\d+)(?![a-zA-Z0-9.+-])', intro)
    check(set(labels) == {version}, 'README.md 当前版本应为 ' + version)
    readme = HISTORY.split(docs['README.md'], 1)[0]
    listed = re.findall(r'conversation-recap-(?:mac|source|sidecar|windows|windows-portable-x64)-v([\d.]+)\.zip', readme)
    check(all(v == version for v in listed), 'README.md 下载包版本不符')
    en_intro = HISTORY.split(visible(docs['README_EN.md']), 1)[0]
    en_heading = re.search(r'(?ims)^[ \t]*(?:#\s+([^\n]+)|<h1\b[^>]*>(.*?)</h1>)', en_intro)
    check(en_heading and display and display in (en_heading[1] or en_heading[2]), 'README_EN.md 标题与插件名称不一致')
    en_labels = re.findall(r'Current version[\s:*]*v?(\d+\.\d+\.\d+)(?![a-zA-Z0-9.+-])', en_intro, re.I)
    check(set(en_labels) == {version}, 'README_EN.md Current version 应为 ' + version)
    en_listed = re.findall(r'conversation-recap-(?:mac|source|sidecar|windows|windows-portable-x64)-v([\d.]+)\.zip',
                           HISTORY.split(docs['README_EN.md'], 1)[0])
    check(all(v == version for v in en_listed), 'README_EN.md 下载包版本不符')
    agent_listed = re.findall(r'conversation-recap-(?:mac|source|sidecar|windows|windows-portable-x64)-v([\d.]+)\.zip', docs['docs/INSTALL_AGENT.md'])
    check(set(agent_listed) == {version}, 'docs/INSTALL_AGENT.md 下载包版本不符')
    for name, suffix in [('plugin/README.md', ''), ('安装说明.md', ' · Mac 安装说明')]:
        check(docs[name].splitlines()[0].strip() == '# ' + display + ' ' + version + suffix,
              name + ' 标题版本或名称不一致')
    guide = HISTORY.split(docs['安装说明.md'], 1)[0]
    packages = re.findall(r'conversation-recap-mac-v([^/\s`]+?)\.zip', guide)
    check(set(packages) == {version}, '安装说明.md 的下载文件名与版本不符')
    launchers = set(re.findall(r'(?<!\w)安装[\w.+-]*(?: [\w.+-]+)*\.command', guide))
    expected = {'安装 ' + display + '.command', '安装' + display + '.command'} & inputs.keys()
    check(launchers and launchers == expected, '安装说明.md 的启动文件名与源码包不符')
    author = re.escape(plugin['author']['name'])
    license_text = ' '.join(docs['LICENSE.md'].split())
    check(re.match(r'^(?:# )?MIT License Copyright (?:\(c\)|©) \d{4}(?:[-–]\d{4})? ' + author +
                   r' Permission is hereby granted', license_text, re.I) and
          'THE SOFTWARE IS PROVIDED "AS IS"' in license_text, 'MIT 许可或作者署名与插件不一致')
    if 'plugin/LICENSE.md' in inputs:
        check(inputs['plugin/LICENSE.md'] == inputs['LICENSE.md'], '插件和项目的许可证不一致')
    return version, 'plugin/' + plugin['logo']


def verify_releases(intro, version, doc_name='README.md'):
    releases, downloads = set(), set()
    archives = {f'conversation-recap-{kind}-v{version}.zip' for kind in ('mac', 'source', 'sidecar', 'windows', 'windows-portable-x64')}
    for image, target in links(intro):
        url = urlsplit(target)
        if image or not re.search(r'/releases/(?:tag|download)/', url.path):
            continue
        match = re.fullmatch(r'/([^/]+/[^/]+)/releases/(tag|download)/v([^/]+)(?:/([^/]+))?/?', url.path)
        check(url.scheme == 'https' and url.netloc == 'github.com' and match and match[3] == version,
              doc_name + ' 发布链接版本或地址不符 ' + target)
        check(bool(match[4]) == (match[2] == 'download'), doc_name + ' 发布链接路径不完整 ' + target)
        if match[4] and match[4].endswith('.zip'):
            downloads.add(match[4])
            check(match[4] in archives, doc_name + ' 下载包版本或文件名不符 ' + target)
        releases.add((match[1], match[2]))
    check({f'conversation-recap-{kind}-v{version}.zip' for kind in ('windows', 'windows-portable-x64')} <= downloads,
          doc_name + ' 需要轻量套件和便携阅读器两个 Windows 下载地址')
    check(releases == {('dc0622/ThreadWarp', 'tag'), ('dc0622/ThreadWarp', 'download')},
          doc_name + ' 需要同一 GitHub 仓库 dc0622/ThreadWarp 的当前版本和下载链接')


def main():
    recipe = ROOT / 'scripts/package-source.py'
    check(recipe.is_file() and recipe.resolve() == recipe, '缺少源码打包脚本或路径包含链接')
    package = runpy.run_path(str(recipe))
    inputs = package['sources']()
    missing_docs = set(DOCS) - inputs.keys()
    check(not missing_docs, '源码包清单缺少文档 ' + ', '.join(sorted(missing_docs)))
    # Parse Markdown with universal newlines so a CRLF fence cannot hide later links.
    # A local link can work in a checkout but fail for readers of the source ZIP.
    docs = {name: data.decode('utf-8').replace('\r\n', '\n').replace('\r', '\n')
            for name, data in inputs.items() if name.endswith('.md')}
    intro = HISTORY.split(visible(docs['README.md']), 1)[0]
    en_intro = HISTORY.split(visible(docs['README_EN.md']), 1)[0]
    version, logo = verify_versions(inputs, docs, intro)
    verify_releases(intro, version, 'README.md')
    verify_releases(en_intro, version, 'README_EN.md')
    verify_releases(visible(docs['docs/INSTALL_AGENT.md']), version, 'docs/INSTALL_AGENT.md')
    displayed, displayed_en, checked, count = set(), set(), set(), 0
    for name, text in docs.items():
        for image, target in links(visible(text)):
            url = urlsplit(target.strip())
            if url.scheme == 'sidecar':
                plugin_id = json.loads(inputs['plugin/plugin.json'])['name']
                check(name == 'plugin/skills/conversation-recap/SKILL.md' and not image
                      and target == f'sidecar://{plugin_id}/recap_pane/'
                      and 'plugin/sidecars/recap_pane/sidecar.json' in inputs,
                      name + ' 插件入口与安装标识或侧栏目录不符')
                count += 1
                continue
            if url.scheme or url.netloc:
                check(url.scheme in {'https', 'http', 'mailto'}, name + ' 包含不支持的链接 ' + target)
                continue
            if not image and target.startswith('#'):
                continue
            path = unquote(url.path, errors='strict')
            rel = posixpath.normpath(posixpath.join(posixpath.dirname(name), path))
            check(path and rel in inputs, name + ' 链接未指向源码包文件 ' + target)
            count += 1
            if image:
                if rel not in checked:
                    check_image(rel, inputs[rel])
                    checked.add(rel)
                if name == 'README.md':
                    displayed.add(rel)
                elif name == 'README_EN.md':
                    displayed_en.add(rel)
    missing = package['IMAGES'] - displayed
    check(not missing, 'README.md 未展示截图 ' + ', '.join(sorted(missing)))
    missing_en = package['IMAGES'] - displayed_en
    check(not missing_en, 'README_EN.md 未展示截图 ' + ', '.join(sorted(missing_en)))
    check(logo.endswith('.svg') and logo in displayed and logo in displayed_en, 'README 未展示产品图标 ' + logo)
    print(f'✓ {version} 文档检查通过，{len(docs)} 份文档、{count} 个本地链接、'
          f'{len(package["IMAGES"])} 张截图和 SVG 图标，MIT 署名和发布链接版本一致')


if __name__ == '__main__':
    try:
        main()
    except (KeyError, ValueError, OSError, zlib.error, ElementTree.ParseError) as error:
        raise SystemExit(f'文档检查失败。{error}') from None
