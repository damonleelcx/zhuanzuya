const path = require('path');
const cloud = require('./fake-cloud');

const FN = path.join(__dirname, '..', 'miniprogram', 'cloudfunctions');
const load = (name) => require(path.join(FN, name, 'index.js'));
const store = cloud.__store;
const call = async (fn, openid, event) => { cloud.as(openid); return load(fn).main(event, {}); };
const IMAGES = ['cloud://a.jpg', 'cloud://b.jpg', 'cloud://c.jpg'];
const addDays = (n) => new Date(Date.now() + 8 * 3600e3 + n * 864e5).toISOString().slice(0, 10);

async function user(openid, patch = {}) {
  await call('login', openid, { customNickName: patch.nickName || openid });
  if (Object.keys(patch).length) for (const u of store.rows('users')) if (u.openid === openid) Object.assign(u, patch);
}
const admin = async (openid) => { await user(openid); store.table('admins').set(`adm_${openid}`, { _id: `adm_${openid}`, openid, status: 'active' }); };
const listingInput = (o = {}) => ({ action: 'publish', title: '张江两室', description: '房东同意转租，拎包入住，欢迎看房。', city: '上海', district: '浦东新区', address: '张江路188弄5号', roomType: 'whole_2r1l1b', monthlyRent: 6200, expiryDate: addDays(200), houseImages: IMAGES, contactPhone: '13900000011', contactWechat: 'lister_wx', contractImages: ['cloud://contract.jpg'], gestureVideo: 'cloud://g.mp4', verifyCode: '1234', latitude: 31.2, longitude: 121.6, ...o });
async function listing(openid, o = {}) {
  const r = await call('house', openid, listingInput(o));
  if (r.code !== 0) throw new Error(`publish failed: ${r.message}`);
  return r.data.houseId;
}
// The conversational driver the chat page uses.
async function chat(openid) {
  const c = await call('agent', openid, { action: 'conversation', fresh: true });
  if (c.code !== 0) throw new Error(c.message);
  const conversationId = c.data.conversationId;
  let n = 0;
  const say = async (text, extra = {}) => {
    const r = await call('agent', openid, { action: 'send', conversationId, text, clientMsgId: `m${++n}_${Math.random()}`, ...extra });
    if (r.code !== 0) throw new Error(`send failed: ${r.message}`);
    const last = [...r.data.messages].reverse().find((m) => m.role === 'assistant');
    return { ...r.data, last, text: last?.content || '', cards: last?.cards || [], expression: last?.expression };
  };
  const approve = async (decision = 'approve') => {
    const a = store.rows('agent_approvals').filter((x) => x.conversationId === conversationId && x.status === 'pending').pop();
    if (!a) throw new Error('no pending approval');
    return call('agent', openid, { action: 'decide', approvalId: a._id, decision });
  };
  const replies = async () => (await call('agent', openid, { action: 'messages', conversationId })).data.messages;
  return { conversationId, say, approve, replies };
}
const missionOf = (r) => store.table('agent_missions').get(r.missionId);
const scanForContacts = () => {
  const out = [];
  for (const t of ['agent_tasks', 'agent_tool_calls', 'agent_events', 'agent_missions', 'agent_messages', 'agent_approvals', 'agent_memory', 'agent_llm_calls']) {
    for (const d of store.rows(t)) { const s = JSON.stringify(d); const m = s.match(/(?<![\da-zA-Z_*-])1[3-9]\d{9}(?![\da-zA-Z_-])/); if (m) out.push({ t, m: m[0] }); }
  }
  return out;
};
module.exports = { cloud, store, call, load, user, admin, listing, listingInput, chat, missionOf, addDays, IMAGES, scanForContacts };
