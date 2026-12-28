#!/usr/bin/env node
// Offline only. Exercise the actual transcript parser, both input builders and
// the search-query redactor without resolving a CLI binary or opening a log.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {testRows} from './recap-cases.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {summaryBatches,summaryInput,semanticBatches} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {redact} from '../plugin/sidecars/recap_pane/lib/evidence.mjs';
import {agyStats} from '../plugin/sidecars/recap_pane/lib/agy.mjs';

const marker='RECAP_PRIVATE_SENTINEL';
const question='索引调整后快了多少？';
const answer='查询耗时从 240 毫秒降到 60 毫秒。';
const progress='正在核对索引。';
const failures=[];
let checks=0,cases=0;
function check(label,ok){
  checks++;
  // Never echo a rejected payload, even when the only inputs are synthetic.
  if(!ok)failures.push(label);
}
function inputs(rows){
  const raw=rows.map(row=>JSON.stringify(row)).join('\n');
  const {turns}=parseTranscriptText(raw,{conversationId:randomUUID()});
  assert.equal(turns.length,1);
  const summary=summaryBatches(turns).flatMap(summaryInput);
  const search=semanticBatches(turns).flat();
  return {summary,search,turn:turns[0]};
}
function verify(label,fragment,tail=''){
  cases++;
  const suffix=fragment?'\n'+fragment+tail:'';
  const rows=[
    {...testRows[0],content:question+suffix},
    {...testRows[1],content:progress+suffix},
    {...testRows[1],step_index:2,content:answer+suffix}
  ];
  const {summary,search}=inputs(rows);
  check(label+'/summary-private',!JSON.stringify(summary).includes(marker));
  check(label+'/search-private',!JSON.stringify(search).includes(marker));
  check(label+'/query-private',!redact(question+suffix).includes(marker));
  check(label+'/summary-question',summary.length===1 && Object.values(summary[0].u).includes(question));
  check(label+'/summary-answer',summary.length===1 && Object.values(summary[0].a).includes(answer));
  check(label+'/summary-excludes-progress',!JSON.stringify(summary).includes(progress));
  for(const [kind,text] of [['question',question],['answer',answer],['progress',progress]]){
    check(label+'/search-'+kind,search.some(row=>row.kind===kind && row.text.startsWith(text)));
  }
  check(label+'/query-visible',redact(question+suffix).startsWith(question));
  if(tail){
    const keep=(text,prefix)=>text.startsWith(prefix) && text.endsWith(tail);
    check(label+'/summary-surroundings',summary.length===1 &&
      keep(Object.values(summary[0].u).join(''),question) && keep(Object.values(summary[0].a).join(''),answer));
    check(label+'/search-surroundings',search.length===3 && search.every(row=>row.text.endsWith(tail)));
    check(label+'/query-surroundings',keep(redact(question+suffix),question));
  }
}
verify('normal','');
for(const tag of ['thinking','system','developer','tool_result','CONTEXT_SUMMARY','ADDITIONAL_METADATA']){
  verify(tag+'-closed','<'+tag+'>'+marker+'</'+tag+'>');
  verify(tag+'-truncated','<'+tag+'>'+marker);
}
verify('nested','<system><thinking>片段</thinking>'+marker+'</system>');
verify('nested-truncated','<system><thinking>片段</thinking>'+marker);
verify('nested-attributes','<system label="a > b"><thinking phase="draft">片段</thinking>'+marker+'</system>','生产环境尚未验证。');
verify('same-tag-nesting','<thinking><thinking>内部</thinking>'+marker+'</thinking>','仍需复核。');
verify('different-close','<thinking>片段</tool_result>'+marker);
verify('unfinished-attribute','<tool_result label="'+marker);
for(const field of ['clientSecret','authToken','SERVICE_API_KEY','SERVICE_SESSION_TOKEN']){
  verify(field,field+'='+marker);
}
for(const field of ['token','api_key','access_token','auth_token','client_secret','session_token','secret_key','app_secret']){
  verify(field,field+'='+marker);
}
verify('quoted-field',JSON.stringify({client_secret:marker}));
verify('credential-on-next-line','token:\n'+marker);

// Metadata, tool outputs and attachment names are never message text. A real
// attachment-only turn is still represented by a flag in the summary input.
const rows=[
  {...testRows[0],content:'<USER_REQUEST></USER_REQUEST><ADDITIONAL_METADATA>'+marker+'</ADDITIONAL_METADATA>',
    media:[{mime_type:'image/png',uri:marker+'.png'}]},
  {...testRows[1],content:progress,tool_calls:[{name:'read_file',args:{toolSummary:marker}}]},
  {step_index:2,type:'GENERIC',content:'Showing lines 1-1\n'+marker,status:'DONE'},
  {...testRows[1],step_index:3,content:answer}
];
const {summary,search,turn}=inputs(rows);
assert.equal(turn.executionEvidence[0]?.pairingStatus,'paired_positional_verified');
assert.equal(turn.executionEvidence[0]?.summary,marker);
check('attachment-only',summary.length===1 && summary[0].hasAttachment===true && !Object.keys(summary[0].u).length);
check('attachment-answer',Object.values(summary[0]?.a||{}).includes(answer));
check('metadata-and-tools',!JSON.stringify({summary,search}).includes(marker));
check('normal-language',redact('令牌桶每秒允许 30 次请求，检查密码长度。')==='令牌桶每秒允许 30 次请求，检查密码长度。');
check('offline',agyStats.requests===0 && agyStats.successes===0);
console.log(JSON.stringify({cases,checks,failed:failures.length,failures,modelCalls:agyStats.requests}));
if(failures.length)process.exitCode=1;
