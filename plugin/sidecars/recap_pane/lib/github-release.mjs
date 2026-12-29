// Public, anonymous GitHub Releases only. No URLs or headers from a web view,
// conversation, account or cache are ever accepted as download destinations.
import {createHash} from 'node:crypto';

const releases='https://github.com/dc0622/ThreadWarp/releases/';
const api='https://api.github.com/repos/dc0622/ThreadWarp';
const endpoint=api+'/releases/latest';
const feeds=new Map([['releases',api+'/releases?per_page=5'],['commits',api+'/commits?sha=main&per_page=5']]);
const assetHosts=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
const maxBytes=8*1024*1024;
const metadataLimit=512*1024;
const fileName=version=>'conversation-recap-mac-v'+version+'.zip';
const downloadURL=version=>releases+'download/v'+version+'/'+fileName(version);
const versionPattern=/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
export const validVersion=value=>typeof value==='string' && versionPattern.test(value);
export const validRelease=item=>validVersion(item?.version) && Number.isSafeInteger(item.size) &&
  item.size>0 && item.size<=maxBytes && typeof item.sha256==='string' && /^[0-9a-f]{64}$/.test(item.sha256);
export function isNewer(version,current){
  if(!validVersion(version) || !validVersion(current))return false;
  const before=current.split('.').map(Number);
  for(const [i,n] of version.split('.').map(Number).entries())if(n!==before[i])return n>before[i];
  return false;
}

export class ReleaseError extends Error {
  constructor(message,retryAfter=0,retryable=false){
    super(message);
    this.retryAfter=retryAfter;
    this.retryable=Boolean(retryable);
  }
}
function requireRelease(ok){
  if(!ok)throw new ReleaseError('没有找到可核验的正式版安装包，请稍后再检查。');
}
export function releaseInfo(payload){
  const version=typeof payload?.tag_name==='string' && payload.tag_name.startsWith('v') ? payload.tag_name.slice(1) : '';
  requireRelease(validVersion(version) && payload.draft===false && payload.prerelease===false &&
    typeof payload.published_at==='string' && Number.isFinite(Date.parse(payload.published_at)) &&
    payload.html_url===releases+'tag/v'+version && Array.isArray(payload.assets));
  const matches=payload.assets.filter(a=>a?.name===fileName(version));
  const asset=matches[0];
  requireRelease(matches.length===1 && asset.state==='uploaded' && asset.browser_download_url===downloadURL(version) &&
    typeof asset.digest==='string' && /^sha256:[0-9a-f]{64}$/.test(asset.digest));
  const info={version,sha256:asset.digest.slice(7),size:asset.size};
  requireRelease(validRelease(info));
  return info;
}

function requestOptions(signal,metadata){
  return {method:'GET',redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal,
    headers:{'User-Agent':'ThreadWarp-Update','Accept':metadata?'application/vnd.github+json':'application/octet-stream'}};
}
async function cancelBody(res) {
  try { await res?.body?.cancel?.(); } catch {}
}
async function readBytes(res,limit,retryable=false) {
  const size=res.headers.get('content-length');
  const tooBig=()=>new ReleaseError('更新文件大小异常，已停止下载。',0,retryable);
  if(size!==null && (!/^\d+$/.test(size) || Number(size)>limit)){
    await cancelBody(res);
    throw tooBig();
  }
  if(!res.body)throw new ReleaseError('更新服务返回了空内容，请稍后重试。',0,retryable);
  const chunks=[];
  let total=0;
  for await (const part of res.body) {
    total+=part.byteLength;
    if(total>limit){await cancelBody(res);throw tooBig();}
    chunks.push(part);
  }
  return Buffer.concat(chunks,total);
}
function parseRetryAfter(header) {
  if(!header)return 0;
  const trimmed=String(header).trim();
  if(/^\d+(?:\.\d+)?$/.test(trimmed))return Number(trimmed)*1000;
  const at=Date.parse(trimmed);
  return Number.isFinite(at)?Math.max(0,at-Date.now()):0;
}
async function responseError(res,isDownload=false){
  await cancelBody(res);
  if(res.status===429 || res.status===403){
    const retry=parseRetryAfter(res.headers.get('retry-after'));
    const reset=Number(res.headers.get('x-ratelimit-reset'))*1000-Date.now();
    const wait=retry>0?retry:reset>0?reset:15*60_000;
    throw new ReleaseError('GitHub 暂时限制了请求次数，请稍后再试。',Math.max(60_000,Math.min(wait,60*60_000)),isDownload);
  }
  if(res.status===404)throw new ReleaseError('暂时没有可下载的正式版，请稍后再检查。',0,false);
  throw new ReleaseError('暂时无法获取 GitHub 上的正式版，请稍后重试。',0,isDownload || res.status>=500);
}
async function readMetadata(url,request){
  const res=await request(url,requestOptions(AbortSignal.timeout(12_000),true));
  if(res.status!==200)await responseError(res);
  const data=await readBytes(res,metadataLimit);
  let value;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));}
  catch{throw new ReleaseError('无法读懂 GitHub 返回的版本信息，请稍后再检查。');}
  return value;
}

// Community text is display-only. Keep links, credentials, raw Markdown and
// arbitrary GitHub user records out of both the update journal and the view.
function plain(value,limit){
  if(typeof value!=='string')return '';
  const line=value.slice(0,1000).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/https?:\/\/\S+/gi,'')
    .replace(/[*`]/g,'').replace(/\s+/g,' ').trim();
  const chars=Array.from(line);
  return chars.length>limit?chars.slice(0,limit-1).join('')+'…':line;
}
function publication(item){
  const lines=typeof item.body==='string'?item.body.slice(0,6000).split(/\r?\n/):[];
  const highlights=lines.filter(line=>/^[-*] /.test(line)).slice(0,3).map(line=>plain(line.slice(2),90)).filter(Boolean);
  return {date:Date.parse(item.published_at),title:plain(item.name,96),highlights};
}
export async function latestRelease(request=fetch){
  const value=await readMetadata(endpoint,request);
  return {...releaseInfo(value),publication:publication(value)};
}

// Preview releases and commits never enter releaseInfo or the install path.
export async function communityActivity(feed,request=fetch){
  if(!feeds.has(feed))throw new ReleaseError('未知的社区动态类型。');
  let data;
  try{
    data=await readMetadata(feeds.get(feed),request);
  }catch(error){
    // The shared metadata reader otherwise describes a missing release or
    // installer even when only the read-only commit list is unavailable.
    if(error instanceof ReleaseError && !error.retryAfter)
      throw new ReleaseError('暂时无法读取 GitHub 社区动态，请稍后重试。');
    throw error;
  }
  if(!Array.isArray(data))throw new ReleaseError('无法读懂 GitHub 返回的社区动态。');
  const entries=[];
  for(const item of data.slice(0,5)){
    if(feed==='commits'){
      const date=Date.parse(item?.commit?.committer?.date);
      if(typeof item?.sha!=='string' || !/^[a-f0-9]{40}$/.test(item.sha) || !Number.isFinite(date))continue;
      const title=plain(item.commit.message?.split?.('\n',1)[0],100);
      if(title)entries.push({id:item.sha,date,title});
    }else{
      const tag=item?.tag_name;
      if(item?.draft!==false || typeof item.prerelease!=='boolean' || typeof tag!=='string' ||
         !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(tag) || item.html_url!==releases+'tag/'+tag)continue;
      const {date,title}=publication(item);
      if(Number.isFinite(date))entries.push({id:tag,date,title:title||tag,preview:item.prerelease});
    }
  }
  return entries;
}
export async function downloadRelease(info,request=fetch){
  requireRelease(validRelease(info));
  let url=downloadURL(info.version);
  const signal=AbortSignal.timeout(60_000);
  for(let hops=0;hops<=3;hops++){
    const res=await request(url,requestOptions(signal,false));
    if([301,302,303,307,308].includes(res.status)){
      await cancelBody(res);
      const location=res.headers.get('location');
      let target;
      try{target=new URL(location);}catch{}
      requireRelease(target && target.protocol==='https:' && assetHosts.has(target.hostname) &&
        !target.port && !target.username && !target.password && !target.hash);
      url=target.href;
      continue;
    }
    if(res.status!==200)await responseError(res,true);
    const bytes=await readBytes(res,info.size,true);
    if(bytes.length!==info.size || createHash('sha256').update(bytes).digest('hex')!==info.sha256)
      throw new ReleaseError('安装包与 GitHub 公布的校验值不符，已停止安装。',0,true);
    return bytes;
  }
  throw new ReleaseError('下载地址跳转次数过多，已停止安装。');
}
