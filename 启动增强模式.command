#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
unset NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY
if (( $# > 1 )) || [[ $# == 1 && "${1:-}" != --check ]]; then
  print -u2 '仅支持双击启动或使用 --check 只读检查。'
  exit 2
fi
if [[ -n "${SSH_CONNECTION:-}${SSH_CLIENT:-}" ]]; then
  print -u2 '增强模式仅支持本机操作。请在 Mac 桌面上检查。若已安装并启用插件，可使用标准侧栏。'
  exit 2
fi
if ! command -v node >/dev/null || [[ "$(node -p 'const [a,b]=process.versions.node.split(".").map(Number); (a>22||a===22&&b>=4)&&typeof WebSocket==="function"' 2>/dev/null)" != true ]]; then
  print -u2 '双击脚本未找到可用的 Node.js 22.4 或更高版本，建议用 24 LTS。请检查 ~/.local/bin、/opt/homebrew/bin 或 /usr/local/bin 中的 node。'
  exit 2
fi

exec node --input-type=module - "$@" <<'NODE'
import {spawnSync} from 'node:child_process';
import {accessSync,constants,realpathSync,statSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const checkOnly=process.argv[2]==='--check';
const standard='若已安装并启用插件，可从 Antigravity 工具栏或插件菜单打开 ThreadWarp 标准侧栏。';
const repair='安装包不完整。请保留原安装文件夹和隐藏备份，重新下载同版本的完整 Mac 安装包，解压到新文件夹。';
const beforeQuit='请先另存未发送的草稿，等回复结束并保存工作，再用 ⌘Q 完全退出 Antigravity。';
const risk='同机程序可能通过调试接口查看或操作客户端。请只在可信电脑上使用。结束本次增强启动时，'+beforeQuit+'然后从普通图标重新打开。';
function fail(message,code=1){
  console.error(message);
  process.exit(code);
}
const bridge=await import('./plugin/bridge/host.mjs').catch(()=>null);
if(typeof bridge?.desktopWindows!=='function')fail(repair,2);

function isRunning(){
  const result=spawnSync('/usr/bin/pgrep',['-x','-u',String(process.getuid()),'Antigravity'],{timeout:2000,stdio:'ignore'});
  if(result.error || ![0,1].includes(result.status))fail('无法确认 Antigravity 运行状态，已停止启动。'+standard);
  return result.status===0;
}
async function coldStart(){
  const bundles=['Antigravity.app','Antigravity Beta.app','Antigravity Canary.app'];
  const app=['/Applications',join(homedir(),'Applications')]
    .flatMap(dir=>bundles.map(name=>join(dir,name)))
    .find(path=>{
      const bins=[join(path,'Contents/MacOS/Antigravity'),join(path,'Contents/MacOS/Electron')];
      return bins.some(bin=>{
        try{accessSync(bin,constants.X_OK);return statSync(bin).isFile();}catch{return false;}
      });
    });
  if(!app)fail('请将 Antigravity 桌面版安装到系统或个人的“应用程序”文件夹。',2);
  const release=await import('./scripts/release.mjs').catch(()=>null);
  if(!release)fail(repair,2);
  const {cliFor,pluginName}=release;
  let entries;
  try{entries=cliFor().list().filter(item=>item.name===pluginName);}
  catch{fail('请检查 ~/.local/bin、/opt/homebrew/bin 或 /usr/local/bin 中的官方 agy 和插件安装状态。未启动调试接口。',2);}
  const expectedDir=join(homedir(),'.gemini/config/plugins',pluginName);
  let realEntry='',realExpected='';
  try{realEntry=entries[0]?.path?realpathSync(entries[0].path):'';realExpected=realpathSync(expectedDir);}catch{}
  if(entries.length!==1 || !entries[0].enabled || (entries[0].source && entries[0].source!=='antigravity') || !realEntry || realEntry!==realExpected){
    fail('请先安装并启用“ThreadWarp”，再启动增强模式。未启动调试接口。',2);
  }
  if(isRunning())return false;
  console.log('即将启动 Antigravity 并打开本机调试接口。'+risk);
  const opened=spawnSync('/usr/bin/open',['-a',app,'--args','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0'],
    {timeout:8000,stdio:'ignore'});
  if(opened.error || opened.status!==0)fail('系统未确认启动请求，请检查客户端和系统权限。'+standard);
  return true;
}

// Read-only checks never invoke open or activate an existing window.
const launched=!checkOnly && !isRunning() && await coldStart();
if(launched)console.log('正在核对本机调试接口和会话窗口，最多等待约 20 秒…');
else console.log(checkOnly?'正在只读检查，不会启动或切换窗口。':'Antigravity 已运行，只读检查现有窗口。');
const limit=launched?20000:7000;
const deadline=performance.now()+limit;
let sessionDeadline;
const unavailable=()=>{
  if(checkOnly)fail('没有确认可用的本机调试接口。'+standard);
  fail((launched?'等待本机调试接口超时。':'当前客户端的本机调试接口不可用。')+
    '请确认客户端使用默认配置目录。'+beforeQuit+'然后再双击“启动增强模式.command”。'+standard);
};
const timeout=setTimeout(unavailable,limit);
for(;;){
  const status=await bridge.desktopWindows();
  if(status.available){
    // A cold Electron process may expose an empty list before restoring its tabs.
    if(launched && !status.conversation){
      sessionDeadline??=Math.min(deadline-900,performance.now()+3500);
      if(performance.now()<sessionDeadline){await delay(500);continue;}
    }
    clearTimeout(timeout);
    if(!launched)console.log(risk);
    if(!status.conversation)fail('本机调试接口已响应，尚未发现可用的本机会话。请在主栏打开一段已有聊天，再检查输入框旁的“ThreadWarp”。'+standard,3);
    console.log('本机调试接口已响应，已发现本机会话窗口。请以输入框旁的“ThreadWarp”和侧栏模型状态确认连接。');
    break;
  }
  if(!launched || performance.now()>=deadline)unavailable();
  await delay(600);
}
NODE
