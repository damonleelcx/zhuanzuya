// Skills for people who need to get out of a lease: the reason the product exists.
const { LEGAL_CAVEAT, money, housesCard, link, failReply, objective, depositOf, roomLabel } = require('./skills-common');

function draftFrom(s) {
  const d = {};
  for (const k of ['title', 'city', 'district', 'address', 'monthlyRent', 'description', 'area', 'expiryDate', 'latitude', 'longitude']) if (s[k] !== undefined && s[k] !== null) d[k] = s[k];
  if (s.roomType) d.roomType = s.roomType;
  else if (s.bedrooms) d.roomType = `whole_${s.bedrooms}r${s.livingRooms || 0}l1b`;
  if (s.remainingMonths && !s.expiryDate) d.remainingDays = Math.round(s.remainingMonths * 30);
  if (s.images?.length) d.houseImages = s.images;
  if (!d.description && d.title && d.monthlyRent) d.description = `${d.title}，${roomLabel(d.roomType) || ''}，月租${d.monthlyRent}元。个人提前退租转租，欢迎看房。`;
  return d;
}
const LISTING_FIELDS = [
  { slot: 'city', ok: (d) => d.city, ask: '先告诉我房子在哪个城市、哪个区？' },
  { slot: 'title', ok: (d) => d.title, ask: '小区叫什么名字？' },
  { slot: 'address', ok: (d) => String(d.address || '').length >= 5, ask: '详细地址是什么？具体到路和弄就行，至少 5 个字。' },
  { slot: 'room', ok: (d) => d.roomType, ask: '是什么户型？比如“两室一厅”，或者“合租主卧”。' },
  { slot: 'monthlyRent', ok: (d) => d.monthlyRent, ask: '转租月租打算定多少？不确定的话可以先问我定价。' },
  { slot: 'lease', ok: (d) => d.expiryDate || d.remainingDays, ask: '租约还剩多久？比如“还剩8个月”，或者告诉我到期日期。' },
  { slot: 'images', ok: (d) => (d.houseImages || []).length >= 3, ask: '还差房源照片，需要 3 到 6 张。可以在这里点图片按钮发给我，也可以去发布页上传。' },
];
const nextMissing = (d) => LISTING_FIELDS.find((f) => !f.ok(d));
const mine = (ask, expression = 'cute') => ({ slot: 'myHouseId', ask, expression });

module.exports = {
  sublet_start: {
    agent: 'lister', objective: objective('帮提前退租的人制定转租方案', '给出步骤和可算的损失对比', '不保证押金能退'), legal: true, learn: ['city', 'district'],
    steps: [
      { key: 'kb', tool: 'search_knowledge', args: () => ({ query: '提前退租 押金 不退 转租 房东同意' }), deps: [] },
      { key: 'savings', tool: 'estimate_savings', args: (s) => ({ monthlyRent: s.monthlyRent, deposit: depositOf(s), remainingMonths: s.remainingMonths }), when: (c) => c.s.monthlyRent && c.s.remainingMonths, deps: [] },
      { key: 'price', tool: 'suggest_price', args: (s) => ({ city: s.city, district: s.district, rentType: s.rentType, monthlyRent: s.monthlyRent }), when: (c) => c.s.city, deps: [], optional: true },
    ],
    reply: (c) => {
      const lines = ['别急，押金未必要白白损失。', '第一步，先和房东确认能不能转租，留个书面记录。第二步，让我帮你定价和发布。第三步，看房、签转租协议、做好交接。'];
      const cards = [];
      const sv = c.o.savings?.ok && !c.o.savings.skipped ? c.o.savings.data : null;
      if (sv) {
        lines.push(sv.worthIt
          ? `按你说的算，直接走大约损失${money(sv.walkAway.total)}，转租大约只要${money(sv.sublet.total)}，估计能少亏${money(sv.saved)}。`
          : `按你说的算，直接走大约损失${money(sv.walkAway.total)}，转租的空置和让利成本大约${money(sv.sublet.total)}，反而多花${money(sv.savedAbs)}。这种情况可以优先和房东协商，或者把让利定低一点。`);
        cards.push({ type: 'savings', ...sv });
      }
      const pr = c.o.price?.ok && !c.o.price.skipped ? c.o.price.data : null;
      if (pr?.median) lines.push(`${c.s.district || c.s.city}同类房源月租中位数约${money(pr.median)}（样本${pr.sampleSize}套）。`);
      if (!sv) lines.push('告诉我月租和还剩几个月，我帮你算算能少亏多少。');
      lines.push(LEGAL_CAVEAT);
      return { text: lines.join('\n'), expression: 'serious', cards: [...cards, { type: 'actions', items: ['帮我发布房源', '转租协议应该写什么'] }], state: sv ? {} : { pending: { intent: 'estimate_savings', slots: {}, awaiting: 'rent_and_months' } } };
    },
  },
  estimate_savings: {
    agent: 'lister', objective: objective('算清退租和转租的差额', '给出标注假设的估算', '不当作保证'),
    required: [{ slot: 'monthlyRent', ask: '现在每个月房租多少？', expression: 'cute' }, { slot: 'remainingMonths', ask: '租约还剩几个月？', expression: 'cute' }],
    steps: [{ key: 'sv', tool: 'estimate_savings', args: (s) => ({ monthlyRent: s.monthlyRent, deposit: depositOf(s), remainingMonths: s.remainingMonths }) }],
    reply: (c) => {
      const r = c.o.sv;
      if (!r?.ok) return failReply(r, '计算');
      const d = r.data;
      const good = d.worthIt;
      return { text: `估算出来了：直接退租大约损失${money(d.walkAway.total)}${d.assumptions.depositAssumedOneMonth ? '（押金按一个月房租算）' : ''}；转租的成本大约${money(d.sublet.total)}（空置${d.assumptions.vacancyWeeks}周加让利${d.assumptions.discountPct}%）。${good ? `转租大约能少亏${money(d.saved)}。` : `转租反而可能多花${money(d.savedAbs)}，可以优先和房东协商。`}这是估算，要以房东同意和实际接手速度为准。`, expression: good ? 'surprised' : 'serious', cards: [{ type: 'savings', ...d }, { type: 'actions', items: ['帮我发布房源'] }] };
    },
  },
  price_advice: {
    agent: 'lister', objective: objective('给出定价参考', '价格参考带样本数', '样本不足时说明'), useMemory: ['city'],
    required: [{ slot: 'city', ask: '房子在哪个城市哪个区？', expression: 'cute' }],
    steps: [{ key: 'p', tool: 'suggest_price', args: (s) => ({ city: s.city, district: s.district, rentType: s.rentType, monthlyRent: s.monthlyRent }) }],
    reply: (c) => {
      const r = c.o.p;
      if (!r?.ok) return failReply(r, '定价');
      const d = r.data;
      if (!d.median) return { text: `${c.s.district || c.s.city}现在还没有可参考的同类房源，没法给靠谱的价格。建议参考其他租房平台的周边价格。`, expression: 'cute' };
      const scope = d.basis === 'district' ? c.s.district : c.s.city;
      const conf = d.confident ? '' : `样本只有${d.sampleSize}套，仅供粗略参考。`;
      const vs = d.vsMedianPct !== undefined ? `你说的${money(c.s.monthlyRent)}比中位数${d.vsMedianPct >= 0 ? `高${d.vsMedianPct}` : `低${-d.vsMedianPct}`}%。` : '';
      return { text: `${scope}同类房源月租中位数约${money(d.median)}（${money(d.low)}到${money(d.high)}，共${d.sampleSize}套）。想转得快，可以定在${money(d.suggestedRange[0])}到${money(d.suggestedRange[1])}。${vs}${conf}`, expression: 'happy' };
    },
  },
  publish_listing: {
    agent: 'lister', objective: objective('起草并发布房源', '用户确认后房源写入数据库，状态正确', '缺字段时询问，用户拒绝时不发布', 'minutes'),
    prepare: (s, st) => ({ ...s, draftId: s.draftId || st.draftId }),
    steps: [
      { key: 'draft', tool: 'save_listing_draft', args: (s) => ({ draftId: s.draftId, data: draftFrom(s) }) },
      { key: 'contact', tool: 'has_contact_info', args: () => ({}) },
      { key: 'publish', tool: 'publish_listing', args: (s, c) => ({ draftId: c.o.draft.data.draftId }), when: (c) => c.o.draft?.ok && !nextMissing(c.o.draft.data.data) && c.o.contact?.data?.hasContact },
    ],
    verify: [{ check: 'house_status', args: (c) => ({ houseId: c.o.publish.data.houseId, status: c.o.publish.data.status }), when: (c) => c.o.publish?.ok && !c.o.publish.skipped }],
    reply: (c) => {
      const draft = c.o.draft?.data;
      if (!c.o.draft?.ok) return failReply(c.o.draft, '保存草稿');
      const missing = nextMissing(draft.data);
      const url = `/pages/publish/publish?draftId=${draft.draftId}`;
      if (missing) return { text: missing.ask, expression: 'cute', cards: [link(missing.slot === 'images' ? '去发布页上传照片' : '去发布页填写', url)], state: { draftId: draft.draftId, pending: { intent: 'publish_listing', slots: { ...c.s, draftId: draft.draftId }, awaiting: missing.slot } } };
      if (!c.o.contact?.data?.hasContact) return { text: '发布前还要留一种联系方式，手机号或微信号都行。别人确认后才能看到。', expression: 'cute', state: { draftId: draft.draftId, pending: { intent: 'publish_listing', slots: { ...c.s, draftId: draft.draftId }, awaiting: 'contact' } } };
      if (!c.o.publish?.ok) return { ...failReply(c.o.publish, '发布'), state: { draftId: draft.draftId, pending: null } };
      const p = c.o.publish.data;
      if (p.status === 'approved') return { text: '发布成功，房源已经上线。要不要让我帮你定期盯着线索？', expression: 'happy', cards: [{ type: 'actions', items: ['帮我盯着房源进度'] }], state: { focusHouseId: p.houseId, draftId: null, pending: null, myHouseId: p.houseId } };
      return { text: `已提交审核，通过后自动上线。${p.reviewReasons?.length ? `需要人工看一下的地方：${p.reviewReasons.join('；')}。` : ''}`, expression: 'serious', state: { focusHouseId: p.houseId, draftId: null, pending: null, myHouseId: p.houseId } };
    },
  },
  edit_listing: {
    agent: 'lister', objective: objective('修改房源', '字段已更新', '用户拒绝', 'minutes'), required: [mine('要改哪一套？你的房源有好几套时，告诉我第几套。'), { slot: 'monthlyRent', ask: '要改成多少钱？目前我能帮你改租金，其他字段可以去发布页改。', expression: 'cute' }],
    steps: [{ key: 'upd', tool: 'update_listing', args: (s) => ({ houseId: s.myHouseId, monthlyRent: s.monthlyRent }) }],
    verify: [{ check: 'house_rent', args: (c) => ({ houseId: c.s.myHouseId, rent: c.s.monthlyRent }), when: (c) => c.o.upd?.ok }],
    reply: (c) => (c.o.upd?.ok ? { text: `改好了，月租现在是${money(c.s.monthlyRent)}。`, expression: 'happy' } : failReply(c.o.upd, '修改')),
  },
  off_shelf: { agent: 'lister', objective: objective('下架房源', '状态变为下架', '用户拒绝', 'minutes'), required: [mine('要下架哪一套？')], steps: [{ key: 'off', tool: 'off_shelf_listing', args: (s) => ({ houseId: s.myHouseId }) }], verify: [{ check: 'house_status', args: (c) => ({ houseId: c.s.myHouseId, status: 'deleted' }), when: (c) => c.o.off?.ok }], reply: (c) => (c.o.off?.ok ? { text: '已下架。以后想恢复，跟我说一声就能重新上架。', expression: 'serious' } : failReply(c.o.off, '下架')) },
  reshelf: { agent: 'lister', objective: objective('重新上架', '状态更新', '用户拒绝', 'minutes'), required: [mine('要上架哪一套？')], steps: [{ key: 'on', tool: 'reshelf_listing', args: (s) => ({ houseId: s.myHouseId }) }], reply: (c) => (c.o.on?.ok ? { text: c.o.on.data.status === 'approved' ? '已经重新上架了。' : '已提交审核，通过后自动上架。', expression: 'happy' } : failReply(c.o.on, '上架')) },
  delete_listing: { agent: 'lister', objective: objective('删除房源', '不再出现在列表', '用户拒绝', 'minutes'), required: [mine('要删除哪一套？', 'serious')], steps: [{ key: 'del', tool: 'delete_listing', args: (s) => ({ houseId: s.myHouseId }) }], reply: (c) => (c.o.del?.ok ? { text: '已删除。', expression: 'serious' } : failReply(c.o.del, '删除')) },
  my_listings: {
    agent: 'lister', objective: objective('列出我的房源', '真实列表'), steps: [{ key: 'm', tool: 'list_my_listings', args: () => ({}) }],
    reply: (c) => {
      const r = c.o.m;
      if (!r?.ok) return failReply(r, '查询');
      const i = r.data.items;
      if (!i.length) return { text: '你还没有发布房源。要提前退租的话，我可以帮你发一套。', expression: 'playful', cards: [{ type: 'actions', items: ['帮我发布房源'] }] };
      return { text: `你发布了${r.data.total}套房源。`, expression: 'happy', cards: [housesCard(i)], state: { myResults: i.map((x) => x._id), myHouseId: i.length === 1 ? i[0]._id : null } };
    },
  },
  diagnose_listing: {
    agent: 'lister', objective: objective('诊断房源', '基于数据的改进项', '没有房源时告知'), required: [mine('想看哪一套的情况？')],
    steps: [{ key: 'd', tool: 'diagnose_listing', args: (s) => ({ houseId: s.myHouseId }) }],
    reply: (c) => {
      const r = c.o.d;
      if (!r?.ok) return failReply(r, '诊断');
      const { issues, views, favorites, interests } = r.data;
      return { text: `目前${views}次浏览、${favorites}次收藏、${interests}条意向。${issues.length ? `可以改进：${issues.map((x) => x.text).join('；')}。` : '资料很完整，可以再等等，或者稍微调低租金。'}`, expression: issues.length ? 'serious' : 'happy' };
    },
  },
  list_leads: {
    agent: 'lister', objective: objective('列出意向', '不含联系方式的列表'), steps: [{ key: 'l', tool: 'list_leads', args: (s) => (s.myHouseId ? { houseId: s.myHouseId } : {}) }],
    reply: (c) => {
      const r = c.o.l;
      if (!r?.ok) return failReply(r, '查询');
      const i = r.data.items;
      if (!i.length) return { text: '还没有人提交意向。要不要让我看看房源怎么优化？', expression: 'cute' };
      return { text: `有${r.data.total}位租客想租：${i.slice(0, 5).map((x, n) => `${n + 1}. ${x.seeker}（${x.houseTitle}）`).join('；')}。想联系哪位，告诉我“解锁第几个”。`, expression: 'surprised', state: { lastLeads: i.map((x) => x.interestId) } };
    },
  },
  unlock_seeker: {
    agent: 'lister', objective: objective('查看意向租客联系方式', '解锁记录存在', '用户拒绝', 'minutes'), required: [{ slot: 'interestId', ask: '要解锁哪一位？先让我列出意向名单。', expression: 'cute' }],
    steps: [{ key: 'u', tool: 'unlock_seeker', args: (s) => ({ interestId: s.interestId }) }],
    reply: (c) => (c.o.u?.ok ? { text: `已解锁${c.o.u.data.seeker}，在“对我感兴趣”页面可以看到联系方式。`, expression: 'happy', cards: [link('查看联系方式', '/pages/intention/intention')] } : failReply(c.o.u, '解锁')),
  },
  respond_viewing: {
    agent: 'lister', objective: objective('房东回复看房预约', '预约状态更新', '没有待处理预约', 'minutes'),
    prepare: (s, st, text) => ({ ...s, decision: /拒绝|婉拒/.test(text) ? 'decline' : 'confirm' }),
    steps: [{ key: 'list', tool: 'list_viewings', args: () => ({}) }, { key: 'answer', tool: 'respond_viewing', args: (s, c) => ({ viewingId: c.o.list.data.list.find((v) => v.role === 'publisher' && v.status === 'requested')?._id, decision: s.decision }), when: (c) => c.o.list?.data?.list?.some((v) => v.role === 'publisher' && v.status === 'requested') }],
    reply: (c) => {
      if (!c.o.list?.data?.list?.some((v) => v.role === 'publisher' && v.status === 'requested')) return { text: '现在没有等你回复的看房预约。', expression: 'playful' };
      return c.o.answer?.ok ? { text: c.s.decision === 'confirm' ? '已接受，对方收到通知了，看房前两小时我会提醒你们。' : '已回复对方。', expression: 'happy' } : failReply(c.o.answer, '回复');
    },
  },
  sublet_watch: {
    agent: 'lister', objective: objective('长期跟进一套房源', '定期检查已排期，直到房源下架或租约结束', '房源不存在', 'weeks'), required: [mine('要跟进哪一套？')],
    steps: [{ key: 'w', tool: 'start_sublet_watch', args: (s) => ({ houseId: s.myHouseId }) }, { key: 'next', tool: 'schedule_checkin', args: (s) => ({ houseId: s.myHouseId, cycle: 1 }) }],
    verify: [{ check: 'wakeup', args: (c) => ({ houseId: c.s.myHouseId, cycle: 1 }), when: (c) => c.o.next?.ok && c.o.next.data.scheduled }],
    reply: (c) => {
      if (!c.o.w?.ok) return failReply(c.o.w, '设置');
      if (!c.o.next?.data?.scheduled) return { text: '这套房现在不在线，上线后才能开始跟进。', expression: 'cute' };
      return { text: `好的，我会定期帮你看「${c.o.w.data.title}」的线索和数据，有情况就通知你。帮你转租，没问题鸭！`, expression: 'happy' };
    },
  },
  // Runs from a timer, not from a user message: no reply is composed, the result is a notification.
  sublet_checkin: {
    agent: 'lister', objective: objective('定期检查转租进度并通知', '通知已发，已排下一次', '房源下线则停止', 'weeks'), background: true,
    steps: [
      { key: 'check', tool: 'diagnose_listing', args: (s) => ({ houseId: s.houseId }) },
      { key: 'leads', tool: 'list_leads', args: (s) => ({ houseId: s.houseId }) },
      { key: 'tell', tool: 'send_notification', args: (s, c) => ({ title: '转租进度', body: `${c.o.check.data.views}次浏览，${c.o.leads.data.total}条意向。${c.o.check.data.issues[0]?.text || ''}`, dedupeKey: `checkin:${s.houseId}:${s.cycle}`, payload: { houseId: s.houseId } }), when: (c) => c.o.check?.ok && c.o.leads?.ok && c.o.check.data.status === 'approved' },
      { key: 'next', tool: 'schedule_checkin', args: (s) => ({ houseId: s.houseId, cycle: s.cycle + 1 }), when: (c) => c.o.check?.ok },
    ],
    reply: () => null,
  },
  _draftFrom: draftFrom,
  _nextMissing: nextMissing,
};
const helpers = { draftFrom, nextMissing };
delete module.exports._draftFrom; delete module.exports._nextMissing;
Object.defineProperty(module.exports, '__helpers', { value: helpers, enumerable: false });
