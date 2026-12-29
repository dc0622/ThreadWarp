#!/usr/bin/env node
// Only the two local readers are available in this edition. A local inventory
// catches incomplete extraction. Check the downloaded ZIP before first use.
import {createHash} from 'node:crypto';
import {createReadStream,lstatSync,readFileSync,realpathSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
async function checkKit() {
  const {localPathMatches}=await import('./paths.mjs');
  const pane='plugin/sidecars/recap_pane/package.json';
  const data=JSON.parse(readFileSync(join(root,'reader.json'),'utf8'));
  if(typeof data.version!=='string' || !data.version ||
      JSON.parse(readFileSync(join(root,pane),'utf8')).version!==data.version)throw Error();
  const runtime=join(root,'runtime','node.exe');
  if(data.node!==process.versions.node || (process.platform==='win32' &&
      (process.arch!=='x64' || relative(realpathSync.native(runtime),realpathSync.native(process.execPath))!=='')))throw Error();
  const files=Object.entries(data.files);
  for(const key of [pane,'Read.cmd','Preview.cmd','scripts/windows/portable.mjs','scripts/windows/paths.mjs',
      'scripts/windows/reader.mjs','runtime/node.exe','runtime/LICENSE'])
    if(!Object.hasOwn(data.files,key))throw Error();
  for(const [rel,hash] of files) {
    if(!rel.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part)))throw Error();
    const path=join(root,rel),stat=lstatSync(path);
    if(!stat.isFile() || stat.nlink!==1 || !localPathMatches(path))throw Error();
    const digest=createHash('sha256');
    for await(const chunk of createReadStream(path))digest.update(chunk);
    if(digest.digest('hex')!==hash)throw Error();
  }
  return {version:data.version,node:data.node,files:files.length};
}

const args=process.argv.slice(2),[action,flag]=args;
const check=args.length===2 && flag==='--check';
const prompt=action==='read' && args.length===2 && flag==='--prompt';
if(!['preview','read'].includes(action) || (args.length>1 && flag!=='--no-open' && !check && !prompt)) {
  console.error('请使用 Preview.cmd 或 Read.cmd。');
  process.exitCode=2;
} else {
  try {
    const info=await checkKit();
    const {runEntry,readerMessage}=await import('./reader.mjs');
    if(check)console.log(JSON.stringify({ok:true,action,...info}));
    else {
      try {await runEntry(action,args.slice(1));}
      catch(error) {console.error(readerMessage(error));process.exitCode=1;}
    }
  } catch {
    console.error('便携阅读器不完整或运行环境不符。请将 Windows x64 便携版完整解压到新的本机目录。');
    process.exitCode=1;
  }
}
