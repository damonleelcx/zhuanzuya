// Live check against the configured model (Hunyuan if its key is found, else Forge): one structured call, one tool call, then a full chat turn through the agent.
// Costs a few thousand tokens. Prints replies and token counts, never the key.
//   node forge-smoke.js
const path = require('path');
const { loadForgeEnv, loadHunyuanEnv } = require('./forge-env');
if (process.env.SMOKE_PROVIDER !== 'forge') loadHunyuanEnv();
if (!process.env.HUNYUAN_API_KEY && !loadForgeEnv()) { console.error('no HUNYUAN_API_KEY or FORGE_LLM_API_KEY found'); process.exit(1); }
const h = require('./helpers');
const llm = require(path.join(__dirname, '..', 'miniprogram', 'cloudfunctions', 'agent', 'lib', 'llm'));

(async () => {
  console.log('provider:', llm.provider(), 'model:', llm.MODEL());
  const usage = [];
  const rec = async (u) => usage.push(u);
  const s = await llm.structured({ system: '把用户的话归类。', user: '我想在上海找个两室', schema: { type: 'object', properties: { intent: { type: 'string', enum: ['find_home', 'sublet_start', 'unknown'] }, confidence: { type: 'number' } }, required: ['intent', 'confidence'] } }, rec);
  console.log('structured:', JSON.stringify(s));
  const t = await llm.toolTurn({ system: '用工具回答。', messages: [{ role: 'user', content: '查一下上海的房源' }], tools: [{ name: 'search_houses', description: '搜索房源', input_schema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }] }, rec);
  console.log('tool turn:', t.stop_reason, JSON.stringify(t.content.filter((b) => b.type === 'tool_use').map((b) => ({ name: b.name, input: b.input }))));

  await h.user('lister'); await h.user('seeker');
  await h.listing('lister', { title: '张江两室 近地铁', monthlyRent: 6200 });
  const c = await h.chat('seeker');
  for (const text of ['上海浦东7000以内的房', '我下个月搬去杭州，这边的房子怎么处理比较好']) {
    const r = await c.say(text);
    const m = h.store.table('agent_missions').get(r.missionId);
    const ev = h.store.rows('agent_events').filter((e) => e.missionId === r.missionId);
    console.log(`\n> ${text}\n  intent=${m.intent} status=${r.status} rewritten=${h.store.rows('agent_tasks').find((x) => x.missionId === r.missionId && x.key === 'compose')?.output?.rewritten} critic=${ev.some((e) => e.type === 'draft_rejected') ? 'rejected→template' : 'pass'}\n  ${r.text}`);
  }
  const calls = h.store.rows('agent_llm_calls');
  const all = [...usage, ...calls];
  console.log(`\nmodel calls: ${all.length}, tokens in/out: ${all.reduce((a, u) => a + u.inputTokens, 0)}/${all.reduce((a, u) => a + u.outputTokens, 0)}, slowest: ${Math.max(...all.map((u) => u.latencyMs))}ms`);
})().catch((e) => { console.error('SMOKE FAILED:', e.message); process.exit(2); });
