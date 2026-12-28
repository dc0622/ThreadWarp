/** Local, bounded IPC, reached through the desktop renderer lifecycle. */
export function createRecapReceiver(navigationAddress) {
  const pending = new Map();
  const busy = new Set();
  const directories = new Map();
  // macOS can miss a socket created just after fs.watch starts. Recheck the
  // private directory once after arming and twice per second while waiting.
  // All panes in one directory share this timer. The last poll cancels it.
  function subscribe(dir,connect,read){
    let group=directories.get(dir);
    if(!group){
      group={waiting:new Set(),timer:null};
      directories.set(dir,group);
      const scan=()=>{
        if(!group.waiting.size)return;
        try{
          for(const name of read(dir))for(const retry of group.waiting)retry(name);
        }catch{} // The normal watcher and bounded poll still own error handling.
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
        directories.delete(dir);
      }
    };
  }
  return async function receive(dataRoot, sender, request) {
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
    const cid = request.conversationId;
    if (typeof cid !== 'string' || !/^[A-Za-z0-9_@./-]{8,500}$/.test(cid)) return {ok:false};
    const {watch, lstatSync, readdirSync} = await import('node:fs');
    const {createConnection} = await import('node:net');
    const {dir, socket} = navigationAddress(dataRoot, cid, '00000000');
    const prefix = socket.slice(dir.length + 1, -8);
    return new Promise(resolve => {
      let watcher, timer, unsubscribe, settled = false;
      const finish = data => {
        if (settled) return;
        settled = true;
        unsubscribe?.();
        watcher?.close();
        clearTimeout(timer);
        resolve(data);
      };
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
        peer.on('error', () => peer.destroy());
        peer.setTimeout(9700, () => peer.destroy());
        peer.on('close', () => {
          busy.delete(path);
          if (pending.get(key)?.peer === peer) pending.delete(key);
          if (handoff) for (const retry of directories.get(dir)?.waiting || []) retry(name);
        });
        peer.setEncoding('utf8');
        peer.on('data', str => {
          buf += str;
          if (settled && !key) return release();
          if (settled || buf.length > 8192) return peer.destroy();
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
          finish({ok:true, job:{nonce:key, op:j.op, step:j.step, speaker:j.speaker, quote:j.quote,
            ...(j.keyword?{keyword:j.keyword}:{}),
            ...(j.promptUnique===true && typeof j.prompt==='string' && j.prompt.length<=128 ? {prompt:j.prompt,promptUnique:true} : {}),
            occurrence:j.occurrence, before:j.before, after:j.after, turnIndex:j.turnIndex}});
        });
      }
      timer = setTimeout(() => finish({ok:true}), 7200);
      try {
        unsubscribe=subscribe(dir,connect,readdirSync);
        watcher = watch(dir, {persistent:false}, (_, name) => { if (typeof name === 'string') connect(name); });
        watcher.on('error', () => finish({ok:false}));
        for (const name of readdirSync(dir)) connect(name);
      } catch { finish({ok:false}); }
    });
  };
}
