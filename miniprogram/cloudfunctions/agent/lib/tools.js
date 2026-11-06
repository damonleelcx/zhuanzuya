// Tool contracts. Each tool declares who may call it, its risk, and whether a human must confirm first.
//   effect: read | write      confirm: null | 'user' | 'admin'      agents: worker roles allowed to call it
// Tools work directly on the existing collections (houses, favorites, interests, unlocks, ...).
// Results are what agents and models see, so contact details never appear in a result.
// Cloud DB has no multi-collection commit here, so every write tool is written to be safe to repeat:
// the runtime retries at-least-once and each handler makes the second run a no-op.
const crypto = require('crypto');
const kb = require('./knowledge');

class Biz extends Error { constructor(code, message) { super(message); this.code = code; this.biz = true; } }
const fail = (code, msg) => { throw new Biz(code, msg); };
const sha = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const isDup = (e) => /duplicate|already exist|E11000/i.test(`${e.message || ''} ${e.errMsg || ''}`);
const missing = (e) => { if (/not exist|cannot find/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return { data: null }; throw e; };
// The cloud SDK does not accept undefined fields. Everything written goes through here first.
function clean(v) {
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : clean(x)));
  if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof RegExp)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = clean(x);
    return out;
  }
  return v;
}
async function addOnce(db, coll, id, data) {
  try { await db.collection(coll).add({ data: clean({ _id: id, ...data }) }); return true; } catch (e) { if (isDup(e)) return false; throw e; }
}
const shanghaiDate = (o = 0) => new Date(Date.now() + 8 * 3600e3 + o * 864e5).toISOString().slice(0, 10);
const remaining = (h) => (h.expiryDate ? Math.max(0, Math.ceil((new Date(`${h.expiryDate}T23:59:59+08:00`).getTime() - Date.now()) / 864e5)) : (h.remainingDays || 0));
const brief = (h) => ({
  _id: h._id, title: h.title, city: h.city, district: h.district, monthlyRent: h.monthlyRent, roomType: h.roomType, rentType: h.rentType, area: h.area,
  remainingDays: remaining(h), expiryDate: h.expiryDate || '', nearestSubway: h.nearestSubway || '', facilities: h.facilities || [], pet: h.pet || '',
  isVerified: (h.contractImages || []).length > 0 || !!h.gestureVideo, isOfficial: !!h.isOfficial, image: (h.houseImages || [])[0] || '',
  description: String(h.description || '').slice(0, 300), status: h.status,
});
const roomLabel = (r) => {
  if (!r) return '';
  const m = String(r).match(/^whole_(\d+|10\+)r(\d+|10\+)l(\d+|10\+)b$/);
  if (m) return `整租${m[1]}室${m[2]}厅${m[3]}卫`;
  return { sub_master: '合租主卧', sub_second: '合租次卧', sub_other: '合租其他', whole_single: '整租单间', whole_one: '整租一室', whole_two: '整租两室', whole_three: '整租三室' }[r] || r;
};
const getHouse = async (c, id) => {
  if (!id) fail(404, '房源不存在');
  const r = await c.db.collection('houses').doc(id).get().catch(missing);
  if (!r.data || r.data.deletedAt) fail(404, '房源不存在');
  return r.data;
};
const owned = async (c, id) => { const h = await getHouse(c, id); if (h.publisherOpenid !== c.openid) fail(403, '这不是你发布的房源'); return h; };
const liveHouse = async (c, id) => { const h = await getHouse(c, id); if (h.status !== 'approved' && h.publisherOpenid !== c.openid) fail(404, '房源不存在或已下架'); return h; };
const notify = (c, openid, n) => addOnce(c.db, 'notifications', n.dedupeKey ? sha(`${openid}:${n.dedupeKey}`) : sha(`${openid}:${Date.now()}:${Math.random()}`), { openid, kind: n.kind, title: n.title, body: n.body || '', payload: n.payload || {}, readAt: null, createdAt: new Date() });
const myContact = (c) => ({ phone: c.user.contactPhone || '', wechat: c.user.contactWechat || '' });

// ---------- market maths, deterministic ----------
function estimateSavings({ monthlyRent, deposit, remainingMonths, vacancyWeeks = 3, discountPct = 5, penalty = 0 }) {
  const rent = Number(monthlyRent);
  const assumed = deposit === undefined || deposit === null || deposit === '';
  const dep = assumed ? rent : Number(deposit);
  const months = Number(remainingMonths);
  const weeks = Math.min(Number(vacancyWeeks), months * 4.345);
  const vacancyCost = Math.round(rent * (weeks / 4.345));
  const discountCost = Math.round(rent * (discountPct / 100) * Math.max(0, months - weeks / 4.345));
  const walkTotal = dep + (Number(penalty) || 0);
  const subletTotal = vacancyCost + discountCost;
  return { monthlyRent: rent, deposit: dep, remainingMonths: months, walkAway: { depositLost: dep, penalty: Number(penalty) || 0, total: walkTotal }, sublet: { vacancyCost, discountCost, total: subletTotal }, saved: walkTotal - subletTotal, savedAbs: Math.abs(walkTotal - subletTotal), worthIt: walkTotal > subletTotal, assumptions: { vacancyWeeks: weeks, discountPct, depositAssumedOneMonth: assumed } };
}
async function priceSuggestion(c, { city, district, rentType, monthlyRent, excludeId }) {
  const query = async (useDistrict) => {
    const w = { status: 'approved', city };
    if (useDistrict && district) w.district = district;
    if (rentType) w.rentType = rentType;
    const r = await c.db.collection('houses').where(w).field({ monthlyRent: true }).orderBy('monthlyRent', 'asc').limit(100).get();
    return r.data.filter((x) => x._id !== excludeId).map((x) => x.monthlyRent);
  };
  let rents = await query(true);
  let basis = district ? 'district' : 'city';
  if (rents.length < 3 && district) { rents = await query(false); basis = 'city'; }
  const m = Math.floor(rents.length / 2);
  const median = !rents.length ? null : rents.length % 2 ? rents[m] : Math.round((rents[m - 1] + rents[m]) / 2);
  const out = { sampleSize: rents.length, basis, median, low: rents[0] ?? null, high: rents[rents.length - 1] ?? null, confident: rents.length >= 5 };
  if (median) {
    out.suggestedRange = [Math.round((median * 0.92) / 10) * 10, Math.round(median / 10) * 10];
    if (monthlyRent) out.vsMedianPct = Math.round(((Number(monthlyRent) - median) / median) * 100);
  }
  return out;
}
const VERIFY_MISSING = (h) => !(h.contractImages || []).length && !h.gestureVideo;
const PAY_FIRST = /(先|提前).{0,6}(交|付|转).{0,6}(定金|押金|订金|看房费)/;

// ---------- search ----------
const FILTER_KEYS = ['city', 'district', 'minPrice', 'maxPrice', 'roomType', 'rentType', 'keyword', 'remainingDays', 'bedrooms', 'pet', 'page', 'limit', 'sortBy', 'sortOrder'];
const FILTER_SCHEMA = { type: 'object', properties: { city: { type: 'string' }, district: { type: 'string' }, minPrice: { type: 'number' }, maxPrice: { type: 'number' }, roomType: { type: 'string' }, rentType: { type: 'string', enum: ['whole', 'sub'] }, keyword: { type: 'string' }, remainingDays: { type: 'number' }, bedrooms: { type: 'number' }, page: { type: 'number' } }, additionalProperties: false };
function buildWhere(c, a) {
  const _ = c._;
  const w = { status: 'approved', expiryDate: _.or(_.gte(shanghaiDate(Number(a.remainingDays) || 0)), _.eq(''), _.exists(false)) };
  if (a.remainingDays) w.expiryDate = _.gte(shanghaiDate(Number(a.remainingDays)));
  if (a.city) w.city = a.city;
  if (a.district) w.district = a.district;
  if (a.roomType) w.roomType = a.roomType;
  if (a.rentType) w.rentType = a.rentType;
  if (a.bedrooms) w.roomType = c.db.RegExp({ regexp: `^whole_${Number(a.bedrooms)}r`, options: '' });
  if (a.pet) w.pet = a.pet;
  if (a.minPrice !== undefined && a.maxPrice !== undefined) w.monthlyRent = _.gte(Number(a.minPrice)).and(_.lte(Number(a.maxPrice)));
  else if (a.minPrice !== undefined) w.monthlyRent = _.gte(Number(a.minPrice));
  else if (a.maxPrice !== undefined) w.monthlyRent = _.lte(Number(a.maxPrice));
  if (c.openid) w.publisherOpenid = _.neq(c.openid);
  if (a.createdAfter) w.createdAt = _.gt(new Date(a.createdAfter));
  if (a.keyword) {
    const re = c.db.RegExp({ regexp: String(a.keyword).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), options: 'i' });
    return _.and([w, _.or([{ title: re }, { description: re }, { district: re }, { address: re }, { nearestSubway: re }])]);
  }
  return w;
}
async function searchHouses(c, a) {
  const page = Math.max(1, Number(a.page) || 1);
  const limit = Math.min(10, Number(a.limit) || 5);
  const where = buildWhere(c, a);
  const sort = { monthlyRent: 'monthlyRent', remainingDays: 'expiryDate' }[a.sortBy] || 'createdAt';
  const [list, count] = await Promise.all([
    c.db.collection('houses').where(where).orderBy('isTop', 'desc').orderBy(sort, a.sortOrder === 'asc' ? 'asc' : 'desc').skip((page - 1) * limit).limit(limit).get(),
    c.db.collection('houses').where(where).count(),
  ]);
  return { total: count.total, page, items: list.data.map(brief) };
}
const pickFilters = (a) => Object.fromEntries(Object.entries(a || {}).filter(([k]) => FILTER_KEYS.includes(k)));

// ---------- contact gate: results say only that it happened ----------
async function unlockContact(c, houseId) {
  const h = await getHouse(c, houseId);
  if (h.publisherOpenid === c.openid) return { houseId, unlocked: true, isOwner: true };
  const prior = await c.db.collection('unlocks').where({ openid: c.openid, houseId, unlockScene: 'contact' }).limit(1).get();
  if (prior.data.length) return { houseId, unlocked: true, isFirstUnlock: false };
  if (h.status !== 'approved') fail(410, '该房源已下架，无法解锁');
  const paid = (process.env.AGENT_PAID_UNLOCK || '') === 'on';
  if (paid) {
    const r = await c.db.collection('users').where({ openid: c.openid, remainingUnlocks: c._.gt(0) }).update({ data: { remainingUnlocks: c._.inc(-1), totalUnlocks: c._.inc(1) } });
    if (r.stats.updated !== 1) fail(402, '解锁次数不足');
  }
  const now = new Date();
  const created = await addOnce(c.db, 'unlocks', `contact_${c.openid}_${houseId}`, { openid: c.openid, houseId, houseTitle: h.title, houseCity: h.city, houseMonthlyRent: h.monthlyRent, houseMainImage: (h.houseImages || [])[0] || '', publisherOpenid: h.publisherOpenid, unlockScene: 'contact', unlockMethod: paid ? 'paid' : 'free', via: 'agent', createdAt: now, lastUnlockTime: now, unlockCount: 1 });
  if (created) {
    await c.db.collection('houses').doc(houseId).update({ data: { unlockCount: c._.inc(1) } });
    await c.db.collection('logs').add({ data: { type: 'unlockContact', openid: c.openid, houseId, via: 'agent', timestamp: now } });
  }
  return { houseId, unlocked: true, isFirstUnlock: created };
}

// ---------- publish: same document shape as house.publish, plus a fixed id so a retry cannot create two ----------
const BLOCK_WORDS = ['代孕', '赌博', '博彩', '裸聊', '枪支', '毒品', '冰毒', '办假证', '洗钱', '刷单'];
const REVIEW_RULES = [[PAY_FIRST, '疑似要求看房前付款'], [/不知情|别告诉房东|瞒着房东/, '疑似未经房东同意转租'], [/(1[3-9]\d{9}|微信[:：\s]*[a-zA-Z][\w-]{5,})/, '描述中包含联系方式']];
async function publishDraft(c, draftId, idemKey) {
  const d = (await c.db.collection('house_drafts').doc(draftId).get().catch(missing)).data;
  if (!d || d.openid !== c.openid) fail(404, '草稿不存在');
  if (d.status === 'published') return { houseId: d.houseId, status: d.houseStatus, reviewReasons: [] };
  const f = d.data || {};
  const phone = f.contactPhone || c.user.contactPhone || '';
  const wechat = f.contactWechat || c.user.contactWechat || '';
  if (!f.title || !f.city || !f.roomType || !f.monthlyRent) fail(400, '房源信息还不完整');
  if (String(f.address || '').length < 5) fail(400, '请填写详细地址（至少5个字符）');
  if (!phone && !wechat) fail(400, '手机号或微信号至少填一个');
  const imgs = f.houseImages || [];
  if (imgs.length < 3 || imgs.length > 6) fail(400, '请上传3-6张图片');
  const text = [f.title, f.description, f.address].filter(Boolean).join('\n');
  const bad = BLOCK_WORDS.find((w) => text.includes(w));
  if (bad) fail(87014, `内容未通过审核：包含违禁内容：${bad}`);
  const reasons = REVIEW_RULES.filter(([re]) => re.test(text)).map(([, why]) => why);
  const now = new Date();
  const status = reasons.length ? 'pending' : 'approved';
  const remainingDays = Number(f.remainingDays) || 0;
  const expiryDate = f.expiryDate || (remainingDays ? shanghaiDate(remainingDays) : '');
  const houseId = sha(idemKey).slice(0, 32);
  const created = await addOnce(c.db, 'houses', houseId, {
    title: f.title, description: f.description || '', city: f.city, district: f.district || '', address: f.address, latitude: f.latitude || 0, longitude: f.longitude || 0,
    roomType: f.roomType, houseType: f.houseType || '', area: Number(f.area) || 0, monthlyRent: Number(f.monthlyRent), rentType: f.roomType.startsWith('sub') ? 'sub' : 'whole',
    remainingDays, expiryDate, houseImages: imgs, houseVideo: '', facilities: f.facilities || [], tags: [], orientation: '', floor: '', balcony: '', elevator: '', pet: f.pet || '',
    contractImages: [], gestureVideo: '', verifyCode: '', contactPhone: phone, contactWechat: wechat, contactName: '', publisherOpenid: c.openid,
    publisherName: c.user.nickName || '', publisherAvatar: c.user.avatarUrl || '', nearestSubway: '', status, reviewReasons: reasons, rejectReason: '', isFeatured: false, isTop: false, isOfficial: false,
    viewCount: 0, favoriteCount: 0, interestCount: 0, unlockCount: 0, createdAt: now, updatedAt: now, approvedAt: status === 'approved' ? now : null, source: 'agent',
  });
  if (created) await c.db.collection('users').where({ openid: c.openid }).update({ data: { houseCount: c._.inc(1), updatedAt: now } });
  await c.db.collection('house_drafts').doc(draftId).update({ data: { status: 'published', houseId, houseStatus: status, updatedAt: now } });
  return { houseId, status, reviewReasons: reasons };
}

const SEEKER = ['seeker', 'specialist'];
const LISTER = ['lister', 'specialist'];
const ACCOUNT = ['account', 'specialist'];
const ANY_ADVISOR = ['advisor', 'seeker', 'lister', 'specialist'];
const OPS = ['ops'];
const S = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const ID = { type: 'string' };
const HOUSE = S({ houseId: ID }, ['houseId']);

const def = (name, o) => ({ name, confirm: null, effect: 'read', schema: S(), ...o });
const TOOLS = [
  // ---- seeker reads ----
  def('search_houses', { desc: '按城市、区域、预算、户型、整租合租、剩余租期、关键词搜索在线房源。', agents: SEEKER, schema: FILTER_SCHEMA, run: (c, a) => searchHouses(c, pickFilters(a)) }),
  def('get_house', { desc: '读取一套房源的公开详情。', agents: [...SEEKER, ...LISTER, 'ops'], schema: HOUSE, run: async (c, a) => brief(c.actorRole === 'admin' ? await getHouse(c, a.houseId) : await liveHouse(c, a.houseId)) }),
  def('compare_houses', { desc: '并排比较 2 到 4 套房源。', agents: SEEKER, schema: S({ houseIds: { type: 'array', items: ID } }, ['houseIds']), run: async (c, a) => { const items = []; for (const id of a.houseIds.slice(0, 4)) items.push(brief(await liveHouse(c, id))); return { items, cheapestId: items.reduce((p, x) => (x.monthlyRent < p.monthlyRent ? x : p))._id, longestLeaseId: items.reduce((p, x) => (x.remainingDays > p.remainingDays ? x : p))._id }; } }),
  def('nearest_subway', { desc: '查询房源最近的地铁信息。', agents: SEEKER, schema: HOUSE, run: async (c, a) => ({ nearestSubway: (await liveHouse(c, a.houseId)).nearestSubway || '' }) }),
  def('check_listing_risk', { desc: '列出一套房源的风险信号和看房清单。不判定房源安全。', agents: SEEKER, schema: HOUSE, run: async (c, a) => {
    const h = await liveHouse(c, a.houseId);
    const p = await priceSuggestion(c, { city: h.city, district: h.district, rentType: h.rentType, monthlyRent: h.monthlyRent, excludeId: h._id });
    const flags = [];
    if (p.confident && p.vsMedianPct < -35) flags.push({ level: 'high', text: `租金比同类房源中位数低${-p.vsMedianPct}%，明显偏低要留意` });
    if (VERIFY_MISSING(h)) flags.push({ level: 'medium', text: '发布者没有上传合同或验真视频' });
    if (PAY_FIRST.test(h.description || '')) flags.push({ level: 'high', text: '描述里要求看房前付款' });
    if ((h.reportCount || 0) > 0) flags.push({ level: 'medium', text: `这套房有${h.reportCount}条未处理的举报` });
    if (h.expiryDate && remaining(h) < 30) flags.push({ level: 'medium', text: `剩余租期只有${remaining(h)}天` });
    return { flags, priceComparison: p, checklist: ['看房时核对原始租赁合同和本人身份证', '确认房东同意转租，最好有书面同意', '不要在看房前付定金或押金', '签转租协议并保留付款凭证'] };
  } }),
  def('list_favorites', { desc: '我的收藏。', agents: SEEKER, run: async (c) => { const f = await c.db.collection('favorites').where({ openid: c.openid, status: 'active' }).orderBy('createdAt', 'desc').limit(20).get(); const ids = f.data.map((x) => x.houseId); const items = ids.length ? (await c.db.collection('houses').where({ _id: c._.in(ids), status: 'approved' }).get()).data.map(brief) : []; return { total: items.length, items }; } }),
  def('list_my_interests', { desc: '我提交过意向的房源。', agents: SEEKER, run: async (c) => { const r = await c.db.collection('interests').where({ openid: c.openid }).orderBy('createdAt', 'desc').limit(10).get(); return { total: r.data.length, items: r.data.map((i) => ({ _id: i.houseId, title: i.houseTitle, monthlyRent: i.houseMonthlyRent, district: i.houseDistrict, city: i.houseCity, roomType: i.houseRoomType, image: i.houseMainImage, ownerViewed: i.status !== 'pending' })) }; } }),
  def('list_unlocked', { desc: '我已解锁联系方式的房源，不含联系方式本身。', agents: SEEKER, run: async (c) => { const r = await c.db.collection('unlocks').where({ openid: c.openid, unlockScene: 'contact' }).orderBy('createdAt', 'desc').limit(10).get(); return { total: r.data.length, items: r.data.map((u) => ({ _id: u.houseId, title: u.houseTitle, monthlyRent: u.houseMonthlyRent, city: u.houseCity, image: u.houseMainImage })) }; } }),
  def('browse_history', { desc: '我的浏览记录。', agents: SEEKER, run: async (c) => { const r = await c.db.collection('logs').where({ type: 'viewHouse', openid: c.openid }).orderBy('timestamp', 'desc').limit(30).get(); const ids = [...new Set(r.data.map((l) => l.houseId))].slice(0, 10); const items = ids.length ? (await c.db.collection('houses').where({ _id: c._.in(ids), status: 'approved' }).get()).data.map(brief) : []; return { total: items.length, items }; } }),
  def('list_viewings', { desc: '我的看房安排，包括作为找房人和房东两边。', agents: [...SEEKER, 'lister'], run: async (c) => { const active = c._.in(['requested', 'confirmed']); const [a, b] = await Promise.all([c.db.collection('viewings').where({ seekerOpenid: c.openid, status: active }).limit(20).get(), c.db.collection('viewings').where({ publisherOpenid: c.openid, status: active }).limit(20).get()]); return { list: [...a.data.map((v) => ({ ...v, role: 'seeker' })), ...b.data.map((v) => ({ ...v, role: 'publisher' }))].map((v) => ({ _id: v._id, houseId: v.houseId, houseTitle: v.houseTitle, slotAt: v.slotAt, status: v.status, role: v.role })) }; } }),
  def('list_saved_searches', { desc: '我的新房提醒订阅。', agents: SEEKER, run: async (c) => ({ list: (await c.db.collection('saved_searches').where({ openid: c.openid, active: true }).limit(20).get()).data.map((x) => ({ _id: x._id, name: x.name, filters: x.filters })) }) }),

  // ---- seeker writes ----
  def('add_favorite', { desc: '收藏房源。', agents: SEEKER, effect: 'write', schema: HOUSE, run: async (c, a) => {
    const h = await liveHouse(c, a.houseId);
    const prior = await c.db.collection('favorites').where({ openid: c.openid, houseId: a.houseId, status: 'active' }).limit(1).get();
    if (prior.data.length) return { houseId: a.houseId, alreadyFavorited: true };
    const now = new Date();
    await c.db.collection('favorites').add({ data: { _id: sha(`${c.idemKey}`), openid: c.openid, houseId: a.houseId, houseTitle: h.title, houseCity: h.city, houseDistrict: h.district, houseMonthlyRent: h.monthlyRent, houseMainImage: (h.houseImages || [])[0] || '', status: 'active', createdAt: now, updatedAt: now } }).catch((e) => { if (!isDup(e)) throw e; });
    await c.db.collection('houses').doc(a.houseId).update({ data: { favoriteCount: c._.inc(1) } });
    await c.db.collection('users').where({ openid: c.openid }).update({ data: { favoriteCount: c._.inc(1) } });
    return { houseId: a.houseId, alreadyFavorited: false };
  } }),
  def('remove_favorite', { desc: '取消收藏。', agents: SEEKER, effect: 'write', schema: HOUSE, run: async (c, a) => {
    const r = await c.db.collection('favorites').where({ openid: c.openid, houseId: a.houseId, status: 'active' }).update({ data: { status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() } });
    if (r.stats.updated) {
      await c.db.collection('houses').doc(a.houseId).update({ data: { favoriteCount: c._.inc(-1) } }).catch(() => {});
      await c.db.collection('users').where({ openid: c.openid }).update({ data: { favoriteCount: c._.inc(-1) } });
    }
    return { houseId: a.houseId, removed: !!r.stats.updated };
  } }),
  def('express_interest', { desc: '提交“我想租”，把我的联系方式留给房东，解锁后可见。', agents: SEEKER, effect: 'write', confirm: 'user', risk: 'shares_contact', schema: S({ houseId: ID, note: { type: 'string' } }, ['houseId']), summary: async (c, a) => `向「${(await getHouse(c, a.houseId)).title}」的发布者提交租房意向。对方解锁后可以看到你的联系方式。`, run: async (c, a) => {
    const h = await liveHouse(c, a.houseId);
    if (h.publisherOpenid === c.openid) fail(400, '不能对自己的房源表达意向');
    const { phone, wechat } = myContact(c);
    if (!phone && !wechat) fail(400, '请至少留一种联系方式');
    const prior = await c.db.collection('interests').where({ openid: c.openid, houseId: a.houseId }).limit(1).get();
    if (prior.data.length) fail(409, '你已经对这套房表达过意向了');
    const now = new Date();
    const id = sha(c.idemKey).slice(0, 32);
    const created = await addOnce(c.db, 'interests', id, { openid: c.openid, seekerNickName: c.user.nickName || '微信用户', seekerAvatar: c.user.avatarUrl || '', seekerPhone: phone, seekerWechat: wechat, houseId: a.houseId, houseTitle: h.title, houseCity: h.city, houseDistrict: h.district, houseMonthlyRent: h.monthlyRent, houseRoomType: h.roomType, houseMainImage: (h.houseImages || [])[0] || '', publisherOpenid: h.publisherOpenid, note: String(a.note || '').slice(0, 200), status: 'pending', via: 'agent', createdAt: now, updatedAt: now });
    if (created) {
      await c.db.collection('houses').doc(a.houseId).update({ data: { interestCount: c._.inc(1) } });
      await notify(c, h.publisherOpenid, { kind: 'new_interest', title: '有人想租你的房', body: `「${h.title}」收到一条新的租房意向`, payload: { houseId: a.houseId }, dedupeKey: `interest:${id}` });
    }
    return { interestId: id, houseId: a.houseId };
  } }),
  def('unlock_contact', { desc: '解锁房源发布者的联系方式。结果只通过卡片展示给本人。', agents: SEEKER, effect: 'write', confirm: 'user', risk: 'reveals_contact', schema: HOUSE, summary: async (c, a) => `查看「${(await getHouse(c, a.houseId)).title}」发布者的联系方式。每次查看都有记录。`, run: (c, a) => unlockContact(c, a.houseId) }),
  def('book_viewing', { desc: '向房东发起看房预约。', agents: SEEKER, effect: 'write', confirm: 'user', risk: 'contacts_third_party', schema: S({ houseId: ID, slotAt: ID, note: { type: 'string' } }, ['houseId', 'slotAt']), summary: async (c, a) => `预约「${(await getHouse(c, a.houseId)).title}」，时间 ${new Date(a.slotAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}。房东会收到通知。`, run: async (c, a) => {
    const h = await liveHouse(c, a.houseId);
    if (h.publisherOpenid === c.openid) fail(400, '不能预约自己的房源');
    const slot = new Date(a.slotAt);
    if (Number.isNaN(slot.getTime()) || slot.getTime() < Date.now()) fail(400, '看房时间需要是未来的时间');
    const prior = await c.db.collection('viewings').where({ houseId: a.houseId, seekerOpenid: c.openid, status: c._.in(['requested', 'confirmed']) }).limit(1).get();
    if (prior.data.length) fail(409, '你已经预约过这套房了');
    const id = sha(c.idemKey).slice(0, 32); const now = new Date();
    const created = await addOnce(c.db, 'viewings', id, { houseId: a.houseId, houseTitle: h.title, seekerOpenid: c.openid, publisherOpenid: h.publisherOpenid, slotAt: slot, note: String(a.note || '').slice(0, 200), status: 'requested', createdAt: now, updatedAt: now });
    if (created) await notify(c, h.publisherOpenid, { kind: 'viewing_requested', title: '有人预约看房', body: `「${h.title}」收到看房预约`, payload: { viewingId: id, houseId: a.houseId }, dedupeKey: `viewing:${id}:req` });
    return { viewingId: id, houseId: a.houseId, status: 'requested' };
  } }),
  def('cancel_viewing', { desc: '取消看房预约。', agents: SEEKER, effect: 'write', confirm: 'user', risk: 'contacts_third_party', schema: S({ viewingId: ID }, ['viewingId']), summary: async () => '取消这次看房预约，对方会收到通知。', run: async (c, a) => {
    const v = (await c.db.collection('viewings').doc(a.viewingId).get().catch(missing)).data;
    if (!v || (v.seekerOpenid !== c.openid && v.publisherOpenid !== c.openid)) fail(404, '预约不存在');
    await c.db.collection('viewings').doc(a.viewingId).update({ data: { status: 'cancelled', updatedAt: new Date() } });
    await notify(c, v.seekerOpenid === c.openid ? v.publisherOpenid : v.seekerOpenid, { kind: 'viewing_cancelled', title: '看房已取消', body: `「${v.houseTitle}」的看房已取消`, payload: { viewingId: a.viewingId }, dedupeKey: `viewing:${a.viewingId}:cancel` });
    return { viewingId: a.viewingId, status: 'cancelled' };
  } }),
  def('create_saved_search', { desc: '订阅条件，有新房时提醒。', agents: SEEKER, effect: 'write', schema: S({ name: { type: 'string' }, filters: FILTER_SCHEMA }, ['filters']), run: async (c, a) => { const id = sha(c.idemKey).slice(0, 32); await addOnce(c.db, 'saved_searches', id, { openid: c.openid, name: a.name || '', filters: pickFilters(a.filters), active: true, lastCheckedAt: new Date(), createdAt: new Date() }); return { savedSearchId: id, name: a.name }; } }),
  def('cancel_saved_search', { desc: '取消新房提醒订阅。', agents: SEEKER, effect: 'write', schema: S({ savedSearchId: ID }, ['savedSearchId']), run: async (c, a) => { const r = await c.db.collection('saved_searches').where({ _id: a.savedSearchId, openid: c.openid }).update({ data: { active: false } }); if (!r.stats.updated) fail(404, '订阅不存在'); return { savedSearchId: a.savedSearchId, cancelled: true }; } }),
  def('report_house', { desc: '举报房源，平台审核。', agents: SEEKER, effect: 'write', confirm: 'user', risk: 'affects_third_party', schema: S({ houseId: ID, reason: { type: 'string' } }, ['houseId', 'reason']), summary: async (c, a) => `举报「${(await getHouse(c, a.houseId)).title}」，原因：${a.reason}。`, run: async (c, a) => {
    const h = await getHouse(c, a.houseId);
    if (h.publisherOpenid === c.openid) fail(400, '不能举报自己的房源');
    const prior = await c.db.collection('reports').where({ houseId: a.houseId, reporterOpenid: c.openid, status: 'pending' }).limit(1).get();
    if (prior.data.length) return { houseId: a.houseId, duplicate: true };
    await addOnce(c.db, 'reports', sha(c.idemKey).slice(0, 32), { houseId: a.houseId, reporterOpenid: c.openid, reason: String(a.reason).slice(0, 100), description: '', images: [], status: 'pending', via: 'agent', createdAt: new Date() });
    const open = await c.db.collection('reports').where({ houseId: a.houseId, status: 'pending' }).field({ reporterOpenid: true }).limit(100).get();
    const n = new Set(open.data.map((r) => r.reporterOpenid)).size;
    const patch = { reportCount: n };
    if (n >= 3 && h.status === 'approved') { patch.status = 'pending'; patch.moderationHold = true; }
    await c.db.collection('houses').doc(a.houseId).update({ data: patch });
    return { houseId: a.houseId, suspended: !!patch.status };
  } }),

  // ---- lister reads ----
  def('estimate_savings', { desc: '比较直接退租损失和转租成本。纯计算，结果是估算。', agents: LISTER, schema: S({ monthlyRent: { type: 'number' }, deposit: { type: 'number' }, remainingMonths: { type: 'number' }, penalty: { type: 'number' } }, ['monthlyRent', 'remainingMonths']), run: async (c, a) => estimateSavings(a) }),
  def('suggest_price', { desc: '根据同区域同类在线房源给出价格参考，返回样本数。', agents: LISTER, schema: S({ city: ID, district: ID, rentType: ID, monthlyRent: { type: 'number' } }, ['city']), run: (c, a) => priceSuggestion(c, a) }),
  def('list_my_listings', { desc: '我发布的房源及状态。', agents: LISTER, run: async (c) => { const r = await c.db.collection('houses').where({ publisherOpenid: c.openid, deletedAt: c._.exists(false) }).orderBy('createdAt', 'desc').limit(10).get(); return { total: r.data.length, items: r.data.map((h) => ({ ...brief(h), rejectReason: h.rejectReason || '', viewCount: h.viewCount || 0, favoriteCount: h.favoriteCount || 0, interestCount: h.interestCount || 0 })) }; } }),
  def('diagnose_listing', { desc: '分析我的房源为什么没人问，给出按证据的改进项。', agents: LISTER, schema: HOUSE, run: async (c, a) => {
    const h = await owned(c, a.houseId);
    const issues = [];
    const imgs = (h.houseImages || []).length;
    if (imgs < 4) issues.push({ key: 'photos', text: `只有${imgs}张照片，建议至少4张，包含客厅、卧室、卫生间` });
    if (String(h.description || '').length < 30) issues.push({ key: 'description', text: '描述太短，建议写清转租原因、可入住时间和周边交通' });
    if (VERIFY_MISSING(h)) issues.push({ key: 'verify', text: '还没有做房源验真，上传合同或手势视频能提升信任' });
    if (!h.expiryDate) issues.push({ key: 'lease', text: '没有填写租约到期日，找房的人看不到剩余租期' });
    const p = await priceSuggestion(c, { city: h.city, district: h.district, rentType: h.rentType, monthlyRent: h.monthlyRent, excludeId: h._id });
    if (p.confident && p.vsMedianPct > 10) issues.push({ key: 'price', text: `租金比同类房源中位数高${p.vsMedianPct}%（样本${p.sampleSize}套）` });
    return { issues, price: p, status: h.status, views: h.viewCount || 0, favorites: h.favoriteCount || 0, interests: h.interestCount || 0 };
  } }),
  def('list_leads', { desc: '谁对我的房源有意向。不含联系方式。', agents: LISTER, schema: S({ houseId: ID }), run: async (c, a) => { const w = { publisherOpenid: c.openid }; if (a.houseId) w.houseId = a.houseId; const r = await c.db.collection('interests').where(w).orderBy('createdAt', 'desc').limit(10).get(); const t = await c.db.collection('interests').where(w).count(); return { total: t.total, items: r.data.map((i) => ({ interestId: i._id, seeker: i.seekerNickName, houseId: i.houseId, houseTitle: i.houseTitle, note: i.note, createdAt: i.createdAt })) }; } }),

  // ---- lister writes ----
  def('save_listing_draft', { desc: '保存房源草稿，不公开。', agents: LISTER, effect: 'write', schema: S({ draftId: ID, data: { type: 'object' } }, ['data']), run: async (c, a) => {
    const id = a.draftId || sha(c.idemKey).slice(0, 32);
    const cur = (await c.db.collection('house_drafts').doc(id).get().catch(missing)).data;
    if (cur && cur.openid !== c.openid) fail(403, '无权操作此草稿');
    const data = { ...(cur ? cur.data : {}), ...a.data };
    if (cur) await c.db.collection('house_drafts').doc(id).update({ data: { data: c._.set(clean(data)), updatedAt: new Date() } });
    else await addOnce(c.db, 'house_drafts', id, { openid: c.openid, data, status: 'open', source: 'agent', createdAt: new Date(), updatedAt: new Date() });
    return { draftId: id, data };
  } }),
  def('publish_listing', { desc: '把房源正式发布到平台。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'public_content', schema: S({ draftId: ID }, ['draftId']), summary: async (c, a) => { const d = (await c.db.collection('house_drafts').doc(a.draftId).get().catch(missing)).data; return `公开发布「${d?.data?.title || '房源'}」，月租 ${d?.data?.monthlyRent || '未填'} 元。发布后所有用户都能看到。`; }, run: (c, a) => publishDraft(c, a.draftId, c.idemKey) }),
  def('update_listing', { desc: '修改我的房源租金。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'public_content', schema: S({ houseId: ID, monthlyRent: { type: 'number' } }, ['houseId', 'monthlyRent']), summary: async (c, a) => { const h = await owned(c, a.houseId); return `修改「${h.title}」的月租：${h.monthlyRent} → ${a.monthlyRent} 元。`; }, run: async (c, a) => { const h = await owned(c, a.houseId); const rent = Number(a.monthlyRent); if (!Number.isInteger(rent) || rent <= 0 || rent > 200000) fail(400, '租金不正确'); await c.db.collection('houses').doc(a.houseId).update({ data: { monthlyRent: rent, updatedAt: new Date() } }); return { houseId: a.houseId, monthlyRent: rent, status: h.status }; } }),
  def('off_shelf_listing', { desc: '下架我的房源。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'public_content', schema: HOUSE, summary: async (c, a) => `下架「${(await owned(c, a.houseId)).title}」，下架后找房的人就看不到了，之后可以重新上架。`, run: async (c, a) => { const h = await owned(c, a.houseId); if (h.status === 'deleted') return { houseId: a.houseId, status: 'deleted' }; if (!['approved', 'pending'].includes(h.status)) fail(409, '当前状态不允许下架'); await c.db.collection('houses').doc(a.houseId).update({ data: { status: 'deleted', offShelfAt: new Date(), offShelfReason: '用户自行下架', updatedAt: new Date() } }); await c.db.collection('users').where({ openid: c.openid }).update({ data: { houseCount: c._.inc(-1) } }); return { houseId: a.houseId, status: 'deleted' }; } }),
  def('reshelf_listing', { desc: '重新上架我的房源。被驳回的房源会转入审核。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'public_content', schema: HOUSE, summary: async (c, a) => `重新上架「${(await owned(c, a.houseId)).title}」。`, run: async (c, a) => { const h = await owned(c, a.houseId); if (h.status === 'approved' || (h.status === 'pending' && !h.moderationHold)) return { houseId: a.houseId, status: h.status }; if (!['deleted', 'rejected'].includes(h.status)) fail(409, '当前状态不能重新上架'); const status = h.status === 'rejected' || h.moderationHold ? 'pending' : 'approved'; await c.db.collection('houses').doc(a.houseId).update({ data: { status, updatedAt: new Date() } }); await c.db.collection('users').where({ openid: c.openid }).update({ data: { houseCount: c._.inc(1) } }); return { houseId: a.houseId, status }; } }),
  def('delete_listing', { desc: '从我的发布列表中删除房源。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'destructive', schema: HOUSE, summary: async (c, a) => `删除「${(await owned(c, a.houseId)).title}」。删除后不再显示在你的列表里。`, run: async (c, a) => { const h = await owned(c, a.houseId); const counted = h.status !== 'deleted'; await c.db.collection('houses').doc(a.houseId).update({ data: { status: 'deleted', deletedAt: new Date(), updatedAt: new Date() } }); if (counted) await c.db.collection('users').where({ openid: c.openid }).update({ data: { houseCount: c._.inc(-1) } }); return { houseId: a.houseId }; } }),
  def('unlock_seeker', { desc: '查看某位意向租客的联系方式。结果只通过页面展示给本人。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'reveals_contact', schema: S({ interestId: ID }, ['interestId']), summary: async () => '查看这位意向租客的联系方式。每次查看都有记录。', run: async (c, a) => {
    const i = (await c.db.collection('interests').doc(a.interestId).get().catch(missing)).data;
    if (!i || i.publisherOpenid !== c.openid) fail(403, '只有房源发布者才能解锁意向者');
    const now = new Date();
    await addOnce(c.db, 'unlocks', `seeker_${c.openid}_${a.interestId}`, { openid: c.openid, seekerOpenid: i.openid, houseId: i.houseId, interestId: a.interestId, houseTitle: i.houseTitle, seekerNickName: i.seekerNickName, seekerAvatar: i.seekerAvatar, unlockScene: 'seeker', unlockMethod: 'free', via: 'agent', createdAt: now, lastUnlockTime: now, unlockCount: 1 });
    return { interestId: a.interestId, unlocked: true, seeker: i.seekerNickName };
  } }),
  def('respond_viewing', { desc: '房东接受或拒绝看房预约。', agents: LISTER, effect: 'write', confirm: 'user', risk: 'contacts_third_party', schema: S({ viewingId: ID, decision: { type: 'string', enum: ['confirm', 'decline'] } }, ['viewingId', 'decision']), summary: async (c, a) => `${a.decision === 'confirm' ? '接受' : '拒绝'}这次看房预约，对方会收到通知。`, run: async (c, a) => {
    const v = (await c.db.collection('viewings').doc(a.viewingId).get().catch(missing)).data;
    if (!v || v.publisherOpenid !== c.openid) fail(404, '预约不存在');
    const next = a.decision === 'confirm' ? 'confirmed' : 'declined';
    await c.db.collection('viewings').doc(a.viewingId).update({ data: { status: next, updatedAt: new Date() } });
    await notify(c, v.seekerOpenid, { kind: `viewing_${next}`, title: next === 'confirmed' ? '看房已确认' : '看房未被接受', body: `「${v.houseTitle}」`, payload: { viewingId: a.viewingId, houseId: v.houseId }, dedupeKey: `viewing:${a.viewingId}:${next}` });
    if (next === 'confirmed') {
      const due = new Date(new Date(v.slotAt).getTime() - 2 * 3600e3);
      for (const who of [v.seekerOpenid, v.publisherOpenid]) await addOnce(c.db, 'reminders', sha(`${a.viewingId}:${who}`).slice(0, 32), { openid: who, kind: 'viewing', title: '看房提醒', body: `两小时后看「${v.houseTitle}」`, houseId: v.houseId, dueAt: due, status: 'pending', createdAt: new Date() });
    }
    return { viewingId: a.viewingId, status: next };
  } }),
  def('start_sublet_watch', { desc: '开始定期跟进我的房源。', agents: LISTER, effect: 'write', schema: HOUSE, run: async (c, a) => { const h = await owned(c, a.houseId); return { houseId: a.houseId, title: h.title, watching: true }; } }),
  def('schedule_checkin', { desc: '排定下一次转租进度检查。房源下线、租约结束或次数到上限时停止。', agents: LISTER, effect: 'write', schema: S({ houseId: ID, cycle: { type: 'number' } }, ['houseId', 'cycle']), run: async (c, a) => {
    const h = await owned(c, a.houseId);
    if (h.status !== 'approved' || (h.expiryDate && remaining(h) <= 0) || a.cycle > 20) return { scheduled: false };
    const days = Number(process.env.AGENT_CHECKIN_DAYS || 3);
    const created = await addOnce(c.db, 'agent_wakeups', sha(`checkin:${a.houseId}:${a.cycle}`).slice(0, 32), { kind: 'sublet_checkin', status: 'pending', openid: c.openid, payload: { houseId: a.houseId, cycle: a.cycle }, runAt: new Date(Date.now() + days * 864e5), createdAt: new Date() });
    return { scheduled: true, created, cycle: a.cycle };
  } }),
  def('send_notification', { desc: '给用户发送一条站内通知。', agents: ['lister', 'seeker'], effect: 'write', schema: S({ title: ID, body: ID, dedupeKey: ID, payload: { type: 'object' } }, ['title', 'body']), run: async (c, a) => { await notify(c, c.openid, { kind: 'agent', ...a }); return { sent: true }; } }),
  def('set_reminder', { desc: '设置提醒，例如租约到期、交接日。', agents: ['lister', 'seeker', 'account'], effect: 'write', schema: S({ title: ID, dueAt: ID, houseId: ID }, ['title', 'dueAt']), run: async (c, a) => { const due = new Date(a.dueAt); if (Number.isNaN(due.getTime())) fail(400, '提醒时间不正确'); const id = sha(c.idemKey).slice(0, 32); await addOnce(c.db, 'reminders', id, { openid: c.openid, kind: 'custom', title: a.title, body: '', houseId: a.houseId || null, dueAt: due, status: 'pending', createdAt: new Date() }); return { reminderId: id, dueAt: due.toISOString(), title: a.title }; } }),
  def('list_reminders', { desc: '我的提醒。', agents: ['lister', 'seeker', 'account'], run: async (c) => ({ list: (await c.db.collection('reminders').where({ openid: c.openid, status: 'pending' }).orderBy('dueAt', 'asc').limit(20).get()).data.map((r) => ({ _id: r._id, title: r.title, dueAt: r.dueAt })) }) }),
  def('cancel_reminder', { desc: '取消提醒。', agents: ['lister', 'seeker', 'account'], effect: 'write', schema: S({ reminderId: ID }, ['reminderId']), run: async (c, a) => { const r = await c.db.collection('reminders').where({ _id: a.reminderId, openid: c.openid }).update({ data: { status: 'cancelled' } }); if (!r.stats.updated) fail(404, '提醒不存在'); return { reminderId: a.reminderId, cancelled: true }; } }),

  // ---- advisor ----
  def('search_knowledge', { desc: '检索转租规则、合同、防骗和平台规则知识库。', agents: ANY_ADVISOR, schema: S({ query: ID }, ['query']), run: async (c, a) => ({ passages: kb.search(a.query) }) }),

  // ---- account ----
  def('get_my_stats', { desc: '我的账号统计。', agents: ACCOUNT, run: async (c) => { const count = async (coll, w) => (await c.db.collection(coll).where(w).count()).total; return { myPublish: await count('houses', { publisherOpenid: c.openid, status: c._.in(['approved', 'pending']) }), interestedInMe: await count('interests', { publisherOpenid: c.openid }), myFavorite: await count('favorites', { openid: c.openid, status: 'active' }), myIntention: await count('interests', { openid: c.openid }) }; } }),
  def('has_contact_info', { desc: '检查用户是否保存过联系方式。', agents: [...ACCOUNT, 'seeker', 'lister'], run: async (c) => { const { phone, wechat } = myContact(c); return { hasContact: !!(phone || wechat) }; } }),
  def('list_notifications', { desc: '我的通知。', agents: ACCOUNT, run: async (c) => { const r = await c.db.collection('notifications').where({ openid: c.openid }).orderBy('createdAt', 'desc').limit(10).get(); const unread = (await c.db.collection('notifications').where({ openid: c.openid, readAt: null }).count()).total; return { unread, items: r.data.map((n) => ({ title: n.title, body: n.body, createdAt: n.createdAt })) }; } }),
  def('forget_memory', { desc: '清除代理对我的长期记忆。', agents: ACCOUNT, effect: 'write', confirm: 'user', risk: 'destructive', summary: async () => '清除鸭鸭记住的你的偏好和历史。', run: async (c) => { const r = await c.db.collection('agent_memory').where({ openid: c.openid }).remove(); return { cleared: r.stats.removed }; } }),
  def('request_human', { desc: '转人工客服。', agents: ACCOUNT, effect: 'write', schema: S({ reason: ID }), run: async (c, a) => { const id = sha(c.idemKey).slice(0, 32); await addOnce(c.db, 'agent_escalations', id, { missionId: c.mission._id, openid: c.openid, severity: 'normal', reason: a.reason || '用户请求人工', source: 'user', status: 'open', createdAt: new Date() }); return { escalationId: id }; } }),

  // ---- admin: every call also requires actorRole = admin ----
  def('admin_stats', { desc: '平台运营数据。', agents: OPS, adminOnly: true, run: async (c) => { const n = async (coll, w = {}) => (await c.db.collection(coll).where(w).count()).total; return { approved: await n('houses', { status: 'approved' }), pending: await n('houses', { status: 'pending' }), rejected: await n('houses', { status: 'rejected' }), users: await n('users'), openReports: await n('reports', { status: 'pending' }), interests: await n('interests'), unlocks: await n('unlocks') }; } }),
  def('admin_review_queue', { desc: '待审核房源。', agents: OPS, adminOnly: true, run: async (c) => { const r = await c.db.collection('houses').where({ status: 'pending' }).orderBy('createdAt', 'desc').limit(10).get(); const t = await c.db.collection('houses').where({ status: 'pending' }).count(); return { total: t.total, items: r.data.map((h) => ({ ...brief(h), reviewReasons: h.reviewReasons || [], reportCount: h.reportCount || 0 })) }; } }),
  def('admin_moderate_listing', { desc: '通过或驳回房源。', agents: OPS, adminOnly: true, effect: 'write', confirm: 'admin', risk: 'public_content', schema: S({ houseId: ID, status: { type: 'string', enum: ['approved', 'rejected'] }, rejectReason: ID }, ['houseId', 'status']), summary: async (c, a) => `${a.status === 'approved' ? '通过' : '驳回'}房源「${(await getHouse(c, a.houseId)).title}」${a.rejectReason ? `，原因：${a.rejectReason}` : ''}。`, run: async (c, a) => {
    const h = await getHouse(c, a.houseId);
    const patch = a.status === 'approved' ? { status: 'approved', approvedAt: new Date(), moderationHold: false, rejectReason: '', updatedAt: new Date() } : { status: 'rejected', moderationHold: true, rejectReason: a.rejectReason || '', updatedAt: new Date() };
    await c.db.collection('houses').doc(a.houseId).update({ data: patch });
    await notify(c, h.publisherOpenid, { kind: `listing_${a.status}`, title: a.status === 'approved' ? '房源已上线' : '房源未通过审核', body: a.rejectReason || `「${h.title}」`, payload: { houseId: a.houseId }, dedupeKey: `moderate:${c.idemKey}` });
    return { houseId: a.houseId, status: a.status };
  } }),
  def('admin_list_reports', { desc: '未处理的举报。', agents: OPS, adminOnly: true, run: async (c) => { const r = await c.db.collection('reports').where({ status: 'pending' }).orderBy('createdAt', 'desc').limit(10).get(); const t = await c.db.collection('reports').where({ status: 'pending' }).count(); return { total: t.total, items: r.data.map((x) => ({ _id: x._id, houseId: x.houseId, reason: x.reason })) }; } }),
  def('admin_agent_health', { desc: '代理运行状况：任务完成率、升级、成本。', agents: OPS, adminOnly: true, run: (c) => require('./metrics').reliability(c.db) }),
  def('admin_list_escalations', { desc: '待处理的人工升级。', agents: OPS, adminOnly: true, run: async (c) => ({ items: (await c.db.collection('agent_escalations').where({ status: 'open' }).orderBy('createdAt', 'desc').limit(10).get()).data.map((e) => ({ _id: e._id, severity: e.severity, reason: e.reason })) }) }),
];
const BY_NAME = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
const llmTools = (names) => names.map((n) => ({ name: n, description: BY_NAME[n].desc, input_schema: BY_NAME[n].schema }));
module.exports = { clean, TOOLS, BY_NAME, Biz, fail, llmTools, brief, roomLabel, sha, addOnce, missing, isDup, notify, searchHouses, shanghaiDate, remaining };
