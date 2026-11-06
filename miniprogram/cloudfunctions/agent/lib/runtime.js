// Durable execution on the cloud database. A worker is any invocation of this function: user sends drain their own
// mission, the one-minute timer picks up whatever is left. Workers keep no state of their own.
//
//   agent_missions  goal, slots, budget, spend, status          agent_tasks   the task graph, doubling as the queue
//   agent_tool_calls  idempotency ledger                        agent_events  append-only timeline
//   agent_approvals  human gates                                agent_wakeups timers
//
// Single-document conditional updates are the concurrency primitive: claim, complete and every status change
// name the expected previous state, and stats.updated says who won.
const { sha, addOnce, missing, clean } = require('./tools');
const { SKILLS } = require('./skills');

const LEASE_MS = () => Number(process.env.AGENT_LEASE_SECONDS || 90) * 1000;
const DEFAULT_BUDGET = { maxTasks: 40, maxToolCalls: 30, maxInputTokens: 60000, maxOutputTokens: 8000, maxCostUsd: 0.3, maxReplans: 2, maxRetries: 8 };
const TERMINAL_MISSION = ['completed', 'failed', 'escalated', 'cancelled'];
const TERMINAL_TASK = ['done', 'skipped', 'failed'];

function createRuntime({ db, _, workerId = `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}` }) {
  const rt = { db, _, workerId, faults: null };
  const tasksOf = async (missionId) => (await db.collection('agent_tasks').where({ missionId }).limit(100).get()).data;
  rt.tasksOf = tasksOf;
  rt.getMission = async (id) => (await db.collection('agent_missions').doc(id).get().catch(missing)).data;
  // Test hook: throwing a Crash here behaves like the process dying at this exact point.
  rt.fault = (point, info) => { if (rt.faults) rt.faults(point, info); };

  rt.event = async (missionId, taskKey, agent, type, data = {}) => {
    await db.collection('agent_events').add({ data: { missionId, taskKey: taskKey || null, agent, type, data: clean(data), at: new Date() } });
  };
  rt.spend = async (missionId, patch) => {
    const data = {};
    for (const [k, v] of Object.entries(patch)) data[`spent.${k}`] = _.inc(v);
    await db.collection('agent_missions').doc(missionId).update({ data: { ...data, updatedAt: new Date() } });
  };

  rt.createMission = async (m) => {
    const now = new Date();
    const doc = {
      conversationId: m.conversationId || null, openid: m.openid, actorRole: m.actorRole || 'user', trigger: m.trigger || 'user',
      intent: m.intent || null, skill: m.skill || null, objective: m.objective || {}, slots: m.slots || {}, input: m.input || {}, status: 'running', planVersion: 1,
      budget: { ...DEFAULT_BUDGET, ...(m.budget || {}) }, spent: { tasks: 0, toolCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, replans: 0, retries: 0 },
      deadlineAt: new Date(Date.now() + (m.deadlineMs || 10 * 60e3)), createdAt: now, updatedAt: now, finishedAt: null,
    };
    let id = m.id;
    if (id) { if (!(await addOnce(db, 'agent_missions', id, doc))) return { _id: id, ...doc, existed: true }; } else { id = (await db.collection('agent_missions').add({ data: doc }))._id; }
    await rt.event(id, null, 'coordinator', 'mission_created', { trigger: doc.trigger, intent: doc.intent });
    return { _id: id, ...doc };
  };

  // Task ids derive from mission and key, so replanning twice cannot duplicate a task.
  rt.addTasks = async (mission, specs, planVersion = 1) => {
    const now = new Date();
    let added = 0;
    for (const t of specs) {
      const created = await addOnce(db, 'agent_tasks', sha(`${mission._id}:${t.key}`), {
        missionId: mission._id, key: t.key, planVersion, agent: t.agent, kind: t.kind, spec: t.spec || {}, deps: t.deps || [], required: t.required !== false,
        status: (t.deps || []).length ? 'blocked' : 'ready', attempts: 0, maxAttempts: t.maxAttempts || 3, availableAt: now, leaseOwner: null, leaseExpiresAt: null,
        checkpoint: null, output: null, error: null, createdAt: now, startedAt: null, finishedAt: null,
      });
      if (created) added++;
    }
    if (added) await rt.spend(mission._id, { tasks: added });
    return added;
  };

  rt.claim = async ({ missionId } = {}) => {
    const where = { status: 'ready', availableAt: _.lte(new Date()) };
    if (missionId) where.missionId = missionId;
    const { data } = await db.collection('agent_tasks').where(where).orderBy('availableAt', 'asc').limit(10).get();
    for (const t of data) {
      const m = await rt.getMission(t.missionId);
      if (!m || TERMINAL_MISSION.includes(m.status)) continue;
      const r = await db.collection('agent_tasks').where({ _id: t._id, status: 'ready', attempts: t.attempts }).update({
        data: { status: 'leased', leaseOwner: workerId, leaseExpiresAt: new Date(Date.now() + LEASE_MS()), attempts: _.inc(1), startedAt: new Date() },
      });
      if (r.stats.updated === 1) return { ...t, status: 'leased', leaseOwner: workerId, attempts: t.attempts + 1 };
    }
    return null;
  };
  // A worker that lost its lease is fenced out here: its late result is discarded.
  const leaseGuard = (t) => ({ _id: t._id, status: 'leased', leaseOwner: t.leaseOwner, attempts: t.attempts });
  rt.complete = async (t, output, status = 'done') => {
    const r = await db.collection('agent_tasks').where(leaseGuard(t)).update({ data: { status, output: _.set(clean(output ?? {})), finishedAt: new Date(), leaseOwner: null, leaseExpiresAt: null } });
    if (r.stats.updated !== 1) { await rt.event(t.missionId, t.key, t.agent, 'stale_result_discarded', { attempts: t.attempts }); return false; }
    await rt.event(t.missionId, t.key, t.agent, status === 'done' ? 'task_done' : `task_${status}`, summarize(output));
    return true;
  };
  rt.checkpoint = (t, checkpoint) => db.collection('agent_tasks').where(leaseGuard(t)).update({ data: { checkpoint: _.set(clean(checkpoint)) } });
  rt.park = async (t, reason) => {
    await db.collection('agent_tasks').where(leaseGuard(t)).update({ data: { status: 'waiting', leaseOwner: null, leaseExpiresAt: null } });
    await rt.event(t.missionId, t.key, t.agent, 'task_waiting', { reason });
  };
  // Infrastructure failure: retry with backoff while attempts remain, then fail locally, or skip if optional.
  rt.retryOrFail = async (t, err) => {
    const message = String(err?.message || err).slice(0, 300);
    if (t.attempts < t.maxAttempts) {
      const backoff = Math.min(30000, 1000 * 2 ** (t.attempts - 1));
      const r = await db.collection('agent_tasks').where(leaseGuard(t)).update({ data: { status: 'ready', availableAt: new Date(Date.now() + backoff), leaseOwner: null, leaseExpiresAt: null, error: message } });
      if (r.stats.updated === 1) { await rt.spend(t.missionId, { retries: 1 }); await rt.event(t.missionId, t.key, t.agent, 'task_retry', { attempts: t.attempts, backoff, error: message }); }
      return;
    }
    const final = t.required ? 'failed' : 'skipped';
    const output = { ok: false, error: { code: 'failed', message: '暂时无法完成' } };
    const r = await db.collection('agent_tasks').where(leaseGuard(t)).update({ data: { status: final, error: message, output: _.set(output), finishedAt: new Date(), leaseOwner: null, leaseExpiresAt: null } });
    if (r.stats.updated === 1) await rt.event(t.missionId, t.key, t.agent, `task_${final}`, { error: message });
  };

  rt.escalate = async (mission, { taskKey = null, severity = 'normal', reason, detail = {} }) => {
    await addOnce(db, 'agent_escalations', sha(`${mission._id}:${taskKey}:${reason}`).slice(0, 32), { missionId: mission._id, openid: mission.openid, taskKey, severity, reason, detail, source: 'agent', status: 'open', createdAt: new Date() });
    await rt.event(mission._id, taskKey, 'coordinator', 'escalated', { reason, severity });
    await addOnce(db, 'agent_eval_candidates', sha(`${mission._id}:escalation`).slice(0, 32), { missionId: mission._id, source: 'escalation', input: mission.input?.text || '', intent: mission.intent, detail: { reason }, status: 'new', createdAt: new Date() });
  };

  const skipOpen = async (missionId, except = []) => {
    const open = (await tasksOf(missionId)).filter((t) => !TERMINAL_TASK.includes(t.status) && !except.includes(t.key));
    for (const t of open) await db.collection('agent_tasks').where({ _id: t._id, status: t.status }).update({ data: { status: 'skipped', finishedAt: new Date() } });
  };
  const addApology = async (mission, text) => {
    await skipOpen(mission._id, ['apology']);
    if (mission.conversationId) await rt.addTasks(mission, [{ key: 'apology', agent: 'responder', kind: 'respond', spec: { fixed: { text, expression: 'cute', cards: [{ type: 'actions', items: ['转人工'] }] } } }]);
  };

  // The coordinator. Recomputes from stored state, so it is safe to run repeatedly and from any worker.
  rt.advance = async (missionId) => {
    const mission = await rt.getMission(missionId);
    if (!mission || TERMINAL_MISSION.includes(mission.status)) return mission;
    let tasks = await tasksOf(missionId);
    const b = mission.budget; const s = mission.spent;
    const over = s.tasks > b.maxTasks ? 'tasks' : s.toolCalls > b.maxToolCalls ? 'toolCalls' : s.inputTokens > b.maxInputTokens ? 'inputTokens' : s.outputTokens > b.maxOutputTokens ? 'outputTokens' : s.costUsd > b.maxCostUsd ? 'costUsd' : s.retries > b.maxRetries ? 'retries' : null;
    const hasApology = tasks.some((t) => t.key === 'apology');
    if (over && !hasApology) {
      await rt.event(missionId, null, 'coordinator', 'budget_exceeded', { over });
      await rt.escalate(mission, { reason: `预算超限：${over}` });
      await addApology(mission, '这个问题比我预想的复杂，我先转给人工同事看看。');
      tasks = await tasksOf(missionId);
    }
    const failed = tasks.filter((t) => t.status === 'failed' && t.required);
    if (failed.length && !hasApology && !over) {
      await rt.escalate(mission, { taskKey: failed[0].key, severity: 'high', reason: `任务失败：${failed[0].key}`, detail: { error: failed[0].error } });
      await addApology(mission, '抱歉，这一步我没能完成，已经转给人工同事了。你的数据没有受影响。');
      tasks = await tasksOf(missionId);
    }
    const byKey = Object.fromEntries(tasks.map((t) => [t.key, t]));
    for (const t of tasks) {
      if (t.status !== 'blocked') continue;
      if (t.deps.every((d) => ['done', 'skipped'].includes(byKey[d]?.status))) {
        const r = await db.collection('agent_tasks').where({ _id: t._id, status: 'blocked' }).update({ data: { status: 'ready', availableAt: new Date() } });
        if (r.stats.updated) t.status = 'ready';
      }
    }
    if (tasks.length && tasks.every((t) => TERMINAL_TASK.includes(t.status))) {
      const verify = byKey.verify?.output;
      const bad = failed.length > 0 || over || (verify && verify.passed === false) || (await db.collection('agent_escalations').where({ missionId, source: 'agent', status: 'open' }).count()).total > 0;
      const status = bad ? 'escalated' : 'completed';
      const r = await db.collection('agent_missions').where({ _id: missionId, status: _.nin(TERMINAL_MISSION) }).update({ data: { status, finishedAt: new Date(), updatedAt: new Date() } });
      if (r.stats.updated) await rt.event(missionId, null, 'coordinator', 'mission_finished', { status });
      return { ...mission, status };
    }
    const waiting = tasks.some((t) => t.status === 'waiting');
    const active = tasks.some((t) => ['ready', 'leased', 'blocked'].includes(t.status) && t.status !== 'blocked') ;
    const next = waiting && !active ? 'waiting_approval' : 'running';
    if (next !== mission.status) {
      await db.collection('agent_missions').where({ _id: missionId, status: mission.status }).update({ data: { status: next, updatedAt: new Date() } });
      await rt.event(missionId, null, 'coordinator', 'status', { from: mission.status, to: next });
    }
    return { ...mission, status: next };
  };

  // Human gate decisions. Same path whether the user taps a button or says "确认".
  rt.decide = async (approval, decision, decidedBy) => {
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const r = await db.collection('agent_approvals').where({ _id: approval._id, status: 'pending' }).update({ data: { status, decidedBy, decidedAt: new Date() } });
    if (r.stats.updated !== 1) return false;
    await rt.event(approval.missionId, approval.taskKey, 'human', `approval_${status}`, { tool: approval.tool });
    await db.collection('agent_tasks').where({ _id: approval.taskId, status: 'waiting' }).update({ data: { status: 'ready', availableAt: new Date() } });
    await rt.advance(approval.missionId);
    return true;
  };
  rt.cancel = async (missionId, why) => {
    const r = await db.collection('agent_missions').where({ _id: missionId, status: _.nin(TERMINAL_MISSION) }).update({ data: { status: 'cancelled', finishedAt: new Date(), updatedAt: new Date() } });
    if (r.stats.updated) {
      await skipOpen(missionId);
      await db.collection('agent_approvals').where({ missionId, status: 'pending' }).update({ data: { status: 'expired' } });
      await rt.event(missionId, null, 'coordinator', 'mission_cancelled', { why });
    }
    return !!r.stats.updated;
  };

  // Reaper: dead workers' leases, stuck graphs, expired gates, missed deadlines.
  rt.reap = async () => {
    const out = { leases: 0, approvals: 0, deadlines: 0, stuck: 0 };
    const now = new Date();
    const expired = await db.collection('agent_tasks').where({ status: 'leased', leaseExpiresAt: _.lt(now) }).limit(50).get();
    for (const t of expired.data) {
      if (t.attempts >= t.maxAttempts) {
        await rt.retryOrFail(t, new Error('worker lost, retries exhausted'));
      } else {
        const r = await db.collection('agent_tasks').where({ _id: t._id, status: 'leased', attempts: t.attempts, leaseOwner: t.leaseOwner }).update({ data: { status: 'ready', availableAt: now, leaseOwner: null, leaseExpiresAt: null, error: 'lease expired' } });
        if (r.stats.updated) { await rt.spend(t.missionId, { retries: 1 }); await rt.event(t.missionId, t.key, 'coordinator', 'lease_expired_requeued', { deadWorker: t.leaseOwner, attempts: t.attempts }); }
      }
      out.leases++;
      await rt.advance(t.missionId);
    }
    const stale = await db.collection('agent_approvals').where({ status: 'pending', expiresAt: _.lt(now) }).limit(50).get();
    for (const a of stale.data) {
      const r = await db.collection('agent_approvals').where({ _id: a._id, status: 'pending' }).update({ data: { status: 'expired', decidedAt: now } });
      if (r.stats.updated) { await db.collection('agent_tasks').where({ _id: a.taskId, status: 'waiting' }).update({ data: { status: 'ready', availableAt: now } }); await rt.event(a.missionId, a.taskKey, 'coordinator', 'approval_expired', {}); out.approvals++; }
      await rt.advance(a.missionId);
    }
    const late = await db.collection('agent_missions').where({ status: 'running', deadlineAt: _.lt(now) }).limit(50).get();
    for (const m of late.data) {
      await rt.escalate(m, { reason: '任务超时' });
      await addApology(m, '这件事花的时间比预想的长，我先转给人工同事跟进。');
      await db.collection('agent_missions').doc(m._id).update({ data: { deadlineAt: new Date(Date.now() + 10 * 60e3) } });
      out.deadlines++;
    }
    // A crash between finishing a task and advancing the graph leaves the mission idle. Nudge anything quiet.
    const quiet = await db.collection('agent_missions').where({ status: 'running', updatedAt: _.lt(new Date(Date.now() - 60e3)) }).limit(50).get();
    for (const m of quiet.data) { await rt.advance(m._id); out.stuck++; }
    return out;
  };
  return rt;
}
const TERMINAL = { TERMINAL_MISSION, TERMINAL_TASK };
function summarize(o) {
  if (!o || typeof o !== 'object') return {};
  const brief = { ok: o.ok };
  if (o.skipped) brief.skipped = true;
  if (o.error) brief.error = o.error;
  if (o.passed !== undefined) brief.passed = o.passed;
  return brief;
}
module.exports = { createRuntime, DEFAULT_BUDGET, TERMINAL, SKILLS };
