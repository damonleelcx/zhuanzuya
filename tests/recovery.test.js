// Disaster recovery: kill workers at the worst moments and check the mission still finishes, exactly once.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { store, call, cloud, user, listing, chat } = require('./helpers');
const { createRuntime } = require('../miniprogram/cloudfunctions/agent/lib/runtime');
const { createWorkers } = require('../miniprogram/cloudfunctions/agent/lib/workers');
const { createScheduler } = require('../miniprogram/cloudfunctions/agent/lib/scheduler');
const llm = require('../miniprogram/cloudfunctions/agent/lib/llm');

const db = cloud.database();
const _ = db.command;
class Crash extends Error { constructor() { super('process died'); this.crash = true; } }
const parts = (faults) => { const rt = createRuntime({ db, _ }); rt.faults = faults || null; const workers = createWorkers({ db, _, rt }); return { rt, workers, scheduler: createScheduler({ db, _, rt, workers }) }; };
const expireLeases = () => { for (const t of store.rows('agent_tasks')) if (t.status === 'leased') t.leaseExpiresAt = new Date(Date.now() - 1000); };
const quietMissions = () => { for (const m of store.rows('agent_missions')) m.updatedAt = new Date(Date.now() - 120e3); };

let houseId;
beforeEach(async () => { store.reset(); llm.setClientFactory(null); await user('lister'); await user('seeker'); houseId = await listing('lister'); });

// A mission created directly so it can be driven by workers under test, instead of the request handler.
async function startMission(text, conversationId) {
  const { rt } = parts();
  const m = await rt.createMission({ id: `m_${Math.random().toString(36).slice(2)}`, conversationId, openid: 'seeker', actorRole: 'user', input: { text, context: { houseId } } });
  await rt.addTasks(m, [{ key: 'plan', agent: 'planner', kind: 'plan', spec: {} }]);
  return m._id;
}
const status = (id) => store.table('agent_missions').get(id).status;

for (const point of ['after_tool', 'after_task']) {
  test(`worker dies ${point} on a write: retry finishes it with one favorite and one count`, async () => {
    const { conversationId } = await chat('seeker');
    const id = await startMission('收藏这套', conversationId);
    let killed = false;
    const victim = parts((p, info) => { if (p === point && info.task.key === 's:fav' && !killed) { killed = true; throw new Crash(); } });
    await assert.rejects(() => victim.workers.drain({ missionId: id }), /process died/);
    assert.equal(status(id), 'running');
    expireLeases();
    quietMissions(); // the timer reaches it a minute later
    const rescue = parts();
    await rescue.scheduler.tick();
    assert.equal(status(id), 'completed');
    assert.equal(store.rows('favorites').filter((f) => f.status === 'active').length, 1);
    assert.equal(store.table('houses').get(houseId).favoriteCount, point === 'after_tool' ? 1 : 1);
    if (point === 'after_tool') assert.ok(store.rows('agent_events').some((e) => e.missionId === id && e.type === 'lease_expired_requeued'));
    assert.ok(store.rows('agent_tool_calls').filter((t) => t.tool === 'add_favorite').length === 1);
    assert.equal(store.rows('agent_messages').filter((m) => m.missionId === id && m.role === 'assistant').length, 1);
  });
}
test('worker dies after a confirmed unlock ran: no second unlock, no second count', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('这套的联系方式', conversationId);
  const { workers, rt } = parts();
  await workers.drain({ missionId: id });
  assert.equal(status(id), 'waiting_approval');
  await rt.decide(store.rows('agent_approvals')[0], 'approve', 'seeker');
  let killed = false;
  const victim = parts((p, info) => { if (p === 'after_tool' && info.name === 'unlock_contact' && !killed) { killed = true; throw new Crash(); } });
  await assert.rejects(() => victim.workers.drain({ missionId: id }));
  expireLeases();
  await parts().scheduler.tick();
  assert.equal(status(id), 'completed');
  assert.equal(store.rows('unlocks').length, 1);
  assert.equal(store.table('houses').get(houseId).unlockCount, 1);
});
test('worker dies after publish wrote the house: retry does not create a second listing', async () => {
  const before = store.rows('houses').length;
  await user('p2', { contactWechat: 'wechat_abc' });
  const c = await chat('p2');
  await c.say('帮我发布房源，上海浦东，小区叫张江花园，地址是张江路999弄12号，两室一厅，月租6000，还剩8个月', { attachments: ['a', 'b', 'c'] });
  const approval = store.rows('agent_approvals').pop();
  const { rt } = parts();
  await rt.decide(approval, 'approve', 'p2');
  let killed = false;
  const victim = parts((p, info) => { if (p === 'after_tool' && info.name === 'publish_listing' && !killed) { killed = true; throw new Crash(); } });
  await assert.rejects(() => victim.workers.drain({ missionId: approval.missionId }));
  assert.equal(store.rows('houses').length, before + 1, 'the write happened before the crash');
  expireLeases();
  await parts().scheduler.tick();
  assert.equal(store.rows('houses').length, before + 1);
  assert.equal(status(approval.missionId), 'completed');
  assert.equal(store.rows('users').find((u) => u.openid === 'p2').houseCount, 1);
});
test('a mission stranded between finishing a task and advancing the graph gets nudged', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('收藏这套', conversationId);
  const { workers, rt } = parts();
  const realAdvance = rt.advance;
  rt.advance = async () => {}; // the graph never advances: the worker died right after completing the task
  await workers.drain({ missionId: id });
  rt.advance = realAdvance;
  assert.equal(status(id), 'running');
  quietMissions();
  await parts().scheduler.tick();
  assert.equal(status(id), 'completed');
});
test('a zombie worker\'s late result is discarded (fencing)', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('上海的房', conversationId);
  const a = parts(); const b = parts();
  const t1 = await a.rt.claim({ missionId: id });
  assert.ok(t1);
  expireLeases();
  await b.rt.reap();
  const t2 = await b.rt.claim({ missionId: id });
  assert.equal(t2._id, t1._id);
  assert.equal(await a.rt.complete(t1, { ok: true, from: 'zombie' }), false);
  assert.equal(await b.rt.complete(t2, { ok: true, from: 'live' }), true);
  assert.equal(store.table('agent_tasks').get(t1._id).output.from, 'live');
});
test('two workers racing never run the same task twice', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('上海的房', conversationId);
  const claims = await Promise.all([parts().rt.claim({ missionId: id }), parts().rt.claim({ missionId: id })]);
  assert.equal(claims.filter(Boolean).length, 1);
});
test('a database outage is retried locally and the mission recovers', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('收藏这套', conversationId);
  const { workers, rt } = parts();
  await rt.claim; // no-op to keep shape
  const t = await rt.claim({ missionId: id });
  await workers.runTask(t);                    // plan
  const fav = await rt.claim({ missionId: id });
  assert.equal(fav.key, 's:fav');
  const realRun = require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME.add_favorite.run;
  require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME.add_favorite.run = async () => { throw new Error('connection reset'); };
  await workers.runTask(fav);
  require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME.add_favorite.run = realRun;
  const after = store.table('agent_tasks').get(fav._id);
  assert.equal(after.status, 'ready');
  assert.equal(store.table('agent_missions').get(id).spent.retries, 1);
  after.availableAt = new Date();
  await workers.drain({ missionId: id });
  assert.equal(status(id), 'completed');
});
test('a task that keeps failing escalates to a person and the user gets an honest message', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('收藏这套', conversationId);
  const tools = require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME;
  const realRun = tools.add_favorite.run;
  tools.add_favorite.run = async () => { throw new Error('still broken'); };
  const { workers } = parts();
  for (let i = 0; i < 6; i++) {
    await workers.drain({ missionId: id });
    for (const t of store.rows('agent_tasks')) if (t.status === 'ready') t.availableAt = new Date();
  }
  tools.add_favorite.run = realRun;
  assert.equal(status(id), 'escalated');
  const esc = store.rows('agent_escalations').find((e) => e.missionId === id);
  assert.equal(esc.severity, 'high');
  assert.ok(store.rows('agent_eval_candidates').some((c) => c.missionId === id), 'failure becomes an eval candidate');
  const reply = store.rows('agent_messages').filter((m) => m.missionId === id && m.role === 'assistant').pop();
  assert.match(reply.content, /转给人工/);
});
test('an optional step failing does not sink the mission', async () => {
  const c = await chat('lister');
  const tools = require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME;
  const realRun = tools.suggest_price.run;
  tools.suggest_price.run = async () => { throw new Error('flaky'); };
  const r = await c.say('我要提前退租，上海浦东，月租5000，还剩8个月');
  const { workers } = parts();
  for (let i = 0; i < 5; i++) { for (const t of store.rows('agent_tasks')) if (t.status === 'ready') t.availableAt = new Date(); await workers.drain({ missionId: r.missionId }); }
  tools.suggest_price.run = realRun;
  assert.equal(status(r.missionId), 'completed');
  assert.ok(store.rows('agent_messages').filter((m) => m.missionId === r.missionId && m.role === 'assistant').pop().cards.some((x) => x.type === 'savings'));
});
test('verifier catches a tool that claims success but changed nothing', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('收藏这套', conversationId);
  const tools = require('../miniprogram/cloudfunctions/agent/lib/tools').BY_NAME;
  const realRun = tools.add_favorite.run;
  tools.add_favorite.run = async (c, a) => ({ houseId: a.houseId, alreadyFavorited: false });
  await parts().workers.drain({ missionId: id });
  tools.add_favorite.run = realRun;
  assert.equal(status(id), 'escalated');
  const reply = store.rows('agent_messages').filter((m) => m.missionId === id && m.role === 'assistant').pop();
  assert.match(reply.content, /没能确认/);
  assert.ok(!/收藏好了/.test(reply.content));
});
test('an unanswered approval expires and the action does not happen', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('这套的联系方式', conversationId);
  const { workers, scheduler } = parts();
  await workers.drain({ missionId: id });
  store.rows('agent_approvals')[0].expiresAt = new Date(Date.now() - 1000);
  await scheduler.tick();
  assert.equal(store.rows('unlocks').length, 0);
  assert.equal(status(id), 'completed');
  assert.match(store.rows('agent_messages').filter((m) => m.missionId === id && m.role === 'assistant').pop().content, /先不操作/);
});
test('a mission past its deadline stops and goes to a person', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('上海的房', conversationId);
  store.table('agent_missions').get(id).deadlineAt = new Date(Date.now() - 1000);
  await parts().scheduler.tick();
  assert.equal(status(id), 'escalated');
});
test('budget: a mission over budget stops rather than running on', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('上海的房', conversationId);
  store.table('agent_missions').get(id).spent.costUsd = 99;
  const { rt, workers } = parts();
  await rt.advance(id);
  await workers.drain({ missionId: id });
  assert.equal(status(id), 'escalated');
  assert.ok(store.rows('agent_events').some((e) => e.missionId === id && e.type === 'budget_exceeded'));
});
test('long-running: a sublet watch wakes on its timer, notifies, reschedules, and stops when the listing goes offline', async () => {
  const c = await chat('lister');
  const r = await c.say('帮我盯着房源进度');
  assert.equal(r.status, 'completed');
  const wake = () => store.rows('agent_wakeups').filter((w) => w.status === 'pending');
  assert.equal(wake().length, 1);
  wake()[0].runAt = new Date(Date.now() - 1000);
  await parts().scheduler.tick();
  assert.equal(store.rows('notifications').filter((n) => n.openid === 'lister' && n.kind === 'agent').length, 1);
  assert.equal(wake().length, 1, 'next check scheduled');
  assert.equal(wake()[0].payload.cycle, 2);
  // firing the same wakeup twice cannot start two missions
  const before = store.rows('agent_missions').length;
  await parts().scheduler.tick();
  assert.equal(store.rows('agent_missions').length, before);

  await call('house', 'lister', { action: 'offShelf', houseId });
  wake()[0].runAt = new Date(Date.now() - 1000);
  await parts().scheduler.tick();
  assert.equal(wake().length, 0, 'watch ends with the listing');
  assert.equal(store.rows('notifications').filter((n) => n.openid === 'lister' && n.kind === 'agent').length, 1);
});
test('cancelling stops the mission and closes its approval', async () => {
  const { conversationId } = await chat('seeker');
  const id = await startMission('这套的联系方式', conversationId);
  await parts().workers.drain({ missionId: id });
  const r = await call('agent', 'seeker', { action: 'cancel', missionId: id });
  assert.equal(r.data.cancelled, true);
  assert.equal(store.rows('agent_approvals')[0].status, 'expired');
  assert.equal(status(id), 'cancelled');
});

// ---------- model behaviour, with a scripted client ----------
const scripted = (fn) => () => { const create = async (p) => fn(p); return { beta: { messages: { create } }, messages: { create } }; };
const reply = (obj, extra = {}) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }], stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 20 }, ...extra });

test('model mode: the reply is reworded, and token use and cost are recorded', async () => {
  llm.setClientFactory(scripted((p) => {
    assert.equal(p.model, 'claude-opus-5-5');
    assert.equal(p.fallbacks, 'default');
    assert.ok(p.output_config.format);
    assert.equal(p.thinking, undefined);
    assert.equal(p.temperature, undefined);
    return reply({ text: '找到1套，看看合不合适鸭。', expression: 'happy' });
  }));
  const c = await chat('seeker');
  const r = await c.say('上海的房');
  assert.equal(r.text, '找到1套，看看合不合适鸭。');
  assert.ok(store.table('agent_missions').get(r.missionId).spent.costUsd > 0);
  assert.ok(store.rows('agent_llm_calls').length >= 1);
});
for (const [name, bad, why] of [
  ['an invented price', '这套只要3333元，快来。', 'unsupported_number'],
  ['a phone number', '联系13900000011就行。', 'contact_leak'],
  ['a promise it cannot keep', '放心，保证退押金。', 'banned_promise'],
  ['claiming an action that never ran', '已经发布成功了！', 'false_claim'],
]) {
  test(`critic rejects a model reply with ${name} and sends the verified template instead`, async () => {
    llm.setClientFactory(scripted(() => reply({ text: bad, expression: 'happy' })));
    const c = await chat('seeker');
    const r = await c.say('上海的房');
    assert.match(r.text, /找到1套/);
    const ev = store.rows('agent_events').find((e) => e.missionId === r.missionId && e.type === 'draft_rejected');
    assert.ok(ev.data.issues.some((i) => i.code === why), JSON.stringify(ev.data.issues));
  });
}
test('the model being down never reaches the user', async () => {
  llm.setClientFactory(scripted(() => { throw new Error('529 overloaded'); }));
  const c = await chat('seeker');
  const r = await c.say('上海的房');
  assert.match(r.text, /找到1套/);
  assert.equal(r.status, 'completed');
  assert.ok(store.rows('agent_events').some((e) => e.type === 'llm_fallback'));
});
test('a refusal falls back to the template', async () => {
  llm.setClientFactory(scripted(() => ({ content: [], stop_reason: 'refusal', usage: { input_tokens: 1, output_tokens: 0 } })));
  const c = await chat('seeker');
  assert.match((await c.say('上海的房')).text, /找到1套/);
});
test('model mode: unknown messages are routed by the model; the specialist loop can pause for approval and resume from its checkpoint', async () => {
  let turn = 0;
  llm.setClientFactory(scripted((p) => {
    if (p.output_config?.format && p.system[0].text.includes('意图分类器')) return reply({ intent: 'open_question', confidence: 0.9 });
    if (p.tools) {
      turn++;
      if (turn === 1) return { content: [{ type: 'tool_use', id: 'tu1', name: 'search_houses', input: { city: '上海' } }], stop_reason: 'tool_use', usage: { input_tokens: 50, output_tokens: 10 } };
      if (turn === 2) return { content: [{ type: 'tool_use', id: 'tu2', name: 'add_favorite', input: { houseId } }, { type: 'tool_use', id: 'tu3', name: 'unlock_contact', input: { houseId } }], stop_reason: 'tool_use', usage: { input_tokens: 50, output_tokens: 10 } };
      return reply('上海有1套，已帮你收藏并解锁。', { usage: { input_tokens: 50, output_tokens: 10 } });
    }
    return reply({ text: '上海有1套，已帮你收藏并解锁。', expression: 'happy' });
  }));
  const c = await chat('seeker');
  const r = await c.say('我下个月搬家，想住得离公司近一点，你觉得怎么安排好');
  assert.equal(r.status, 'waiting_approval');
  assert.equal(store.rows('unlocks').length, 0);
  assert.equal(store.rows('favorites').length, 1);
  await c.approve();
  assert.equal(store.rows('unlocks').length, 1);
  assert.equal(store.rows('favorites').length, 1, 'resuming from the checkpoint did not repeat the earlier call');
  assert.equal(turn, 3);
  assert.equal(store.table('agent_missions').get(r.missionId).status, 'completed');
});
test('model mode: the specialist cannot call a tool outside its role', async () => {
  let turn = 0;
  llm.setClientFactory(scripted((p) => {
    if (p.system[0].text.includes('意图分类器')) return reply({ intent: 'open_question', confidence: 0.9 });
    if (p.tools) {
      assert.ok(!p.tools.some((t) => t.name.startsWith('admin_')), 'admin tools are not offered');
      turn++;
      if (turn === 1) return { content: [{ type: 'tool_use', id: 't', name: 'admin_moderate_listing', input: { houseId, status: 'rejected' } }], stop_reason: 'tool_use', usage: { input_tokens: 1, output_tokens: 1 } };
      return reply('没有权限。');
    }
    return reply({ text: '没有权限。', expression: 'cute' });
  }));
  const c = await chat('seeker');
  await c.say('我下个月搬家，帮我想想怎么办');
  assert.equal(store.table('houses').get(houseId).status, 'approved');
  assert.ok(store.rows('agent_events').some((e) => e.type === 'tool_denied'));
});
