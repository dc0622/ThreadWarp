// Purpose-written, non-private regression conversations. Source tests only. Never in the installed plugin.
export const requests = [
  ['4.6.1 是不是只代表本机版本？12 月 25 日以前是不是一直沿用旧方法？以前否决过的方案复查了吗？',
   '4.6.1 只说明这台电脑安装的版本，无法据此判断原作者使用了什么版本。核对过提交记录，12 月 25 日之前一直采用旧算法，没有换过。'],
  ['换完索引到底快了多少？上线验证过没有？',
   '加了联合索引后，查询的中位耗时从 240 毫秒降到 60 毫秒。生产环境尚未验证。'],
  ['侧边栏怎么改的？',
   '把搜索和轮次导航固定到右侧，滚到最后也能切换。浅色和深色都已实测。'],
  ['导出功能确定要做吗？',
   '目前只是建议支持导出 PDF，还没有实施。'],
  ['先核查旧版数据的来源。','正在等待结果返回。']
];
export const testRows = requests.flatMap(([question,answer],idx)=>[
  {step_index:2*idx,status:'DONE',source:'USER_EXPLICIT',type:'USER_INPUT',content:'<USER_REQUEST>\n'+question+'\n</USER_REQUEST>'},
  {step_index:2*idx+1,status:'DONE',source:'MODEL',type:'PLANNER_RESPONSE',model:'gemini-4-neon-xhigh',content:answer}
]);
export const testQuery='上回优话完，等候的时间少了多少？';
