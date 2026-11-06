// Observability for the admin page: reliability figures and a per-mission timeline.
const count = async (db, coll, where = {}) => (await db.collection(coll).where(where).count()).total;

async function reliability(db) {
  const user = { trigger: 'user' };
  const [missions, completed, failed, escalated, cancelled, approvals, approved, openEscalations] = await Promise.all([
    count(db, 'agent_missions', user), count(db, 'agent_missions', { ...user, status: 'completed' }), count(db, 'agent_missions', { ...user, status: 'failed' }),
    count(db, 'agent_missions', { ...user, status: 'escalated' }), count(db, 'agent_missions', { ...user, status: 'cancelled' }),
    count(db, 'agent_approvals'), count(db, 'agent_approvals', { status: 'approved' }), count(db, 'agent_escalations', { status: 'open' }),
  ]);
  const recent = (await db.collection('agent_missions').orderBy('createdAt', 'desc').limit(100).get()).data;
  const sum = (k) => recent.reduce((a, m) => a + (Number(m.spent?.[k]) || 0), 0);
  const secs = recent.filter((m) => m.finishedAt && m.trigger === 'user' && m.status !== 'cancelled').map((m) => (new Date(m.finishedAt) - new Date(m.createdAt)) / 1000).sort((a, b) => a - b);
  const pct = (p) => (secs.length ? Math.round(secs[Math.min(secs.length - 1, Math.floor(secs.length * p))] * 10) / 10 : 0);
  return {
    missions, completed, failed, escalated, cancelled, active: Math.max(0, missions - completed - failed - escalated - cancelled),
    completionRate: missions ? Math.round((completed / missions) * 100) : 0, humanInterventionRate: missions ? Math.round((escalated / missions) * 100) : 0,
    approvals, approved, openEscalations, windowed: { size: recent.length, retries: sum('retries'), replans: sum('replans'), toolCalls: sum('toolCalls'), costUsd: Math.round(sum('costUsd') * 10000) / 10000, p50Seconds: pct(0.5), p95Seconds: pct(0.95) },
  };
}
async function listMissions(db, _, p = {}) {
  const where = {};
  if (p.status) where.status = p.status;
  const r = await db.collection('agent_missions').where(where).orderBy('createdAt', 'desc').limit(Math.min(Number(p.limit) || 20, 50)).get();
  return r.data.map((m) => ({ _id: m._id, intent: m.intent, skill: m.skill, status: m.status, trigger: m.trigger, spent: m.spent, createdAt: m.createdAt, finishedAt: m.finishedAt, input: String(m.input?.text || '').slice(0, 60) }));
}
// What each agent did, why, what changed, and what happens next.
async function timeline(db, missionId) {
  const [mission, events, tasks] = await Promise.all([
    db.collection('agent_missions').doc(missionId).get().then((r) => r.data).catch(() => null),
    db.collection('agent_events').where({ missionId }).orderBy('at', 'asc').limit(200).get().then((r) => r.data),
    db.collection('agent_tasks').where({ missionId }).limit(100).get().then((r) => r.data),
  ]);
  if (!mission) return null;
  return {
    mission: { _id: mission._id, intent: mission.intent, skill: mission.skill, status: mission.status, objective: mission.objective, spent: mission.spent, budget: mission.budget, trigger: mission.trigger, input: mission.input?.text || '' },
    tasks: tasks.map((t) => ({ key: t.key, agent: t.agent, kind: t.kind, status: t.status, attempts: t.attempts, deps: t.deps, error: t.error })),
    events: events.map((e) => ({ at: e.at, agent: e.agent, task: e.taskKey, type: e.type, data: e.data })),
    next: tasks.filter((t) => ['ready', 'blocked', 'waiting', 'leased'].includes(t.status)).map((t) => t.key),
  };
}
const escalations = async (db) => (await db.collection('agent_escalations').where({ status: 'open' }).orderBy('createdAt', 'desc').limit(30).get()).data;
const evalCandidates = async (db) => (await db.collection('agent_eval_candidates').where({ status: 'new' }).orderBy('createdAt', 'desc').limit(30).get()).data;
module.exports = { reliability, listMissions, timeline, escalations, evalCandidates };
