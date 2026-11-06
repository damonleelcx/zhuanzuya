// Skills for people looking for a place. A skill is a declarative workflow: tool steps, independent checks,
// and a fact template that is always safe to send. Code decides the path; a model can only rewrite the wording.
const { money, houseCard, housesCard, remember, failReply, filtersFrom, describeFilters, hasHouse, objective, timeText, roomLabel } = require('./skills-common');

const REASON_NOISE = /举报|这套|这个|房源|第.{1,2}[套个]/g;
const listSkill = (tool, emptyText, title) => ({
  agent: 'seeker', objective: objective(title, '真实列表'), steps: [{ key: 'l', tool, args: () => ({}) }],
  reply: (c) => {
    const r = c.o.l;
    if (!r?.ok) return failReply(r, '查询');
    const i = r.data.items;
    if (!i.length) return { text: emptyText, expression: 'playful' };
    return { text: `${title}一共${r.data.total}套。`, expression: 'happy', cards: [housesCard(i)], state: remember(i, { focusHouseId: null }) };
  },
});

module.exports = {
  find_home: {
    agent: 'seeker', objective: objective('找到符合条件的在线房源', '返回匹配房源，或者说明放宽了哪些条件', '没有房源时如实告知，不编造'),
    useMemory: ['city', 'maxPrice', 'rentType'], learn: ['city', 'district', 'maxPrice', 'rentType'],
    required: [{ slot: 'city', ask: '你想在哪个城市找房？预算大概多少也可以一起告诉我。', expression: 'cute' }],
    steps: [{ key: 'search', tool: 'search_houses', args: (s) => ({ ...filtersFrom(s), limit: 5, page: s.page || 1 }) }],
    // Replan: nothing matched, so widen once rather than dead-ending.
    onStep: (key, c) => {
      if (key !== 'search' || !c.o.search?.ok || c.o.search.data.total > 0 || c.s._relaxed) return null;
      const notes = [];
      let relaxedMax;
      if (c.s.district) notes.push(`放宽到全${c.s.city}`);
      if (c.s.maxPrice) { relaxedMax = Math.round(c.s.maxPrice * 1.2); notes.push(`预算放宽到${money(relaxedMax)}`); }
      if (c.s.keyword) notes.push('去掉了关键词');
      if (!notes.length) return null;
      return { slots: { _relaxed: notes, _relaxedMax: relaxedMax }, steps: [{ key: 'search_relaxed', tool: 'search_houses' }] };
    },
    stepArgs: {
      search_relaxed: (s) => {
        const f = { ...filtersFrom(s), limit: 5 };
        if (s._relaxedMax) f.maxPrice = s._relaxedMax;
        delete f.district; delete f.keyword;
        return f;
      },
    },
    reply: (c) => {
      const r = c.o.search_relaxed?.ok ? c.o.search_relaxed : c.o.search;
      if (!r?.ok) return failReply(r, '搜索');
      const { items, total } = r.data;
      if (!items.length) return { text: `暂时没有符合“${describeFilters(c.s)}”的房源。要不要我帮你订阅，一有新房就提醒你？`, expression: 'cute', cards: [{ type: 'actions', items: ['有新房提醒我'] }], state: { lastFilters: filtersFrom(c.s) } };
      const prefix = c.o.search_relaxed?.ok ? `完全符合的没有，我${c.s._relaxed.join('、')}后找到` : '找到';
      const mem = c.s._fromMemory?.length ? `（按你之前说的${c.s._fromMemory.map((k) => c.s[k]).join('、')}）` : '';
      return { text: `${prefix}${total}套${mem}，先看这${items.length}套。想细看、比较或者预约，告诉我第几套就行。`, expression: 'happy', cards: [housesCard(items)], state: remember(items, { lastFilters: filtersFrom(c.s), page: r.data.page, focusHouseId: null }) };
    },
  },
  more_results: {
    agent: 'seeker', objective: objective('翻到下一页结果', '返回更多房源', '没有更多时如实告知'),
    prepare: (s, state) => ({ ...(state.lastFilters || {}), ...s, page: (state.page || 1) + 1 }),
    required: [{ slot: 'city', ask: '要继续看哪个城市的房？', expression: 'cute' }],
    steps: [{ key: 'search', tool: 'search_houses', args: (s) => ({ ...filtersFrom(s), limit: 5, page: s.page }) }],
    reply: (c) => {
      const r = c.o.search;
      if (!r?.ok) return failReply(r, '搜索');
      if (!r.data.items.length) return { text: '这些就是全部了。要不要换个条件，或者订阅新房提醒？', expression: 'cute' };
      return { text: `再给你${r.data.items.length}套。`, expression: 'happy', cards: [housesCard(r.data.items)], state: remember(r.data.items, { page: r.data.page, focusHouseId: null }) };
    },
  },
  house_detail: {
    agent: 'seeker', objective: objective('说明一套房源的详情', '返回真实字段', '房源不存在时告知'), required: [hasHouse],
    steps: [{ key: 'house', tool: 'get_house', args: (s) => ({ houseId: s.houseId }) }],
    reply: (c) => {
      const r = c.o.house;
      if (!r?.ok) return failReply(r, '查询');
      const h = r.data;
      return { text: `「${h.title}」：${h.city}${h.district}，${roomLabel(h.roomType)}，月租${money(h.monthlyRent)}，还能住${h.remainingDays}天${h.nearestSubway ? `，${h.nearestSubway}` : ''}。可以预约看房，也可以让我看看风险。`, expression: 'happy', cards: [housesCard([h])], state: { focusHouseId: h._id } };
    },
  },
  compare_houses: {
    agent: 'seeker', objective: objective('比较候选房源', '逐项比较真实字段', '候选不足时要求补充'),
    required: [{ slot: 'houseIds', ask: '要比较哪几套？先让我帮你找几套，或者告诉我“第一和第三套”。', expression: 'cute' }],
    steps: [{ key: 'cmp', tool: 'compare_houses', args: (s) => ({ houseIds: s.houseIds.slice(0, 4) }) }],
    reply: (c) => {
      const r = c.o.cmp;
      if (!r?.ok) return failReply(r, '比较');
      const { items, cheapestId, longestLeaseId } = r.data;
      const name = (i) => items.find((x) => x._id === i)?.title;
      return { text: `比了${items.length}套：最便宜的是「${name(cheapestId)}」，剩余租期最长的是「${name(longestLeaseId)}」。怎么选还看你更在意租金还是能住多久。`, expression: 'playful', cards: [{ type: 'compare', items: items.map(houseCard) }], state: { lastResults: items.map((x) => x._id) } };
    },
  },
  check_risk: {
    agent: 'seeker', objective: objective('列出风险信号', '列出基于数据的信号和清单', '不判定绝对安全'), required: [hasHouse],
    steps: [{ key: 'risk', tool: 'check_listing_risk', args: (s) => ({ houseId: s.houseId }) }, { key: 'kb', tool: 'search_knowledge', args: () => ({ query: '看房 防骗 定金' }), deps: [], optional: true }],
    reply: (c) => {
      const r = c.o.risk;
      if (!r?.ok) return failReply(r, '检查');
      const flags = r.data.flags;
      const high = flags.some((f) => f.level === 'high');
      return { text: flags.length ? `这套有${flags.length}个要留意的地方：${flags.map((f) => f.text).join('；')}。我没法判断它一定没问题，看房时请按清单核对。` : '暂时没发现明显的风险信号，但我没法保证交易一定没问题，看房时请按清单核对。', expression: high ? 'angry' : 'serious', cards: [{ type: 'checklist', title: '看房清单', items: r.data.checklist }] };
    },
  },
  add_favorite: {
    agent: 'seeker', objective: objective('收藏房源', '收藏记录存在', '房源不可用时告知'), required: [hasHouse],
    steps: [{ key: 'fav', tool: 'add_favorite', args: (s) => ({ houseId: s.houseId }) }],
    verify: [{ check: 'favorite', args: (c) => ({ houseId: c.s.houseId, present: true }), when: (c) => c.o.fav?.ok }],
    reply: (c) => (c.o.fav?.ok ? { text: c.o.fav.data.alreadyFavorited ? '这套之前就收藏过了。' : '收藏好了，随时能在“我的收藏”里找到。', expression: 'happy' } : failReply(c.o.fav, '收藏')),
  },
  remove_favorite: {
    agent: 'seeker', objective: objective('取消收藏', '收藏记录已取消', '房源无效时告知'), required: [hasHouse],
    steps: [{ key: 'unfav', tool: 'remove_favorite', args: (s) => ({ houseId: s.houseId }) }],
    verify: [{ check: 'favorite', args: (c) => ({ houseId: c.s.houseId, present: false }), when: (c) => c.o.unfav?.ok }],
    reply: (c) => (c.o.unfav?.ok ? { text: '已取消收藏。', expression: 'playful' } : failReply(c.o.unfav, '取消收藏')),
  },
  express_interest: {
    agent: 'seeker', objective: objective('向发布者提交意向', '意向记录存在', '用户拒绝或缺少联系方式时不提交', 'minutes'), required: [hasHouse],
    steps: [
      { key: 'contact', tool: 'has_contact_info', args: () => ({}) },
      { key: 'interest', tool: 'express_interest', args: (s) => ({ houseId: s.houseId, note: s.note }), when: (c) => c.o.contact?.data?.hasContact },
    ],
    verify: [{ check: 'interest', args: (c) => ({ houseId: c.s.houseId }), when: (c) => c.o.interest?.ok && !c.o.interest.skipped }],
    reply: (c) => {
      if (!c.o.contact?.data?.hasContact) return { text: '提交意向需要留一种联系方式，房东确认后才能看到。把手机号或微信号发我就行。', expression: 'cute', state: { pending: { intent: 'express_interest', slots: { houseId: c.s.houseId }, awaiting: 'contact' } } };
      if (!c.o.interest?.ok) return failReply(c.o.interest, '提交意向');
      return { text: '意向已经发给房东了。对方解锁后会联系你，也可以直接预约看房。看房前不要付定金。', expression: 'happy' };
    },
  },
  unlock_contact: {
    agent: 'seeker', objective: objective('让用户看到发布者联系方式', '解锁记录存在，卡片仅对本人展示', '房源下架或用户拒绝', 'minutes'), required: [hasHouse],
    steps: [{ key: 'unlock', tool: 'unlock_contact', args: (s) => ({ houseId: s.houseId }) }],
    verify: [{ check: 'unlock', args: (c) => ({ houseId: c.s.houseId }), when: (c) => c.o.unlock?.ok && !c.o.unlock.data.isOwner }],
    reply: (c) => (c.o.unlock?.ok ? { text: '联系方式已解锁，在下面的卡片里，只有你能看到。联系时记得先核对合同，看房前不要付定金。', expression: 'serious', cards: [{ type: 'contact', houseId: c.s.houseId }] } : failReply(c.o.unlock, '解锁')),
  },
  book_viewing: {
    agent: 'seeker', objective: objective('发起看房预约', '预约记录存在且房东收到通知', '时间无效或用户拒绝', 'minutes'),
    required: [hasHouse, { slot: 'when', ask: '想约什么时候看房？比如“明天下午3点”。', expression: 'cute' }],
    steps: [{ key: 'book', tool: 'book_viewing', args: (s) => ({ houseId: s.houseId, slotAt: s.when, note: s.note }) }],
    verify: [{ check: 'viewing', args: (c) => ({ houseId: c.s.houseId }), when: (c) => c.o.book?.ok }],
    reply: (c) => (c.o.book?.ok ? { text: '预约已发给房东，对方确认后我会通知你。看房时记得核对合同和对方身份。', expression: 'happy' } : failReply(c.o.book, '预约')),
  },
  cancel_viewing: {
    agent: 'seeker', objective: objective('取消看房', '预约已取消', '找不到预约', 'minutes'),
    steps: [{ key: 'list', tool: 'list_viewings', args: () => ({}) }, { key: 'cancel', tool: 'cancel_viewing', args: (s, c) => ({ viewingId: (c.o.list.data.list.find((v) => !s.houseId || v.houseId === s.houseId) || {})._id }), when: (c) => c.o.list?.data?.list?.length > 0 }],
    reply: (c) => {
      if (!c.o.list?.data?.list?.length) return { text: '你现在没有进行中的看房预约。', expression: 'playful' };
      return c.o.cancel?.ok ? { text: '预约已取消，对方也收到通知了。', expression: 'serious' } : failReply(c.o.cancel, '取消');
    },
  },
  list_viewings: {
    agent: 'seeker', objective: objective('看房安排', '真实列表'), steps: [{ key: 'l', tool: 'list_viewings', args: () => ({}) }],
    reply: (c) => {
      const l = c.o.l?.data?.list || [];
      const label = { requested: '等待确认', confirmed: '已确认' };
      return { text: l.length ? `你有${l.length}个看房安排：${l.map((v) => `「${v.houseTitle}」${timeText(v.slotAt)}（${label[v.status]}）`).join('；')}。` : '现在没有看房安排。', expression: 'playful' };
    },
  },
  create_alert: {
    agent: 'seeker', objective: objective('订阅新房提醒', '订阅记录存在', '缺少城市时询问'), prepare: (s, st) => ({ ...(st.lastFilters || {}), ...s }),
    required: [{ slot: 'city', ask: '订阅哪个城市的房源？可以带上预算和区域。', expression: 'cute' }],
    steps: [{ key: 'alert', tool: 'create_saved_search', args: (s) => ({ name: describeFilters(s), filters: filtersFrom(s) }) }],
    verify: [{ check: 'saved_search', args: (c) => ({ id: c.o.alert.data.savedSearchId }), when: (c) => c.o.alert?.ok }],
    reply: (c) => (c.o.alert?.ok ? { text: `订阅好了：${describeFilters(c.s)}。有新房我会发通知给你。`, expression: 'happy' } : failReply(c.o.alert, '订阅')),
  },
  list_alerts: {
    agent: 'seeker', objective: objective('列出订阅', '真实列表'), steps: [{ key: 'l', tool: 'list_saved_searches', args: () => ({}) }],
    reply: (c) => { const l = c.o.l?.data?.list || []; return { text: l.length ? `你有${l.length}个订阅：${l.map((x) => x.name).join('；')}。` : '你还没有订阅新房提醒。', expression: 'playful' }; },
  },
  cancel_alert: {
    agent: 'seeker', objective: objective('取消订阅', '订阅失效', '没有订阅'),
    steps: [{ key: 'l', tool: 'list_saved_searches', args: () => ({}) }, { key: 'c', tool: 'cancel_saved_search', args: (s, c) => ({ savedSearchId: c.o.l.data.list[0]._id }), when: (c) => c.o.l?.data?.list?.length > 0 }],
    reply: (c) => { if (!c.o.l?.data?.list?.length) return { text: '你没有进行中的订阅。', expression: 'playful' }; return c.o.c?.ok ? { text: '最近的一个订阅已取消。', expression: 'playful' } : failReply(c.o.c, '取消'); },
  },
  report_house: {
    agent: 'seeker', objective: objective('举报房源', '举报记录存在', '用户拒绝或缺少原因', 'minutes'),
    prepare: (s, st, text) => { const why = String(text).replace(REASON_NOISE, '').trim(); return { ...s, reason: s.reason || (why.length >= 2 ? why : undefined) }; },
    required: [hasHouse, { slot: 'reason', ask: '要举报的原因是什么？比如虚假房源、要求先付定金。', expression: 'serious' }],
    steps: [{ key: 'rep', tool: 'report_house', args: (s) => ({ houseId: s.houseId, reason: s.reason }) }],
    verify: [{ check: 'report', args: (c) => ({ houseId: c.s.houseId }), when: (c) => c.o.rep?.ok && !c.o.rep.data.duplicate }],
    reply: (c) => (c.o.rep?.ok ? { text: c.o.rep.data.duplicate ? '你已经举报过这套了，平台正在处理。' : '举报已提交，平台会核实处理。谢谢你帮大家把关。', expression: 'angry' } : failReply(c.o.rep, '举报')),
  },
  list_favorites: listSkill('list_favorites', '你还没有收藏房源。', '你的收藏'),
  list_interests: listSkill('list_my_interests', '你还没有提交过意向。', '你提交过意向的房源'),
  list_unlocked: listSkill('list_unlocked', '你还没有解锁过联系方式。', '你解锁过的房源'),
  browse_history: listSkill('browse_history', '还没有浏览记录。', '你最近看过的房源'),
  _houseCard: houseCard,
};
delete module.exports._houseCard;
