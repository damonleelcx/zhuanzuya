// cloudfunctions/agent/index.js - 转租鸭 agent. Entry point for the chat page, the admin page and the minute timer.
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const { createRuntime } = require('./lib/runtime');
const { createWorkers } = require('./lib/workers');
const { createScheduler } = require('./lib/scheduler');
const { sha, addOnce, missing, TOOLS } = require('./lib/tools');
const { SKILLS, INTENTS, AGENTS } = require('./lib/skills');
const policy = require('./lib/policy');
const soul = require('./lib/soul');
const metrics = require('./lib/metrics');

const DAILY_LIMIT = Number(process.env.AGENT_DAILY_MESSAGE_LIMIT || 200);
const ok = (data, message = 'ok') => ({ code: 0, message, data });
const err = (code, message) => ({ code, message, data: null });

const parts = () => {
  const rt = createRuntime({ db, _ });
  const workers = createWorkers({ db, _, rt });
  const scheduler = createScheduler({ db, _, rt, workers });
  return { rt, workers, scheduler };
};
const isAdmin = async (openid) => (await db.collection('admins').where({ openid, status: 'active' }).limit(1).get().catch(() => ({ data: [] }))).data.length > 0;

async function myConversation(id, openid) {
  const c = (await db.collection('agent_conversations').doc(id).get().catch(missing)).data;
  return c && c.openid === openid ? c : null;
}
// Hydrate cards for display. Contact details are read live, for their owner, and never stored in the agent's own data.
async function hydrate(msg, openid) {
  const cards = [];
  for (const card of msg.cards || []) {
    if (card.type === 'contact') {
      const unlocked = await db.collection('unlocks').where({ openid, houseId: card.houseId, unlockScene: 'contact' }).limit(1).get();
      const h = (await db.collection('houses').doc(card.houseId).get().catch(missing)).data;
      cards.push(unlocked.data.length && h ? { ...card, contactPhone: h.contactPhone && h.contactPhone !== 'undefined' ? h.contactPhone : '', contactWechat: h.contactWechat || '', contactName: h.contactName || '' } : { type: 'notice', text: '联系方式不可用' });
    } else if (card.type === 'approval') {
      const a = (await db.collection('agent_approvals').doc(card.approvalId).get().catch(missing)).data;
      cards.push({ ...card, status: a ? a.status : 'expired', summary: a ? a.summary : '' });
    } else cards.push(card);
  }
  return { _id: msg._id, role: msg.role, content: msg.content, expression: msg.expression, cards, attachments: msg.attachments || [], missionId: msg.missionId, createdAt: msg.createdAt };
}

const actions = {
  persona: async () => ok(soul.publicProfile()),

  async conversation({ surface = 'general', fresh }, { openid, role }) {
    if (!fresh) {
      const r = await db.collection('agent_conversations').where({ openid }).orderBy('updatedAt', 'desc').limit(1).get();
      if (r.data[0]) return ok({ conversationId: r.data[0]._id });
    }
    const now = new Date();
    const r = await db.collection('agent_conversations').add({ data: { openid, actorRole: role, surface, state: {}, createdAt: now, updatedAt: now } });
    return ok({ conversationId: r._id });
  },

  // Intake: redact, store, create the mission, then run it within this invocation while time allows.
  async send({ conversationId, text, clientMsgId, attachments = [], context = {} }, who) {
    const conv = await myConversation(conversationId, who.openid);
    if (!conv) return err(404, '会话不存在');
    const raw = String(text || '').slice(0, 1000).trim();
    if (!raw && !attachments.length) return err(400, '消息不能为空');
    const today = new Date(Date.now() + 8 * 3600e3); today.setUTCHours(0, 0, 0, 0);
    const used = await db.collection('agent_messages').where({ openid: who.openid, role: 'user', createdAt: _.gte(new Date(today.getTime() - 8 * 3600e3)) }).count();
    if (used.total >= DAILY_LIMIT) return err(429, '今天和鸭鸭聊得太多啦，明天再来吧');

    const { text: safeText, secure } = policy.redactInbound(raw);
    // A number is only kept when the user is answering a request for it, or plainly says it is theirs.
    const offering = conv.state?.pending?.awaiting === 'contact' || /(我的|联系我|留个?|保存).{0,6}(手机|电话|微信|联系方式)/.test(raw) || /(手机|电话|微信)号?是/.test(raw);
    let contactSaved = false;
    if ((secure.phone || secure.wechat) && offering) {
      const patch = {};
      if (secure.phone) patch.contactPhone = secure.phone;
      if (secure.wechat) patch.contactWechat = secure.wechat;
      await db.collection('users').where({ openid: who.openid }).update({ data: { ...patch, updatedAt: new Date() } });
      contactSaved = true;
    }
    const key = sha(`${conversationId}:${clientMsgId || `${Date.now()}:${Math.random()}`}`).slice(0, 32);
    const missionId = `m_${key}`;
    const isNew = await addOnce(db, 'agent_messages', `u_${key}`, { conversationId, openid: who.openid, missionId, role: 'user', content: safeText, attachments, createdAt: new Date() });
    const { rt, workers } = parts();
    if (isNew) {
      const m = await rt.createMission({ id: missionId, conversationId, openid: who.openid, actorRole: who.role, trigger: 'user', input: { text: safeText, attachments, context, contactSaved } });
      await rt.addTasks(m, [{ key: 'plan', agent: 'planner', kind: 'plan', spec: {}, maxAttempts: 3 }]);
      await db.collection('agent_conversations').doc(conversationId).update({ data: { updatedAt: new Date() } });
    }
    await workers.drain({ missionId, deadlineMs: 40000 });
    // "确认" in this message may have released an earlier mission. Run that too.
    const others = await db.collection('agent_missions').where({ conversationId, status: 'running', _id: _.neq(missionId) }).limit(3).get();
    for (const o of others.data) await workers.drain({ missionId: o._id, deadlineMs: 15000 });
    const m = await rt.getMission(missionId);
    return ok({ missionId, status: m?.status, messages: await listMessages(conversationId, who.openid, {}) });
  },

  async messages({ conversationId, limit }, who) {
    const conv = await myConversation(conversationId, who.openid);
    if (!conv) return err(404, '会话不存在');
    return ok({ messages: await listMessages(conversationId, who.openid, { limit }) });
  },

  // Confirm button. The approver must be the person the gate was raised for.
  async decide({ approvalId, decision }, who) {
    if (!['approve', 'reject'].includes(decision)) return err(400, '操作不正确');
    const a = (await db.collection('agent_approvals').doc(approvalId).get().catch(missing)).data;
    if (!a) return err(404, '确认请求不存在');
    if (a.approverOpenid !== who.openid) return err(403, '无权操作');
    if (a.approverRole === 'admin' && who.role !== 'admin') return err(403, '需要管理员确认');
    const { rt, workers } = parts();
    const changed = await rt.decide(a, decision, who.openid);
    if (!changed) return err(409, '这个请求已经处理过了');
    await workers.drain({ missionId: a.missionId, deadlineMs: 40000 });
    return ok({ status: decision === 'approve' ? 'approved' : 'rejected', messages: a.conversationId ? await listMessages(a.conversationId, who.openid, {}) : [] });
  },

  // The publish page picks up a draft the chat started, so a user can finish it with the normal form.
  async getDraft({ draftId }, who) {
    const d = (await db.collection('house_drafts').doc(draftId).get().catch(missing)).data;
    if (!d || d.openid !== who.openid || d.status !== 'open') return err(404, '草稿不存在或已发布');
    return ok({ draftId, data: d.data });
  },
  async closeDraft({ draftId, houseId }, who) {
    await db.collection('house_drafts').where({ _id: draftId, openid: who.openid }).update({ data: { status: 'published', houseId: houseId || '', updatedAt: new Date() } });
    return ok(null);
  },

  async cancel({ missionId }, who) {
    const { rt } = parts();
    const m = await rt.getMission(missionId);
    if (!m || m.openid !== who.openid) return err(404, '任务不存在');
    return ok({ cancelled: await rt.cancel(missionId, 'user') });
  },
  async feedback({ messageId, helpful, note }, who) {
    const m = (await db.collection('agent_messages').doc(messageId).get().catch(missing)).data;
    if (!m) return err(404, '消息不存在');
    if (!(await myConversation(m.conversationId, who.openid))) return err(403, '无权操作');
    if (!helpful) await addOnce(db, 'agent_eval_candidates', sha(`${messageId}:feedback`).slice(0, 32), { missionId: m.missionId, source: 'user_feedback', input: m.content, detail: { note: String(note || '').slice(0, 200) }, status: 'new', createdAt: new Date() });
    return ok(null);
  },
  async memory(e, who) { return ok((await db.collection('agent_memory').where({ openid: who.openid }).limit(50).get()).data.map((m) => ({ key: m.key, value: m.value, updatedAt: m.updatedAt }))); },
  async clearMemory(e, who) { const r = await db.collection('agent_memory').where({ openid: who.openid }).remove(); return ok({ cleared: r.stats.removed }); },
  async notifications({ limit }, who) {
    const r = await db.collection('notifications').where({ openid: who.openid }).orderBy('createdAt', 'desc').limit(Math.min(Number(limit) || 20, 50)).get();
    const unread = await db.collection('notifications').where({ openid: who.openid, readAt: null }).count();
    return ok({ list: r.data, unread: unread.total });
  },
  async readNotifications(e, who) { await db.collection('notifications').where({ openid: who.openid, readAt: null }).update({ data: { readAt: new Date() } }); return ok(null); },

  // ---- admin page ----
  adminReliability: async () => ok(await metrics.reliability(db)),
  adminMissions: async (e) => ok(await metrics.listMissions(db, _, e)),
  adminTimeline: async ({ missionId }) => ok(await metrics.timeline(db, missionId)),
  adminEscalations: async () => ok(await metrics.escalations(db)),
  async adminResolveEscalation({ escalationId, resolution }, who) {
    const r = await db.collection('agent_escalations').where({ _id: escalationId, status: 'open' }).update({ data: { status: 'resolved', resolution: String(resolution || ''), resolvedBy: who.openid, resolvedAt: new Date() } });
    return r.stats.updated ? ok(null) : err(404, '升级不存在或已处理');
  },
  adminEvalCandidates: async () => ok(await metrics.evalCandidates(db)),
  adminCatalog: async () => ok({
    agents: AGENTS,
    intents: Object.entries(INTENTS).map(([id, v]) => ({ id, ...v })),
    tools: TOOLS.map((t) => ({ name: t.name, desc: t.desc, effect: t.effect, confirm: t.confirm, risk: t.risk || null, agents: t.agents, adminOnly: !!t.adminOnly })),
    skills: Object.entries(SKILLS).map(([id, s]) => ({ id, agent: s.agent, objective: s.objective, tools: (s.steps || []).map((x) => x.tool), background: !!s.background })),
  }),
};
async function listMessages(conversationId, openid, { limit }) {
  const r = await db.collection('agent_messages').where({ conversationId }).orderBy('createdAt', 'desc').limit(Math.min(Number(limit) || 40, 100)).get();
  const out = [];
  for (const m of r.data.reverse()) out.push(await hydrate(m, openid));
  return out;
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  try {
    // Timer trigger, or a trusted server-side call. Clients always carry an OPENID, so they can't reach this.
    if (!OPENID && (event.Type === 'Timer' || event.Type === 'timer' || event.TriggerName || event.action === 'tick')) {
      const { scheduler } = parts();
      return ok(await scheduler.tick());
    }
    const action = event.action;
    if (action === 'persona') return actions.persona();
    if (!OPENID) return err(401, '请先登录');
    if (action === 'tick' || !actions[action]) return err(400, `无效的操作类型: ${action || '(空)'}`);

    const user = (await db.collection('users').where({ openid: OPENID }).limit(1).get()).data[0];
    if (!user) return err(401, '请先登录');
    if (user.isBlocked) return err(403, '账号已被限制使用');
    const role = (await isAdmin(OPENID)) ? 'admin' : 'user';
    if (action.startsWith('admin') && role !== 'admin') return err(403, '需要管理员权限');
    return await actions[action](event, { openid: OPENID, role, user });
  } catch (e) {
    console.error('[agent]', event.action, e);
    return err(500, '鸭鸭开小差了，请稍后再试');
  }
};
