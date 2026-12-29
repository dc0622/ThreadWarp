import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join, dirname, resolve, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';

export const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const pluginName='conversation-recap-sidecar';
export const displayName='ThreadWarp';
export const ptName='agy-powertools';
export const sha=data=>createHash('sha256').update(data).digest('hex');
export function requireValid(ok,message){if(!ok)throw Error(message);}
export function owned(path,folder=false) {
  const st=fs.lstatSync(path);
  requireValid((folder ? st.isDirectory():st.isFile() && st.nlink===1) && st.uid===process.getuid() && !(st.mode&0o022),
    '发现链接、非本人所有或类型异常的文件，已停止。');
}
export function readJson(path){owned(path);return JSON.parse(fs.readFileSync(path,'utf8'));}
export function fingerprint(files) {
  return sha(JSON.stringify(Object.fromEntries(Object.keys(files).sort().map(k=>[k,files[k]]))));
}
export function tree(dir) {
  const files={};
  function walk(here,prefix='') {
    owned(here,true);
    const items=fs.readdirSync(here,{withFileTypes:true});
    requireValid(items.length>0,'插件目录不完整。');
    for(const f of items) {
      const path=join(here,f.name),name=prefix+f.name;
      // Finder creates this file when a directory is viewed; never follow it.
      if(f.name==='.DS_Store'){owned(path);continue;}
      requireValid(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(f.name),'插件中出现额外文件。请先核对原目录。');
      if(f.isDirectory())walk(path,name+'/');
      else { owned(path); files[name]=sha(fs.readFileSync(path)); }
    }
  }
  walk(dir);
  const meta=readJson(join(dir,'plugin.json'));
  // Older releases have a different label but share the same stable plugin ID.
  requireValid(meta.name===pluginName,'目录不属于 '+displayName+'。');
  return {digest:fingerprint(files),files,version:meta.version};
}
export function cliFor(home=homedir()) {
  const help='未找到可用的 Antigravity CLI。请检查 ~/.local/bin、/opt/homebrew/bin 或 /usr/local/bin 中的官方 agy。';
  const exe=[join(homedir(),'.local/bin/agy'),'/opt/homebrew/bin/agy','/usr/local/bin/agy'].find(f=>{
    try {fs.accessSync(f,fs.constants.X_OK);return fs.statSync(f).isFile();}catch{return false;}
  });
  requireValid(exe,help);
  const run=(...args)=>execFileSync(exe,['plugin',...args],{
    env:{HOME:home,PATH:[join(homedir(),'.local/bin'),'/usr/bin','/bin','/opt/homebrew/bin','/usr/local/bin'].join(':'),LANG:'en_US.UTF-8',TMPDIR:process.env.TMPDIR||'/tmp/'},
    cwd:home,stdio:'pipe',encoding:'utf8',timeout:45000,maxBuffer:2097152,
  });
  // Only translate failures reading CLI metadata. Preserve the installer's
  // own errors if a change or a rollback fails.
  function query(...args){
    try{return JSON.parse(run(...args));}
    catch(error){
      if(error instanceof SyntaxError || ['ENOENT','EACCES','ENOEXEC'].includes(error.code) ||
         (error.status>0 && !error.stdout && !error.stderr))throw Error(help,{cause:error});
      throw error;
    }
  }
  return {
    run,
    list(){
      const items=query('list','--json');
      requireValid(Array.isArray(items),help);
      return items;
    },
    validate(path){
      const report=query('validate',path,'--strict','--json');
      requireValid(report?.name===pluginName && report.components?.sidecars===1 && report.components?.skills===1 &&
        Array.isArray(report.findings) && !report.findings.length,'官方严格校验未通过。');
      return report;
    },
  };
}
export function release(cli=cliFor()) {
  // A Mac kit has no build script. A missing manifest must not turn it into a source checkout.
  const portable=fs.existsSync(join(root,'manifest.sha256.json')) || !fs.existsSync(join(root,'scripts/build.mjs'));
  const repair=portable?'请保留原安装文件夹，从 ThreadWarp 发布页重新下载同版本的完整 Mac 安装包，解压到新文件夹。如需恢复旧版，请先阅读安装说明中的“安装包缺少文件”。':'请核对源码并重新构建。';
  if(portable)for(const rel of ['manifest.sha256.json','plugin/plugin.json'])
    requireValid(fs.existsSync(join(root,rel)),'安装包缺少 '+rel+'。'+repair);
  const dist=portable?root:join(root,'dist');
  if(!portable)requireValid(fs.existsSync(join(dist,'manifest.sha256.json')),
    '当前是尚未构建的源码目录。双击安装请从 ThreadWarp 发布页下载文件名含 conversation-recap-mac-v 的完整 Mac 安装包。维护者可先运行 node scripts/build.mjs。');
  const m=readJson(join(dist,'manifest.sha256.json'));
  const name=pluginName+'-v'+m.version+'.zip';
  requireValid(m.plugin===pluginName && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(m.version) && basename(m.zipArchive)===name,'版本清单不匹配。');
  const archive=join(dist,name);
  if(portable)requireValid(fs.existsSync(archive),'安装包缺少内层 ZIP '+name+'。'+repair);
  owned(archive);
  const archiveBytes=fs.readFileSync(archive);
  requireValid(sha(archiveBytes)===m.zipSha256 && archiveBytes.length===m.zipBytes,'ZIP 与校验清单不一致。'+repair);
  const digest=fingerprint(m.files);
  const directory=portable?join(root,'plugin'):join(dist,pluginName);
  const staged=tree(directory);
  requireValid(staged.version===m.version && staged.digest===digest && tree(join(root,'plugin')).digest===digest,'展开目录、源码与校验清单不一致。'+repair);
  const paths=execFileSync('/usr/bin/unzip',['-Z1',archive],{encoding:'utf8',timeout:30000}).trimEnd().split('\n');
  requireValid(paths.length===m.fileCount && new Set(paths).size===m.fileCount && paths.length===Object.keys(m.files).length,'ZIP 文件数量不一致。');
  for(const p of paths) {
    requireValid(Object.hasOwn(staged.files,p),'ZIP 包含未列出的文件。');
    requireValid(sha(execFileSync('/usr/bin/unzip',['-p',archive,p],{maxBuffer:2097152,timeout:30000}))===m.files[p],'ZIP 内容与源码不一致。');
  }
  const validation={dir:cli.validate(directory),zip:cli.validate(archive)};
  return {directory,archive,digest,manifest:m,validation};
}
