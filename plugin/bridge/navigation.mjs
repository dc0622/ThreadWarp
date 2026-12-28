/**
 * One request, one user-only Unix socket. No text files, ports or background
 * service. The renderer receives the step and short excerpts for local matching.
 */
import {createHash, randomUUID} from 'node:crypto';
import {lstatSync, mkdirSync, realpathSync} from 'node:fs';
import {createServer} from 'node:net';
import {join, resolve} from 'node:path';

export function navigationAddress(appData, conversationId, nonce) {
  const base = realpathSync(appData);
  const parent = resolve(base, 'plugin_data');
  const own = join(parent, 'conversation-recap-sidecar');
  // macOS limits sun_path to 104 bytes, including the terminating NUL.
  const preferred = join(own, 'ui');
  const dir = Buffer.byteLength(preferred) <= 78 ? preferred : join(realpathSync('/tmp'),
    'agy-recap-' + process.getuid() + '-' + createHash('sha256').update(base).digest('hex').slice(0,16));
  for (const d of dir === preferred ? [parent, own, dir] : [dir]) {
    try { mkdirSync(d, {mode: 0o700}); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const st = lstatSync(d);
    if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & (d === dir ? 0o077 : 0o022))) {
      throw new Error('Unsafe IPC directory');
    }
  }
  const id = createHash('sha256').update(conversationId).digest('hex').slice(0, 14);
  const socket = join(dir, id + '-' + nonce.slice(0, 8));
  if (Buffer.byteLength(socket) > 102) throw new Error('IPC path too long');
  return {socket, dir};
}

export async function jumpAtSource(appData, conv, target, signal) {
  const unavailable = {ok:false, message:'主窗口定位未连接。仍可在此查看和复制原文。'};
  if (process.platform !== 'darwin' || signal?.aborted) return unavailable;
  const nonce = randomUUID();
  let path;
  try { path = navigationAddress(appData, conv, nonce).socket; } catch { return unavailable; }
  return new Promise(resolve => {
    const peers = new Set();
    let done = false;
    const server = createServer(peer => {
      if (done || peers.size >= 3) { peer.destroy(); return; }
      peers.add(peer);
      peer.on('error', () => peer.destroy());
      peer.on('close', () => peers.delete(peer));
      peer.setEncoding('utf8');
      let buffer = '';
      peer.on('data', piece => {
        buffer += piece;
        if (buffer.length > 384) return peer.destroy();
        if (!buffer.includes('\n')) return;
        let reply;
        try { reply = JSON.parse(buffer.trim()); } catch { return peer.destroy(); }
        if (reply?.nonce !== nonce) return peer.destroy();
        if (reply.level === 'ambiguous') return finish({ok:false,code:'ambiguous',message:'无法唯一确认主窗口。请只在一个窗口打开这段对话的复盘，再重试。'});
        if (target.op === 'model') return finish({ok:reply.level === 'model', model: String(reply.model || '').slice(0,120)});
        if (['quote','fragment','message','turn'].includes(reply.level)) finish({ok:true, level:reply.level, turnIndex:target.turnIndex});
        else finish({ok:false, message:reply.level === 'changed'
          ? '主窗口已切换会话，已取消定位。'
          : '主窗口未显示目标消息。可在此查看原文，或加载较早消息后重试。'});
      });
      peer.write(JSON.stringify({...target, conversationId:conv, nonce}) + '\n');
    });
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      for (const peer of peers) peer.destroy();
      if (server.listening) server.close();
      resolve(result);
    }
    const abort = () => finish(unavailable);
    const timer = setTimeout(abort, target.op === 'model' ? 1700 : 9300);
    signal?.addEventListener('abort', abort, {once:true});
    server.once('error', err => finish(err.code === 'EADDRINUSE' ?
      {ok:false, message:'另一次定位正在进行，请稍后再试。'} : unavailable));
    server.listen(path, () => { if (done) server.close(); });
  });
}
