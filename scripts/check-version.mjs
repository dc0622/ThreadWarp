#!/usr/bin/env node
// Exercise the release CLI in a disposable repository, including from a source ZIP.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {devNull, tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const cli='scripts/prepare-next.mjs', manager='scripts/manage.mjs', list='scripts/plugin-files.json';
const manifest='plugin/plugin.json', pane='plugin/sidecars/recap_pane/package.json';
const guide='安装说明.md', readme='README.md', readmeEn='README_EN.md', agentGuide='docs/INSTALL_AGENT.md', pluginDoc='plugin/README.md';
const targets=[manifest,pane,manager,readme,readmeEn,agentGuide,pluginDoc,guide].sort();
const hash=data=>createHash('sha256').update(data).digest('hex');

function run(temp) {
  const cwd=join(temp,'checkout'), home=join(temp,'home'), empty=join(temp,'empty');
  for(const dir of [cwd,home,empty])fs.mkdirSync(dir,{mode:0o700});
  const env={
    HOME:home,USERPROFILE:home,PATH:process.env.PATH,TMPDIR:temp,TEMP:temp,TMP:temp,
    GIT_CONFIG_GLOBAL:devNull,GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'',
    GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0',GIT_CEILING_DIRECTORIES:temp,
    GIT_AUTHOR_NAME:'Release test',GIT_COMMITTER_NAME:'Release test',
    GIT_AUTHOR_EMAIL:'release-test',GIT_COMMITTER_EMAIL:'release-test',
  };
  if(process.platform==='win32')env.SystemRoot=process.env.SystemRoot;
  const options={cwd,env,stdio:'pipe',encoding:'utf8',timeout:30000,windowsHide:true};
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+empty,...args],options).trimEnd();
  const path=name=>join(cwd,name);
  const read=name=>fs.readFileSync(path(name),'utf8');
  const save=(name,text)=>fs.writeFileSync(path(name),text);
  const json=name=>JSON.parse(read(name));
  function copy(name) {
    const source=join(root,name);
    assert(fs.lstatSync(source).isFile() && fs.realpathSync(source)===source,'缺少源码或存在链接 '+name);
    fs.mkdirSync(dirname(path(name)),{recursive:true});
    fs.copyFileSync(source,path(name),fs.constants.COPYFILE_EXCL);
  }
  for(const name of [list,cli,manager,'scripts/release.mjs',readme,readmeEn,agentGuide,guide])copy(name);
  const inventory=json(list);
  assert.deepEqual(inventory,[...new Set(inventory)].sort());
  for(const file of inventory) {
    assert(file.split('/').every(part=>/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part)),'无效的插件路径');
    copy('plugin/'+file);
  }
  const digest=()=>hash(JSON.stringify(Object.fromEntries(inventory.map(file=>
    [file,hash(fs.readFileSync(path('plugin/'+file)))]))));
  const {version:current,displayName}=json(manifest);
  assert.equal(current,json(pane).version);
  const title='# '+displayName+' ';
  assert.equal(read(pluginDoc).split(/\r?\n/)[0],title+current);
  assert.equal(read(guide).split(/\r?\n/)[0],title+current+' · Mac 安装说明');
  const major=Number(current.split('.')[0])+1;
  // These two distinct versions collide if their dots are simply removed.
  const first=major+'.3.10', second=major+'.31.0', third=major+'.31.1';
  const archiveTargets=targets.map(read);
  for(const args of [[first],[first,'--write']])invoke(args,/源码压缩包.*完整仓库.*MAINTAINING/);
  assert.deepEqual(targets.map(read),archiveTargets,'源码压缩包中的文件不得被版本准备工具改写');
  assert(!fs.existsSync(path('.prepare-next')) && !fs.existsSync(path('.git')));
  console.log('✓ 源码快照缺少 Git 历史时，预览与写入均会说明如何取得完整仓库');
  const links=v=>'当前版本 '+v+'\n[版本](/releases/tag/v'+v+')\n'+
    '[下载](/releases/download/v'+v+'/conversation-recap-mac-v'+v+'.zip)\n';
  const history='\n## 历史版本\n'+links(current);
  save(readme,title+current+'\n'+links(current)+'\n'+read(readme)+history);
  // A previous release may have a different display name. Its own title and
  // metadata must agree, but a rename in the working tree must remain possible.
  const activeManifest=read(manifest), activeDoc=read(pluginDoc);
  const priorName=displayName+' (previous)';
  save(manifest,JSON.stringify({...json(manifest),displayName:priorName},null,2)+'\n');
  save(pluginDoc,'# '+priorName+' '+activeDoc.slice(title.length));
  git('init','-q','--template='+empty);
  assert.equal(fs.realpathSync(git('rev-parse','--show-toplevel')),cwd);
  git('add','--','plugin','scripts',readme,readmeEn,agentGuide,guide);
  git('commit','-qm','Release '+current);

  function snapshot() {
    const files={};
    function scan(prefix='') {
      for(const entry of fs.readdirSync(path(prefix),{withFileTypes:true})) {
        const name=prefix+entry.name;
        if(name==='.git')continue;
        if(entry.isDirectory()) {
          files[name]='/';
          scan(name+'/');
        } else {
          assert(entry.isFile(),'发现意外文件 '+name);
          const stat=fs.statSync(path(name),{bigint:true});
          files[name]=[hash(fs.readFileSync(path(name))),stat.mode,stat.mtimeNs,stat.ino].join('/');
        }
      }
    }
    scan();
    return {files,refs:git('show-ref','--head'),index:git('ls-files','--stage')};
  }
  function invoke(args,expectedError) {
    const child=spawnSync(process.execPath,[cli,...args],options);
    if(child.error)throw child.error;
    assert.equal(child.status,expectedError?1:0,child.stderr || child.stdout);
    if(expectedError)assert.match(child.stderr,expectedError);
    return child.stdout;
  }
  function refuse(version,reason) {
    const before=snapshot();
    invoke([version,'--write'],reason);
    assert.deepEqual(snapshot(),before,'拒绝操作后仓库应保持原样');
  }
  refuse(first,/可追溯/);
  git('tag','-a','v'+current,'-m','Published '+current);
  const published=digest();
  save(manifest,activeManifest);
  save(pluginDoc,activeDoc);
  refuse(current,/必须高于/);
  refuse('0.0.0',/必须高于/);
  refuse(first+'-beta',/用法/);
  // A tag outside HEAD's history still occupies its name.
  const detached=git('commit-tree',git('rev-parse','HEAD^{tree}'),'-m','Other branch');
  const taken='v'+major+'.40.0';
  git('tag',taken,detached);
  refuse(taken,/已存在/);
  const originalPane=read(pane);
  save(pane,JSON.stringify({...json(pane),version:first}));
  refuse(first,/名称或版本不匹配/);
  save(pane,originalPane);
  const existing=read(manager);
  fs.appendFileSync(path(manager),"\nexport const duplicate='"+published+"';\n");
  refuse(first,/已登记/);
  save(manager,existing);
  console.log('✓ 无标签、同版、降版、无效版本、目标标签已占用、版本不一致、重复登记均拒绝写入');

  // Tag, HEAD, index and working tree must all differ. Only the tag is eligible.
  const candidates=new Set([published]);
  for(const stage of ['提交','暂存','工作区']) {
    fs.appendFileSync(path(pluginDoc),'\n'+stage+'修改\n');
    if(stage!=='工作区')git('add','--',pluginDoc,manifest);
    if(stage==='提交')git('commit','-qm','Post-release change');
    candidates.add(digest());
  }
  assert.equal(candidates.size,4);
  save('notes.txt','未跟踪的维护笔记\n');
  const before=snapshot();
  const preview=invoke([first]);
  assert.match(preview,/仅预览/);
  assert(preview.includes(published));
  for(const name of targets)assert(preview.trim().split('\n').some(line=>line.trim()===name));
  assert.deepEqual(snapshot(),before,'预览改动了文件、索引或引用');
  fs.mkdirSync(path('.prepare-next'));
  save('.prepare-next/notes','未完成的备份');
  refuse(first,/未完成的操作/);
  fs.rmSync(path('.prepare-next'),{recursive:true});
  console.log('✓ 预览零写入，旧版指纹来自已发布标签，遇到未完成的备份停止');

  function upgrade(from,to,expected) {
    const state=snapshot(), original=read(manager), doc=read(pluginDoc);
    const meta=[json(manifest),json(pane)];
    const result=invoke([from===current?to:'v'+to,'--write']);
    assert.match(result,/已写入/);
    assert(result.includes(expected));
    const after=snapshot();
    assert.equal(after.refs,state.refs);
    assert.equal(after.index,state.index);
    assert.deepEqual(Object.keys(after.files).sort(),Object.keys(state.files).sort());
    assert.deepEqual(Object.keys(state.files).filter(k=>state.files[k]!==after.files[k]).sort(),targets);
    for(const [i,name] of [manifest,pane].entries())assert.deepEqual(json(name),{...meta[i],version:to});
    assert.equal(read(pluginDoc),title+to+doc.slice(title.length+from.length));
    assert.equal(read(guide).split(/\r?\n/)[0],title+to+' · Mac 安装说明');
    assert(read(guide).includes('conversation-recap-mac-v'+to+'.zip'));
    assert(read(readme).startsWith(title+to+'\n'+links(to)) && read(readme).endsWith(history));
    assert(read(readmeEn).includes('Current version '+to) && read(readmeEn).includes('conversation-recap-mac-v'+to+'.zip'));
    assert(read(agentGuide).includes('conversation-recap-mac-v'+to+'.zip') && read(agentGuide).includes('ThreadWarp '+to));
    for(const name of [readme,readmeEn,agentGuide]) {
      assert(read(name).includes('/releases/download/v'+to+'/conversation-recap-windows-v'+to+'.zip'),name);
      assert(read(name).includes('/releases/download/v'+to+'/conversation-recap-windows-portable-x64-v'+to+'.zip'),name);
    }
    const id='release_'+from.replaceAll('.','_');
    const declaration="export const "+id+"='"+expected+"';";
    const updated=read(manager);
    assert(updated.includes(declaration));
    assert(updated.match(/const independent=new Set\(\[([\w,]+)\]\);/)?.[1].split(',').includes(id));
    // Removing only the new record must restore every byte of the previous manager.
    const eol=original.includes('\r\n')?'\r\n':'\n';
    assert.equal(updated.replace(declaration+eol,'').replace(','+id+']);',']);'),original);
    console.log('✓ '+from+' → '+to+' 仅改八份版本文件，保留历史记录、工作改动和暂存区');
  }
  upgrade(current,first,published);
  refuse(second,/可追溯/);
  for(const [from,to] of [[first,second],[second,third]]) {
    git('add','-u');
    git('commit','-qm','Release '+from);
    git('tag','v'+from);
    upgrade(from,to,digest());
  }
  assert.equal(read('notes.txt'),'未跟踪的维护笔记\n');
}

const temp=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'recap-version-'));
try {run(temp);}
finally {fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
console.log('✓ 版本工具回归通过，已清理临时仓库');
