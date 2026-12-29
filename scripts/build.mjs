#!/usr/bin/env node
/**
 * Reproducible Offline Build for `conversation-recap-sidecar`.
 *
 * Outputs:
 *  - dist/conversation-recap-sidecar/           (unpacked installable plugin dir)
 *  - dist/conversation-recap-sidecar-v<ver>.zip (installable & agy-validatable archive)
 *  - dist/manifest.sha256.json                  (per-file & archive SHA-256 inventory)
 *
 * Security & Hygiene Gates:
 *  - Syntax-checks every .mjs / .js file before packaging
 *  - Verifies zero local /Users/ paths, API keys, UUIDs, or private transcript files enter dist/
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AGY_ROOT = path.resolve(HERE, '..');
const SRC_DIR = path.join(AGY_ROOT, 'plugin');
const DIST_ROOT = path.join(AGY_ROOT, 'dist');
const inventory = path.join(HERE, 'plugin-files.json');
assert.equal(fs.realpathSync(inventory), inventory, 'Refuse linked plugin file list');
assert.equal(fs.realpathSync(SRC_DIR), SRC_DIR, 'Refuse linked plugin directory');
if (fs.existsSync(DIST_ROOT)) assert.equal(fs.realpathSync(DIST_ROOT), DIST_ROOT, 'Refuse linked output directory');
const approved = JSON.parse(fs.readFileSync(inventory, 'utf8'));
assert(Array.isArray(approved) && approved.length > 0 && approved.every(name=>typeof name==='string'));
assert.deepEqual(approved,[...new Set(approved)].sort(),'Plugin file list must be sorted and unique');

const sha256File = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const FORBIDDEN_PATTERNS = [
  { name: 'local_path', re: /\/(?:Users|home|private\/var\/folders)\/[\w.@+-][^/\n]*?\/|[A-Z]:\\Users\\[^\\\s]+\\/i },
  { name: 'secret', re: /\b(?:sk-|ghp_|github_pat_|AIza)[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\?(?:token|access_token|api_key)=[\w-]{8,}/i },
  { name: 'email', re: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/i },
  { name: 'conversation_uuid', re: /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/i },
];

function walkFiles(dir, relBase = '') {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    assert(!ent.isSymbolicLink(), 'Refuse symlinks in plugin');
    if (ent.name === '.DS_Store' && ent.isFile()) continue;
    assert(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(ent.name), 'Unexpected package entry');
    assert(!/\.(jsonl|log|env|pem|key|db|sqlite|zip|pb)$/i.test(ent.name),'Private data or unexpected package within plugin');
    const full = path.join(dir, ent.name);
    const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      results.push(...walkFiles(full, rel));
    } else if (ent.isFile()) {
      results.push({ full, rel });
    } else throw Error('Unsupported plugin file');
  }
  return results;
}

// 1. Validate source files (syntax + hygiene)
const srcFiles = walkFiles(SRC_DIR);
assert.deepEqual(srcFiles.map(s=>s.rel).sort(),approved,'Plugin file list changed. Review scripts/plugin-files.json');
const reviewed = new Map();

for (const { full, rel } of srcFiles) {
  const data = fs.readFileSync(full);
  const text = new TextDecoder('utf-8',{fatal:true}).decode(data);
  if (rel.endsWith('.json')) JSON.parse(text);
  assert(text.trim() && !text.includes('\0') && !text.includes(AGY_ROOT),'Private, binary or empty plugin content');
  for (const pat of FORBIDDEN_PATTERNS) {
      assert(!pat.re.test(text), `Hygiene gate failed (${pat.name}) in plugin/${rel}`);
  }
  reviewed.set(rel,data);
}
const pluginJson = JSON.parse(reviewed.get('plugin.json'));
const PLUGIN_NAME = pluginJson.name;
const VERSION = pluginJson.version;
assert(/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(VERSION),'Invalid plugin version');
assert.equal(JSON.parse(reviewed.get('sidecars/recap_pane/package.json')).version,VERSION);
assert.equal(PLUGIN_NAME,'conversation-recap-sidecar','Unexpected plugin name');
const ZIP_NAME = `${PLUGIN_NAME}-v${VERSION}.zip`;
const MANIFEST_NAME = 'manifest.sha256.json';

// Build away from the live artifacts. A failed compressor or source check
// must leave an existing install tree, ZIP and manifest together.
fs.mkdirSync(DIST_ROOT,{recursive:true});
const stage = fs.mkdtempSync(path.join(DIST_ROOT,'.build-'));
let keepStage = false;
try {
  const OUT_PLUGIN_DIR = path.join(stage, PLUGIN_NAME);
  const OUT_ZIP = path.join(stage, ZIP_NAME);
  fs.mkdirSync(OUT_PLUGIN_DIR);
  const FIXED_MTIME = new Date('2026-01-01T00:00:00.000Z');

  const fileHashes = {};
  const sortedRels = [];
  for (const rel of approved) {
    const dest = path.join(OUT_PLUGIN_DIR, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, reviewed.get(rel), {flag:'wx'});
    if (/\.[cm]?js$/.test(rel)) execFileSync(process.execPath, ['--check',dest], {stdio:'pipe',timeout:15000,env:{PATH:process.env.PATH}});
    fs.chmodSync(dest, 0o644);
    fs.utimesSync(dest, FIXED_MTIME, FIXED_MTIME);
    fileHashes[rel] = sha256File(dest);
    sortedRels.push(rel);
  }
  // Normalize directory mtimes bottom-up as well
  const dirsToTouch = new Set();
  for (const rel of sortedRels) {
    let cur = path.dirname(rel);
    while (cur && cur !== '.') {
      dirsToTouch.add(cur);
      cur = path.dirname(cur);
    }
  }
  for (const d of [...dirsToTouch].sort((a, b) => b.length - a.length)) {
    fs.utimesSync(path.join(OUT_PLUGIN_DIR, d), FIXED_MTIME, FIXED_MTIME);
  }

  // 3. Package deterministic byte-for-byte reproducible .zip (fixed UTC TZ, fixed mtime, sorted file order!)
  execFileSync('zip', ['-X', '-q', '-@', OUT_ZIP], {
    cwd: OUT_PLUGIN_DIR,
    input: sortedRels.join('\n') + '\n',
    env: { PATH:process.env.PATH, TZ:'UTC', COPYFILE_DISABLE:'1' },
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 60000,
  });
  assert(fs.existsSync(OUT_ZIP), 'Failed to create plugin zip archive');

  const zipHash = sha256File(OUT_ZIP);
  const manifest = {
    plugin: PLUGIN_NAME,
    displayName: pluginJson.displayName,
    version: VERSION,
    deterministicTimestamp: FIXED_MTIME.toISOString(),
    fileCount: Object.keys(fileHashes).length,
    unpackedDir: `dist/${PLUGIN_NAME}`,
    zipArchive: `dist/${PLUGIN_NAME}-v${VERSION}.zip`,
    zipSha256: zipHash,
    zipBytes: fs.statSync(OUT_ZIP).size,
    files: fileHashes,
  };
  fs.writeFileSync(path.join(stage, MANIFEST_NAME), JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  const unzip = args=>execFileSync('unzip',args,{env:{PATH:process.env.PATH},stdio:'pipe',maxBuffer:2*1024*1024,timeout:30000});
  assert.deepEqual(unzip(['-Z1',OUT_ZIP]).toString().trimEnd().split('\n'), sortedRels, 'Unexpected ZIP entries');
  for(const rel of sortedRels) {
    assert(unzip(['-p',OUT_ZIP,rel]).equals(reviewed.get(rel)), 'ZIP content mismatch: '+rel);
  }
  assert.deepEqual(walkFiles(SRC_DIR).map(f=>f.rel).sort(),approved,'Plugin file list changed while packaging');
  assert.equal(fs.realpathSync(inventory),inventory,'Plugin file list replaced by link');
  assert.equal(fs.realpathSync(SRC_DIR),SRC_DIR,'Plugin directory replaced by link');
  assert.deepEqual(JSON.parse(fs.readFileSync(inventory,'utf8')),approved,'Plugin allowlist changed while packaging');
  for(const {full,rel} of srcFiles)assert(fs.readFileSync(full).equals(reviewed.get(rel)), 'Plugin changed while packaging: '+rel);

  // Rename only after the entire snapshot has passed. Publish the manifest
  // last and reverse each completed rename if any subsequent move fails.
  const undo=[];
  function move(from,to) {
    fs.renameSync(from,to);
    undo.push([to,from]);
  }
  try {
    for (const name of [PLUGIN_NAME, ZIP_NAME, MANIFEST_NAME]) {
      const dest = path.join(DIST_ROOT,name);
      const prior = fs.lstatSync(dest,{throwIfNoEntry:false});
      if(prior) {
        assert(name===PLUGIN_NAME ? prior.isDirectory() : prior.isFile(),'Unexpected release output type: '+name);
        move(dest,path.join(stage,'previous-'+name));
      }
      move(path.join(stage,name),dest);
    }
  } catch(error) {
    keepStage=true;
    for (const [from,to] of undo.reverse())fs.renameSync(from,to);
    keepStage=false;
    throw error;
  }
  console.log(JSON.stringify({ ok: true, plugin: PLUGIN_NAME, version: VERSION, fileCount: manifest.fileCount, zipBytes: manifest.zipBytes, zipSha256: zipHash }, null, 2));
} finally {
  if (!keepStage)fs.rmSync(stage,{recursive:true,force:true});
}
