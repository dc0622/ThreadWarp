// A standalone document made only from the visible fields in export.js.
// No live page, raw log, conversation object, storage or external resources.
function readingReport(rows) {
  const {caption,meta}=rows[0];
  const turns=rows.filter(row=>row.kind==='turn');
  const included=new Set(turns.map(row=>row.turn));
  const ref=n=>included.has(n) && Number.isSafeInteger(n) ?
    '<a href="#turn-'+n+'">T'+n+'</a>' : 'T'+esc(n);
  const contents=[], body=[];
  for (let i=0;i<rows.length;i++) {
    const row=rows[i],{kind,text,turn,label}=row;
    if (kind==='section') {
      const id='section-'+(contents.length+1);
      contents.push('<a href="#'+id+'">'+esc(text)+'</a>');
      body.push('<h2 id="'+id+'" tabindex="-1">'+esc(text)+'</h2>');
    } else if (kind==='note') body.push('<p class="note">'+esc(text)+'</p>');
    else if (kind==='decision' || kind==='follow') {
      const summary=kind==='decision' ?
        '<b>'+esc(label)+'</b> <span>'+ref(turn)+esc(row.suffix)+'</span>' :
        ref(turn)+' <b>'+esc(label)+'</b>';
      body.push('<article class="'+kind+'"><p class="meta">'+summary+'</p><p>'+esc(text)+'</p></article>');
    } else if (kind==='turn') {
      // A link to a sticky heading can leave the first question off screen.
      const title=esc(text);
      body.push('<div id="turn-'+esc(turn)+'" tabindex="-1" role="group" aria-label="'+title+'"><h3>'+title+'</h3>');
      while (rows[i+1]?.kind==='pair') {
        const {ask,answer}=rows[++i];
        body.push('<div class="pair"><p><b>问</b>'+esc(ask)+'</p><p><b>答</b>'+esc(answer)+'</p></div>');
      }
      body.push('</div>');
    }
  }
  const index=[];
  // Group a long, possibly sparse selection without inventing intermediate turns.
  const size=24;
  for (let i=0;i<turns.length;i+=size) {
    const group=turns.slice(i,i+size);
    const links='<div class="numbers">'+group.map(t=>ref(t.turn)).join('')+'</div>';
    const first=group[0].turn, last=group.at(-1).turn;
    const range='T'+esc(first)+(group.length>1?' – T'+esc(last):'');
    const count=last-first+1===group.length?'':'（选中 '+group.length+' 轮）';
    index.push(turns.length<=size?links:'<details><summary>'+range+count+'</summary>'+links+'</details>');
  }
  const jump=index.length?'<strong>跳到问答</strong><div class="jump">'+index.join('\n')+'</div>':'';
  const nav=contents.length?'<nav aria-label="简报目录"><a class="skip" href="#content">跳到正文</a>'+
    '<strong>目录</strong><div>'+contents.join('\n')+'</div>'+jump+'</nav>':'';
  return new Blob([`<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no,address=no,email=no">
<title>${esc(caption)} · ThreadWarp</title>
<style>
:root{color-scheme:light dark;--paper:#fff;--ink:#172336;--muted:#536478;--line:#dae3ed;--accent:#075aba;--tint:#edf5ff;--warm:#914509;--gold:#fff6e6}
@media screen and (prefers-color-scheme:dark){
  :root{--paper:#131720;--ink:#e9eef6;--muted:#a5b4c7;--line:#323c4a;--accent:#87c1ff;--tint:#172e48;--warm:#ffc577;--gold:#332717}
}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1050px;padding:clamp(16px,5vw,56px);background:var(--paper);color:var(--ink);
  font:16px/1.76 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
h1,h2,h3,p{margin:0}
h1,h2,h3{line-height:1.4;text-wrap:pretty;scroll-margin:24px}
h1{font-size:clamp(24px,4vw,34px);margin:15px 0 10px;letter-spacing:-.02em}
h2{font-size:20px;margin:34px 0 6px}
h3{font-size:14px;margin:16px 0 0;color:var(--accent);border-top:1px solid var(--line);padding:9px 0;font-variant-numeric:tabular-nums}
header{border-bottom:1px solid var(--line);padding-bottom:24px}
.brand{font-size:17px;font-weight:750;letter-spacing:-.03em;color:var(--accent)}
.brand small{margin-left:12px;letter-spacing:0;font-size:13px;font-weight:500;color:var(--muted)}
header p,.meta,nav,footer{font-size:14px;color:var(--muted)}
header p span{display:inline-block;margin-right:16px}
header p .warning{color:var(--warm)}
a{color:var(--accent);text-underline-offset:3px}
main>:first-child{margin-top:0}
.meta a,.numbers a{font-variant-numeric:tabular-nums;font-weight:600}
.meta b{color:var(--ink);margin-right:7px}
article{padding:14px 0}
.decision+.decision{border-top:1px solid var(--line)}
.follow{padding:11px 15px;background:var(--gold);margin-top:9px;border-radius:10px}
.follow b{color:var(--warm);margin-left:6px}
.meta + p{margin-top:4px}
article p,.pair p{white-space:pre-wrap}
.pair{margin-top:9px}
h3+.pair{margin-top:2px}
.pair p{display:grid;grid-template-columns:23px minmax(0,1fr);gap:8px}
.pair b{font-size:13px;line-height:23px;color:var(--accent);background:var(--tint);border-radius:6px;align-self:start;text-align:center;margin-top:3px}
.pair p+p{margin-top:4px}
.pair p+p b{color:var(--muted);background:transparent}
.pair p:first-child{font-weight:600}
.note{margin-top:10px;color:var(--muted)}
.layout{display:grid;grid-template-columns:215px minmax(0,1fr);gap:44px;margin-top:28px;align-items:start}
main:only-child{grid-column:1/-1}
nav{position:sticky;top:20px;overflow:auto;max-height:calc(100vh - 40px);padding:5px 5px 16px;scrollbar-width:thin}
nav strong{font-weight:600;display:block}
nav a{display:block;padding:5px 0;text-decoration:none}
nav a:hover,summary:hover{text-decoration:underline}
.skip:not(:focus){position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
nav strong+div{margin:6px 0 18px}
summary{cursor:pointer;min-height:32px;scroll-margin-bottom:130px;font-variant-numeric:tabular-nums;color:var(--accent)}
.numbers{display:flex;flex-wrap:wrap;gap:5px}
.numbers a{padding:4px 9px;text-align:center;min-width:40px;border-radius:7px;background:var(--tint)}
details[open]{margin-bottom:12px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
h2:target,[role=group]:target h3{color:var(--accent);background:var(--tint);box-shadow:-6px 0 var(--tint),-9px 0 var(--accent)}
[role=group]:focus-visible h3{box-shadow:none}
footer{border-top:1px solid var(--line);padding-top:16px;margin-top:38px}
@media screen and (min-height:300px){
  [role=group]{scroll-margin-top:5px}
  h3{position:sticky;top:0;background:var(--paper)}
  .pair,.pair p{scroll-margin-top:44px}
}
/* Leave space to reveal the last group's links when the index is scrolled to its end. */
@media screen and (min-width:811px){
  nav:has(details):not(:has(details[open])){max-height:max(120px,calc(100vh - 152px))}
}
@media screen and (max-width:810px){
  .layout{display:block;margin-top:18px}
  nav{position:static;max-height:none;display:block;overflow:visible;padding:0 0 12px}
  nav strong+div{display:flex;flex-wrap:wrap;gap:4px 9px;margin:4px 0 12px}
  nav strong{display:none}
  .jump{display:flex;flex-wrap:wrap;gap:4px 12px}
  .jump:has(details){display:block;max-height:170px;overflow:auto;padding:5px}
  .jump:has(details[open]){max-height:282px}
  header{padding-bottom:15px}
  main{margin-top:12px}
  h2{font-size:18px}
}
@page{
  margin:15mm;
  @bottom-right{content:counter(page) " / " counter(pages);font:9pt system-ui;color:#536479}
}
@media print{
  :root{color-scheme:light}
  body{padding:0;max-width:none;font-size:10pt;line-height:1.5;color:#111}
  nav,footer,.brand small{display:none}
  .layout{display:block;margin-top:10pt}
  .brand{float:right;font-size:12pt;line-height:24pt;margin-left:10pt}
  h1{font-size:18pt;margin:0 0 4pt}
  h2{font-size:13pt;margin:9pt 0 4pt}
  /* Keep up to three pairs together. Repeat the same heading on long turns. */
  [role=group]{display:table;table-layout:fixed;width:100%;margin:8pt 0 0;border-top:1px solid var(--line);padding-top:5pt}
  [role=group]:not(:has(.pair:nth-of-type(4))){break-inside:avoid}
  h3{display:table-header-group;break-inside:avoid;font-size:10pt;border:none;padding:0;margin:0}
  .pair{display:table-row-group}
  .pair p:first-child{padding-top:2pt}
  :focus-visible,h2:target,[role=group]:target h3{outline:none;background:none;box-shadow:none}
  header{padding-bottom:7pt;break-inside:avoid}
  header p{clear:both}
  header p,.meta,.pair b{font-size:9pt}
  article,.follow{background:none;padding:2pt 0;margin:0}
  .meta + p,.pair p+p{margin-top:2pt}
  .pair p{display:block}
  .pair b{margin-right:8pt;line-height:inherit}
  h1,h2,h3,.meta,.pair p:first-child{break-after:avoid}
  article,.pair{break-inside:avoid}
  a{text-decoration:none}
}
</style>
</head>
<body>
<header id="top" tabindex="-1">
  <div class="brand">ThreadWarp<small>离线网页 · 可打印</small></div>
  <h1>${esc(caption)}</h1>
  <p>${meta.map((line,i)=>(i && i<meta.length-1?'<span class="warning">':'<span>')+esc(line)+'</span>').join(' ')}</p>
</header>
<div class="layout">
${nav}
<main id="content" tabindex="-1">${body.join('\n')}</main>
</div>
<footer><a href="#top">返回顶部</a></footer>
</body></html>
`],{type:'text/html;charset=utf-8'});
}
