// Windows exposes an 8.3 alias for some temporary and user folders. The
// native realpath expands these names, even when no redirect is involved.
import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join,parse,relative,sep} from 'node:path';

export function localPathMatches(path) {
  if(typeof path!=='string' || !isAbsolute(path))return false;
  const win=process.platform==='win32';
  if(win && !/^[a-z]:\\[^:]*$/i.test(path))return false;
  try {
    const real=realpathSync.native(path);
    if(relative(path,real)==='')return true;
    if(!win)return false;
    let prefix=parse(path).root,canonical=parse(real).root;
    if(relative(prefix,canonical)!=='')return false;
    const parts=path.slice(prefix.length).split(sep),names=real.slice(canonical.length).split(sep);
    if(parts.length!==names.length)return false;
    // Never accept a matching final inode as proof that the intermediate
    // directories are ordinary. Every expanded component must also agree.
    for(const [i,part] of parts.entries()) {
      if(!part || /[. ]$/.test(part))return false;
      if(part.toLowerCase()!==names[i].toLowerCase() && !/~[1-9]\d*(?:\.[^.]*)?$/.test(part))return false;
      prefix=join(prefix,part);
      canonical=join(canonical,names[i]);
      const a=lstatSync(prefix,{bigint:true}),b=lstatSync(canonical,{bigint:true});
      if(a.isSymbolicLink() || b.isSymbolicLink() || a.dev!==b.dev || a.ino!==b.ino || !a.ino)return false;
      if(i<parts.length-1 && (!a.isDirectory() || !b.isDirectory()))return false;
    }
    return true;
  } catch {return false;}
}
