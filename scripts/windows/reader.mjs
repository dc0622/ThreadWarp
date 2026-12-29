#!/usr/bin/env node
// A selected log is only re-read on request. The random identifier in the URL
// is new for each view and has no relationship to the original file or chat.
import {localPathMatches} from './paths.mjs';
import {execFileSync,spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {lstatSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,extname,isAbsolute,join,relative,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {MAX_TRANSCRIPT_BYTES,readSafeFileUtf8} from '../../plugin/sidecars/recap_pane/lib/paths.mjs';
import {parseTranscriptText} from '../../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {startPreview,startReaderServer} from '../preview.mjs';

class ReaderError extends Error {
  constructor(message,state='snapshot_unavailable') {super(message);this.state=state;}
}
const invalid='请选择本机的普通 .jsonl 文件。建议使用 transcript_full.jsonl。';
const changed='读取时日志仍在变化，请等写入完成后重试。';
const replaced='原文件已更换，请用 Read.cmd 重新选择。';
const encoding='无法按 UTF-8 读取日志。若仍在写入，请稍后再试。持续失败请核对文件编码，选择 UTF-8 JSONL 原件。';
const incomplete='有未写完或损坏的记录。请稍后再试，持续失败请用 Read.cmd 重新选择原日志。';
const noTurns='没有找到可读的 Antigravity 对话轮次。请核对所选日志的内容与格式。';

// Compare against the last snapshot the service actually accepted. Metadata
// stays outside the parsed transcript, including on rejected refreshes.
const stamps=new WeakMap();
function inspectSelection(input,expected) {
  if(typeof input!=='string' || !input || /^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(input) ||
     extname(input).toLowerCase()!=='.jsonl')throw new ReaderError(invalid);
  const path=resolve(input);
  if(process.platform==='win32' && !/^[a-z]:\\[^:]*$/i.test(path))throw new ReaderError(invalid);
  let stat,real;
  try {stat=lstatSync(path);real=realpathSync.native(path);}
  catch {throw new ReaderError('无法打开所选文件。请检查它是否还在本机，以及你是否有读取权限。');}
  if(!stat.isFile() || stat.nlink!==1 || !localPathMatches(path))throw new ReaderError(invalid);
  // NTFS file identifiers may exceed Number.MAX_SAFE_INTEGER. Never follow a
  // rename or silently adopt a replacement file from the same directory.
  let identity;
  try {identity=lstatSync(real,{bigint:true});} catch {throw new ReaderError(changed);}
  const {dev,ino,birthtimeNs}=identity;
  if(!identity.isFile() || identity.nlink!==1n || Number(dev)!==stat.dev || Number(ino)!==stat.ino)
    throw new ReaderError(changed);
  if(expected && (!ino || real!==expected.real || dev!==expected.dev || ino!==expected.ino ||
     birthtimeNs!==expected.birthtimeNs))throw new ReaderError(replaced,'snapshot_replaced');
  return {path,real,stat,identity};
}

function fileState(selection,snapshot) {
  try {
    const {identity}=inspectSelection(selection.real,selection);
    const stamp=stamps.get(snapshot);
    if(!stamp) return 'unavailable';
    return ['size','mtimeNs','ctimeNs'].some(k=>identity[k]!==stamp[k])?'changed':'same';
  } catch (error) {
    return error?.state==='snapshot_replaced'?'replaced':'unavailable';
  }
}

function readSnapshot(input,id,expected=null) {
  const {path,real,stat,identity}=inspectSelection(input,expected);
  if(stat.size>MAX_TRANSCRIPT_BYTES)throw new ReaderError('这份日志超过 96 MiB。请改选较小的 transcript.jsonl。');
  if(!stat.size)throw new ReaderError('这份日志还是空的。请等一轮对话写完再打开。');
  const read=readSafeFileUtf8(real,stat);
  if(read.reason==='invalid_utf8')throw new ReaderError(encoding);
  if(!read.ok || Buffer.byteLength(read.text)!==stat.size || read.stat.size!==stat.size ||
     read.stat.mtimeMs!==stat.mtimeMs || read.stat.ctimeMs!==stat.ctimeMs)
    throw new ReaderError(changed);
  let after;
  try {after=lstatSync(real,{bigint:true});} catch {throw new ReaderError(changed);}
  if(!after.isFile() || after.nlink!==1n || !localPathMatches(real) ||
     ['size','mtimeNs','ctimeNs','birthtimeNs','dev','ino'].some(k=>identity[k]!==after[k]))
    throw new ReaderError(changed);
  const full=expected?.full ?? (basename(path).toLowerCase()==='transcript_full.jsonl');
  let parsed;
  try {
    parsed=parseTranscriptText(read.text,{conversationId:id,
      logSource:full?'transcript_full':'transcript_compact_fallback',fileSize:stat.size,mtimeMs:stat.mtimeMs});
  } catch {throw new ReaderError(noTurns);}
  const broken=parsed.stats.malformedLines;
  if(broken && (expected || !parsed.turns.length))throw new ReaderError(incomplete,'snapshot_incomplete');
  if(!parsed.turns.length)throw new ReaderError(noTurns);
  if(!full)parsed.warnings[0]='所选文件无法确认为完整日志，部分历史可能缺失。决定清单仅供参考。';
  const {dev,ino,birthtimeNs,size,mtimeNs,ctimeNs}=after;
  const snapshot={ok:true,state:'ready',...parsed};
  stamps.set(snapshot,{size,mtimeNs,ctimeNs});
  return {selection:{real,dev,ino,birthtimeNs,full},snapshot};
}

// No path or ID from a browser is accepted. Keep only the original selection
// in this closure, not the first snapshot or a copy of the transcript.
function bindReload(selection,id) {
  return () => {
    try {return readSnapshot(selection.real,id,selection).snapshot;}
    catch(error) {
      if(error instanceof ReaderError)return {ok:false,state:error.state,error:error.message};
      throw error;
    }
  };
}

// Generate a per-save comparison value from the identity already checked
// while opening this file. Never send the path or raw file identifiers.
function bindProgressWitness({dev,ino,birthtimeNs}) {
  if (dev<0n || ino<=0n || birthtimeNs<=0n) return null;
  return salt=>createHash('sha256')
    .update(['ThreadWarp/marks/1',dev,ino,birthtimeNs,salt].join('|')).digest('hex');
}

export async function startReader(path,{timed=false}={}) {
  const id=randomUUID();
  const {snapshot,selection}=readSnapshot(path,id);
  const root=mkdtempSync(join(realpathSync(tmpdir()),'tw-read-'));
  let server,closed=false;
  async function close() {
    if(closed)return;
    closed=true;
    try {await server?.close();}
    finally {rmSync(root,{recursive:true,force:true,maxRetries:3});}
  }
  try {
    server=await startReaderServer({snapshot,reloadSnapshot:bindReload(selection,id),appDataDir:root,
      checkSnapshot:timed?current=>fileState(selection,current):null,
      progressWitness:bindProgressWitness(selection),
      lockDefaultConversation:true,defaultConversationId:id},timed,close);
    return {url:server.baseUrl+'/?conversationId='+id,close};
  } catch(error) {await close();throw error;}
}

// Only the fixed system dialog script goes to PowerShell. A selected path
// travels back via stdout and is never interpolated into a shell command.
const dialog=String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$picker = [System.Windows.Forms.OpenFileDialog]::new()
try {
  if ([Globalization.CultureInfo]::CurrentUICulture.Name -match '^zh-(CN|SG|Hans)(-|$)') {
    $picker.Title = 'ThreadWarp - 打开 Antigravity 对话日志'
    $picker.Filter = 'Antigravity 对话日志 (*.jsonl)|*.jsonl'
  } else {
    $picker.Title = 'ThreadWarp - Open an Antigravity transcript'
    $picker.Filter = 'Antigravity transcript (*.jsonl)|*.jsonl'
  }
  # Hint only. Leave missing or redirected profiles to the system picker.
  if ($env:USERPROFILE -match '^[a-z]:\\' -and
      [IO.DriveInfo]::new($env:USERPROFILE.Substring(0,3)).DriveType -eq 'Fixed') {
    $brain = [IO.Path]::Combine($env:USERPROFILE, '.gemini\antigravity\brain')
    if ([IO.Directory]::Exists($brain)) { $picker.InitialDirectory = $brain }
  }
  $picker.CheckFileExists = $true
  $picker.Multiselect = $false
  $picker.RestoreDirectory = $true
  $picker.DereferenceLinks = $false
  if ($picker.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($picker.FileName)
  }
} finally { $picker.Dispose() }
`;
function chooseLog() {
  if(process.platform!=='win32')throw new ReaderError('请提供一份本地 JSONL 文件路径。');
  try {
    const exe=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    return execFileSync(exe,['-NoLogo','-NoProfile','-STA','-Command',dialog],
      {encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true,maxBuffer:256*1024});
  } catch {
    throw new ReaderError('无法打开文件选择器。请在解压目录运行 .\\Read.cmd --prompt，看到提示后粘贴本机日志完整路径。');
  }
}

// CLI mode explicitly supplies the file. With no options, double-clicking
// Read still opens the native picker and Preview still opens the sample.
export async function runEntry(action,args) {
  const preview=action==='preview';
  if (!args.length) return runReader({preview});
  const prompt=action==='read' && args.length===1 && args[0]==='--prompt';
  if (!prompt && (args[0]!=='--no-open' || (preview ? args.length!==1 : args.length!==2 || !args[1])))
    throw new ReaderError('用法：Preview.cmd --no-open、Read.cmd --prompt 或 Read.cmd --no-open "本地日志路径"。');
  // Keep a single line reader across startup and shutdown. In particular a
  // split CRLF after the path is one Enter, not a request to close the view.
  const input=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
  const lines=input[Symbol.asyncIterator]();
  let file=args[1];
  try {
    if(prompt) {
      console.log('粘贴本机 .jsonl 完整路径后按回车，可保留双引号。空行取消。路径可能留在终端窗口。');
      const text=(await lines.next()).value?.trim();
      if(!text) { input.close();console.log('已取消选择。');return; }
      file=text.replace(/^"([^"]+)"$/,'$1');
      if(!isAbsolute(file) || file.length>32767 || /["\0]/.test(file) ||
         (process.platform==='win32' && !/^[a-z]:[\\/]/i.test(file)))
        throw new ReaderError('请输入一份本机日志的完整路径。');
    }
    await runReader({preview,file,open:false,lines});
  } catch(error) {input.close();throw error;}
}

export async function runReader({preview=false,file='',open=true,lines=null}={}) {
  process.env.RECAP_DISABLE_OS_CLIPBOARD='1';
  const path=preview?'':file||chooseLog();
  if(!preview && !path) {console.log('已取消选择。');return;}
  const view=preview?await startPreview({windowsKit:true,timed:true}):await startReader(path,{timed:true});
  const stop=()=>{
    if (lines) process.stdin.pause();
    void view.close().catch(()=>{process.exitCode=1;});
  };
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  console.log(preview?'ThreadWarp · 七轮公开样例':'ThreadWarp · 只读快照。点击「刷新文件」查看更新。');
  console.log('请保持窗口开启，按 Ctrl+C 关闭服务。最长运行 30 分钟，请提前下载需要保留的结果。');
  // Explorer can start successfully while the browser is still waiting for
  // first-run setup. Keep the manual route visible even in that case.
  console.log(open && process.platform==='win32'
    ?'浏览器没自动打开？请复制下方完整地址到本机浏览器。勿分享此地址。'
    :'请在本机浏览器打开下方完整地址。勿分享此地址。');
  if (lines) {
    console.log('也可按回车或关闭标准输入结束。');
    void lines.next().then(stop,stop);
    // The HTTP server owns the lifetime. An open console or pipe must not
    // keep the process alive once the shared 30-minute deadline is reached.
    process.stdin.unref?.();
  }
  console.log(view.url);
  if(open && process.platform==='win32') {
    const message=()=>console.log('未能启动系统浏览器，请手动打开上面的本机地址。');
    try {
      const child=spawn(join(process.env.SystemRoot,'explorer.exe'),[view.url],
        {windowsHide:true,stdio:'ignore',detached:true});
      child.once('error',message);
      child.unref();
    } catch {message();}
  }
}

export function readerMessage(error) {
  return error instanceof ReaderError?error.message:'阅读器启动失败。请核对 Node.js 版本、文件权限和解压目录。';
}
if(process.argv[1] && relative(fileURLToPath(import.meta.url),process.argv[1])==='') {
  try {
    const args=process.argv.slice(2);
    const open=args.at(-1)!=='--no-open';
    if(!open)args.pop();
    if(args.length>1)throw new ReaderError('用法：node scripts/windows/reader.mjs [日志路径] [--no-open]');
    await runReader({file:args[0],open});
  } catch(error) {console.error(readerMessage(error));process.exitCode=1;}
}
