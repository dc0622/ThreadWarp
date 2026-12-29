#!/usr/bin/env node
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {inspectKit,manageWindows,printStatus} from './manage-windows.mjs';
import {readerMessage,runEntry} from './reader.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const actions=new Set(['read','preview','install','restore','status']);
async function confirm(action) {
  if(!stdin.isTTY || !stdout.isTTY)return false;
  const cli=createInterface({input:stdin,output:stdout});
  try {
    const question=action==='install'?
      '安装或升级 ThreadWarp？请保留本目录和备份，以便恢复。':
      '恢复到本目录安装前的状态？若当时未安装，恢复会移除本次安装。';
    return /^y$/i.test((await cli.question(question+' [y/N] ')).trim());
  } finally {cli.close();}
}

async function main(args) {
  const [action,flag]=args;
  const reader=action==='read' || action==='preview';
  const check=args.length===2 && flag==='--check';
  const prompt=action==='read' && args.length===2 && flag==='--prompt';
  if(!actions.has(action) || (args.length>1 && !(reader && flag==='--no-open') && !check && !prompt))
    throw Error('入口参数无效。请使用解压后的启动文件。');
  const kit=inspectKit(root);
  if(check) {
    console.log(JSON.stringify({ok:true,action,version:kit.version,files:kit.count}));
    return;
  }
  if(reader) {
    try {await runEntry(action,args.slice(1));}
    catch(error) {throw Error(readerMessage(error));}
    return;
  }
  if(action!=='status') {
    const status=manageWindows('status');
    printStatus(status);
    if(action==='install' && status.matchesRelease && !status.pending) {
      console.log('此版本已经安装，无需重复安装。');return;
    }
    if(action==='restore' && !status.canRestore && !status.pending)
      throw Error('当前目录没有可用恢复记录。请使用安装时保留的原目录。');
    if(!await confirm(action)) {console.log('已取消，未更改安装。');return;}
  }
  printStatus(manageWindows(action));
}
try {await main(process.argv.slice(2));}
catch(error) {
  console.error(error.code?'无法读取完整套件。请重新解压并核对目录权限。':error.message);
  process.exitCode=1;
}
