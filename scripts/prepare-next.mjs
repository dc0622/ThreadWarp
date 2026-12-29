#!/usr/bin/env node
// Prepare a local release diff. Never commit, tag, fetch, install, or publish.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {dirname, join} from 'node:path';
import {devNull} from 'node:os';
import {fingerprint, pluginName, requireValid as check, root, sha} from './release.mjs';

const help='用法：node scripts/prepare-next.mjs 主版本.次版本.修订号 [--write]\n默认只预览。请先确认当前版本的本地 Git 标签来自可信发布。';
const manifest='plugin.json', pane='sidecars/recap_pane/package.json';
const semver=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const valid=v=>typeof v==='string' && semver.test(v) && v.split('.').every(n=>Number.isSafeInteger(Number(n)));
function newer(a,b) {
  const before=b.split('.').map(Number);
  for(const [i,n] of a.split('.').map(Number).entries())if(n!==before[i])return n>before[i];
  return false;
}

function git(...args) {
  return execFileSync('git',['--no-optional-locks','--no-replace-objects',...args],{
    cwd:root,stdio:'pipe',timeout:15000,maxBuffer:8*1024*1024,
    env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:devNull,
      GIT_ALLOW_PROTOCOL:'',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'},
  });
}
function revision(current,next) {
  check(fs.existsSync(join(root,'.git')),
    '当前目录没有 Git 历史。源码压缩包可以直接测试和构建。准备新版本请克隆完整仓库并核对上版标签，详见 MAINTAINING.md。');
  check(fs.realpathSync(git('rev-parse','--show-toplevel').toString().replace(/\r?\n$/,''))===root,
    '请在独立的项目 Git 仓库中准备版本。');
  const head=git('rev-parse','--verify','HEAD').toString().trim();
  const tags=git('tag','--merged',head,'--list','v*').toString().trim().split('\n');
  check(tags.includes('v'+current),'未找到当前分支可追溯的本地标签 v'+current+'。');
  check(!tags.some(tag=>valid(tag.slice(1)) && newer(tag.slice(1),current)),'版本信息落后于当前分支已有的标签。');
  check(!git('tag','--list','v'+next).length,'目标版本的标签已存在。');
  const commit=git('rev-parse','--verify','refs/tags/v'+current+'^{commit}').toString().trim();
  return {head,commit};
}

function metadata(get) {
  const a=JSON.parse(get(manifest)), b=JSON.parse(get(pane));
  check(a.name===pluginName && b.name===pluginName+'-pane' && valid(a.version) && a.version===b.version &&
    typeof a.displayName==='string' && a.displayName.trim() && !/[\r\n]/.test(a.displayName),
    '插件与侧栏的名称或版本不匹配。');
  return a;
}
function publishedDigest(commit,current) {
  // Hash exact Git blob bytes without checkout filters, including files edited or deleted locally.
  const inventory=JSON.parse(git('cat-file','blob',commit+':scripts/plugin-files.json'));
  const files=new Map();
  for(const row of git('ls-tree','-rz',commit,'--','plugin/').toString().split('\0').slice(0,-1)) {
    const entry=/^100(?:644|755) blob ([a-f0-9]+)\tplugin\/(.+)$/.exec(row);
    check(entry && entry[2].split('/').every(n=>/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(n)),
      '旧版标签内含链接或其他不支持的文件。');
    files.set(entry[2],git('cat-file','blob',entry[1]));
  }
  check(JSON.stringify([...files.keys()].sort())===JSON.stringify(inventory),'旧版标签中的插件与其文件清单不符。');
  const published=metadata(name=>files.get(name));
  check(published.version===current,'旧版标签与当前版本信息不符。');
  check(files.get('README.md')?.toString().split(/\r?\n/)[0]==='# '+published.displayName+' '+current,
    '旧版标签中的插件说明版本不符。');
  return fingerprint(Object.fromEntries([...files].map(([name,data])=>[name,sha(data)])));
}

function register(source,version,digest) {
  const name='release_'+version.replaceAll('.','_');
  const anchor=/^export const previousRelease=/gm;
  const set=/^([ \t]*const independent=new Set\(\[)([\w,]+)(\]\);)\r?$/gm;
  const matches=[...source.matchAll(set)];
  check(source.match(anchor)?.length===1 && matches.length===1,'无法确认旧版登记位置。');
  const items=matches[0][2].split(',');
  check(['candidate030','release031','release032','release033'].every(id=>items.includes(id)) &&
    items.length===new Set(items).size && items.every(id=>/^(?:candidate030|release\d+|release_\d+_\d+_\d+)$/.test(id) &&
    new RegExp("^export const "+id+"='[a-f0-9]{64}';\\r?$",'m').test(source)),'已有升级记录不完整。');
  check(!new RegExp('\\b'+name+'\\b').test(source) && !source.includes(digest),'旧版指纹或版本名称已登记，请先核对。');
  const eol=source.includes('\r\n')?'\r\n':'\n';
  const updated=source.replace(anchor,"export const "+name+"='"+digest+"';"+eol+'$&')
    .replace(set,line=>line.replace(']);',','+name+']);'));
  execFileSync(process.execPath,['--input-type=module','--check'],{input:updated,stdio:'pipe',timeout:10000});
  return updated;
}

function read(file) {
  const st=fs.lstatSync(file);
  check(st.isFile() && st.nlink===1 && fs.realpathSync(file)===file,'拒绝改写链接或非常规文件。');
  const data=fs.readFileSync(file);
  const text=data.toString();
  check(Buffer.from(text).equals(data) && !text.includes('\0'),'文件不是有效的 UTF-8 文本。');
  return {text,mode:st.mode & 0o777};
}
function verify(change,expected) {
  const {text,mode}=read(change.path);
  check(text===expected && mode===change.mode,change.name+' 已被其他程序修改。');
}
function apply(changes,recheck) {
  // A single staging directory doubles as a lock. Leave readable originals
  // behind if a concurrent edit prevents rollback or the process is killed.
  const stage=join(root,'.prepare-next');
  try {fs.mkdirSync(stage,{mode:0o700});}
  catch(error) {
    if(error.code==='EEXIST')throw Error('检测到另一次版本准备或未完成的操作，请检查 .prepare-next 中的备份。');
    throw error;
  }
  const done=[];
  let keep=false;
  try {
    for(const item of changes) {
      for(const key of ['before','after']) {
        const file=join(stage,key,item.name);
        fs.mkdirSync(dirname(file),{recursive:true});
        fs.writeFileSync(file,item[key],{flag:'wx',flush:true});
        fs.chmodSync(file,item.mode);
      }
    }
    recheck();
    for(const item of changes) {
      verify(item,item.before);
      fs.renameSync(join(stage,'after',item.name),item.path);
      done.push(item);
    }
    recheck();
    for(const item of changes)verify(item,item.after);
  } catch(error) {
    for(const item of done.reverse()) {
      try {
        verify(item,item.after);
        fs.renameSync(join(stage,'before',item.name),item.path);
      } catch {keep=true;}
    }
    if(keep)throw Error('部分文件无法安全回退，已保留原文件备份于 .prepare-next/before。'+error.message);
    throw error;
  } finally {
    if(!keep)fs.rmSync(stage,{recursive:true,force:true});
  }
}

function updateLinks(text,current,next,displayName='') {
  const boundary=text.search(/^#{1,6}\s*(?:历史|版本历史|版本记录|更新日志|更新记录|变更记录|发布历史|过往版本|Changelog|Previous releases)/im);
  const end=boundary<0?text.length:boundary;
  const brand=displayName?displayName.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'[ \\t]+|':'';
  const pattern=new RegExp('((?<![\\p{L}\\p{N}_])(?:'+brand+'(?:当前)?版本[ \\t：:*]*|(?:Current[ \\t]+)?[Vv]ersion[ \\t:*]+)v?|conversation-recap-(?:mac|source|sidecar|windows|windows-portable-x64)-v|/releases/(?:download|tag)/v)'+
    current.replaceAll('.','\\.')+'(?=\\.zip\\b|[^.\\w+-]|$)','gu');
  return text.slice(0,end).replace(pattern,(_,prefix)=>prefix+next)+text.slice(end);
}

function main(args) {
  if(args.length===1 && args[0]==='--help')return console.log(help);
  const next=args[0]?.replace(/^v/,'');
  check(valid(next) && (args.length===1 || (args.length===2 && args[1]==='--write')),help);
  const changes=[];
  function load(name) {
    const path=join(root,name);
    const {text,mode}=read(path);
    const item={name,path,mode,before:text,after:text};
    changes.push(item);
    return item;
  }
  const json=new Map([manifest,pane].map(name=>[name,load('plugin/'+name)]));
  const {version:current,displayName}=metadata(name=>json.get(name).before);
  check(newer(next,current),'目标版本必须高于 '+current+'。');
  const {commit,head}=revision(current,next);
  const digest=publishedDigest(commit,current);
  for(const item of json.values()) {
    check(item.before.match(/"version"\s*:/g)?.length===1,'无法唯一定位版本字段。');
    item.after=item.before.replace(/("version"\s*:\s*")[^"]+"/,(_,prefix)=>prefix+next+'"');
  }
  check(metadata(name=>json.get(name).after).version===next,'版本字段未正确更新。');
  const manager=load('scripts/manage.mjs');
  manager.after=register(manager.before,current,digest);
  const title='# '+displayName+' ';
  for(const [file,suffix] of [['plugin/README.md',''],['安装说明.md',' · Mac 安装说明']]) {
    const item=load(file);
    check(item.before.split(/\r?\n/)[0]===title+current+suffix,file+' 标题与当前版本不一致。');
    item.after=title+next+item.before.slice(title.length+current.length);
    if(suffix) {
      const archive='conversation-recap-mac-v'+current+'.zip';
      const count=item.after.split(archive).length;
      item.after=updateLinks(item.after,current,next,displayName);
      check(item.after.split(archive).length<count,'安装说明中缺少当前版本的安装包名。');
    }
  }
  for(const file of ['README.md','README_EN.md','docs/INSTALL_AGENT.md']) {
    if(fs.lstatSync(join(root,file),{throwIfNoEntry:false})) {
      const doc=load(file);
      doc.after=updateLinks(doc.before,current,next,displayName);
      for(const prefix of [title,title+'v']) {
        if(doc.after.split(/\r?\n/)[0]===prefix+current)doc.after=prefix+next+doc.after.slice(prefix.length+current.length);
      }
    }
  }
  const recheck=()=>{
    const now=revision(current,next);
    check(now.commit===commit && now.head===head,'准备过程中 Git 标签或分支发生变化。');
  };
  const changed=changes.filter(c=>c.before!==c.after);
  const write=args[1]==='--write';
  if(write)apply(changed,recheck);
  console.log((write?'已写入':'仅预览')+'  '+current+' → '+next+'\n旧版标签 v'+current+'  '+commit+
    '\n旧版指纹  '+digest+'\n'+changed.map(c=>'  '+c.name).join('\n')+
    (write?'\n请核对 git diff，执行离线测试并重新构建。':'\n确认后在命令末尾加 --write 写入。'));
}
try {main(process.argv.slice(2));}
catch(error) {
  console.error('版本准备失败。'+error.message);
  process.exitCode=1;
}
