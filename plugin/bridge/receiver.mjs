/** Local, bounded IPC, reached through the desktop renderer lifecycle. */
import {lstatSync, readdirSync, unlinkSync, watch} from 'node:fs';
import {createConnection} from 'node:net';

export function createRecapReceiver(navigationAddress) {
  const pending = new Map();
  const busy = new Set();
  const directories = new Map();
  // macOS can miss a socket created just after fs.watch starts. Share one
  // watcher and one timer per private directory across all open panes, and
  // prune dead sockets left behind by a SIGKILL'd process (>60s old).
  function subscribe(dir,connect){
    let group=directories.get(dir);
    if(!group){
      group={waiting:new Set(),timer:null,watcher:null};
      directories.set(dir,group);
      const notify=name=>{
        if(typeof name==='string')for(const retry of group.waiting)retry(name);
      };
      try{
        group.watcher=watch(dir,{persistent:false},(_,name)=>notify(name));
        group.watcher.on('error',()=>{try{group.watcher?.close();}catch{}group.watcher=null;});
      }catch{}
      let sweep=0;
      const scan=()=>{
        if(!group.waiting.size)return;
        try{
          const now=Date.now();
          const prune=(++sweep%20)===1;
          for(const name of readdirSync(dir)){
            if(prune && /^[a-f0-9]{14}-[a-f0-9]{8}$/.test(name)){
              const full=dir+'/'+name;
              if(!busy.has(full)){
                try{
                  const st=lstatSync(full);
                  if(st.isSocket() && st.uid===process.getuid() && now-st.ctimeMs>60000)unlinkSync(full);
                }catch{}
              }
            }
            notify(name);
          }
        }catch{}
        group.timer=setTimeout(scan,500);
        group.timer.unref?.();
      };
      group.timer=setTimeout(scan,80);
      group.timer.unref?.();
    }
    group.waiting.add(connect);
    return ()=>{
      group.waiting.delete(connect);
      if(!group.waiting.size){
        clearTimeout(group.timer);
        try{group.watcher?.close();}catch{}
        directories.delete(dir);
      }
    };
  }
  return async function receive(dataRoot, sender, request, signal) {
    if (request.method === 'recap.ack' || request.method === 'recap.release') {
      const item = pending.get(request.nonce);
      if (!item || item.sender !== sender) return {ok:false};
      pending.delete(request.nonce);
      // A previous long poll can still be in flight when a pane closes. The
      // socket survives the handoff, so fs.watch won't announce it again.
      if (request.method === 'recap.release') {
        item.release();
        return {ok:true};
      }
      const level = ['turn','message','quote','fragment','changed','missing','model','ambiguous'].includes(request.level) ? request.level : 'missing';
      const model = level === 'model' && typeof request.model === 'string' ? request.model.slice(0,120) : '';
      item.peer.end(JSON.stringify({nonce:request.nonce, level, model}) + '\n');
      return {ok:true};
    }
    if (signal?.aborted) return {ok:false};
    const cid = request.conversationId;
    if (typeof cid !== 'string' || cid.includes('..') || !/^[A-Za-z0-9_@./-]{8,500}$/.test(cid)) return {ok:false};
    const {dir, socket} = navigationAddress(dataRoot, cid, '00000000');
    const prefix = socket.slice(dir.length + 1, -8);
    return new Promise(resolve => {
      let timer, unsubscribe, settled = false;
      const inFlight = new Set();
      const onAbort = () => finish({ok:false});
      const finish = (data, winnerPeer = null) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        unsubscribe?.();
        clearTimeout(timer);
        for (const p of inFlight) if (p !== winnerPeer) p.release();
        inFlight.clear();
        resolve(data);
      };
      signal?.addEventListener('abort', onAbort, {once:true});
      const match = name => name?.startsWith(prefix) && /^[a-f0-9]{8}$/.test(name.slice(prefix.length));
      function connect(name) {
        if (settled || !match(name)) return;
        const path = dir + '/' + name;
        if (busy.has(path)) return;
        try {
          const st = lstatSync(path);
          if (!st.isSocket() || st.uid !== process.getuid() || Math.abs(Date.now() - st.ctimeMs) > 11000) return;
        } catch { return; }
        busy.add(path);
        const peer = createConnection({path});
        let buf = '', key, handoff = false;
        const release = () => { handoff = true; peer.destroy(); };
        const handle = {peer, release};
        inFlight.add(handle);
        peer.on('error', () => peer.destroy());
        peer.setTimeout(9700, () => peer.destroy());
        peer.on('close', () => {
          inFlight.delete(handle);
          busy.delete(path);
          if (pending.get(key)?.peer === peer) pending.delete(key);
          if (handoff) for (const retry of directories.get(dir)?.waiting || []) retry(name);
        });
        peer.setEncoding('utf8');
        peer.on('data', str => {
          buf += str;
          if (settled && !key) return release();
          if (settled || buf.length > 16384) return peer.destroy();
          if (!buf.includes('\n')) return;
          let j;
          try { j = JSON.parse(buf.trim()); } catch { return peer.destroy(); }
          if (j?.conversationId !== cid || typeof j.nonce !== 'string' || j.nonce.length !== 36 ||
              !j.nonce.startsWith(name.slice(-8)) || pending.has(j.nonce)) return peer.destroy();
          if (j.op !== 'model' && (j.op !== 'jump' || !Number.isSafeInteger(j.step) || j.step < 0 ||
              !['user','assistant'].includes(j.speaker) || typeof j.quote !== 'string' || j.quote.length > 1200)) return peer.destroy();
          if (Object.hasOwn(j,'keyword') && (j.op!=='jump' || typeof j.keyword!=='string' ||
              j.keyword.length>80 || !j.keyword.trim() || !j.quote.includes(j.keyword))) return peer.destroy();
          key = j.nonce;
          pending.set(key, {sender, peer, release});
          inFlight.delete(handle);
          finish({ok:true, job:{nonce:key, op:j.op, step:j.step, speaker:j.speaker, quote:j.quote,
            ...(j.keyword?{keyword:j.keyword}:{}),
            ...(j.promptUnique===true && typeof j.prompt==='string' && j.prompt.length<=128 ? {prompt:j.prompt,promptUnique:true} : {}),
            occurrence:j.occurrence, before:typeof j.before==='string'?j.before.slice(-64):undefined,
            after:typeof j.after==='string'?j.after.slice(0,64):undefined, turnIndex:j.turnIndex}}, handle);
        });
      }
      timer = setTimeout(() => finish({ok:true}), 7200);
      try {
        unsubscribe=subscribe(dir,connect);
        for (const name of readdirSync(dir)) connect(name);
      } catch { finish({ok:false}); }
    });
  };
}
