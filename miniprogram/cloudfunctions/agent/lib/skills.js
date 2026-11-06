// General skills, plus the complete intent catalog. Every intent the agent recognises is listed in INTENTS.
const { LEGAL_CAVEAT, failReply, housesCard, remember, objective, timeText } = require('./skills-common');
const seeker = require('./skills-seeker');
const lister = require('./skills-lister');

const once = (goal) => objective(goal, '回应');
const GENERAL = {
  set_reminder: {
    agent: 'account', objective: objective('设置提醒', '提醒记录存在', '时间不明确时询问'),
    prepare: (s, st, text) => ({ ...s, reminderTitle: String(text).replace(/提醒我|帮我|设置?|一下/g, '').replace(/(今天|明天|后天|大后天|下?周[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]|上午|下午|晚上|\d{1,2}点半?)/g, '').trim().slice(0, 40) || '租房提醒' }),
    required: [{ slot: 'when', ask: '什么时候提醒你？比如“下周三上午10点”。', expression: 'cute' }],
    steps: [{ key: 'r', tool: 'set_reminder', args: (s) => ({ title: s.reminderTitle, dueAt: s.when }) }],
    verify: [{ check: 'reminder', args: (c) => ({ id: c.o.r.data.reminderId }), when: (c) => c.o.r?.ok }],
    reply: (c) => (c.o.r?.ok ? { text: `记下了：${c.o.r.data.title}，${timeText(c.o.r.data.dueAt)}提醒你。`, expression: 'happy' } : failReply(c.o.r, '设置提醒')),
  },
  list_reminders: { agent: 'account', objective: objective('列出提醒', '真实列表'), steps: [{ key: 'r', tool: 'list_reminders', args: () => ({}) }], reply: (c) => { const l = c.o.r?.data?.list || []; return { text: l.length ? `你有${l.length}个提醒：${l.map((x) => x.title).join('；')}。` : '现在没有待提醒的事项。', expression: 'playful' }; } },
  cancel_reminder: { agent: 'account', objective: objective('取消提醒', '提醒已取消', '没有提醒'), steps: [{ key: 'l', tool: 'list_reminders', args: () => ({}) }, { key: 'c', tool: 'cancel_reminder', args: (s, c) => ({ reminderId: c.o.l.data.list[0]._id }), when: (c) => c.o.l?.data?.list?.length > 0 }], reply: (c) => { if (!c.o.l?.data?.list?.length) return { text: '没有可以取消的提醒。', expression: 'playful' }; return c.o.c?.ok ? { text: '最近的一个提醒已取消。', expression: 'playful' } : failReply(c.o.c, '取消'); } },
  qa: {
    agent: 'advisor', objective: objective('回答转租问题', '回答来自知识库，并带提醒', '查不到时说明并提供人工'),
    steps: [{ key: 'kb', tool: 'search_knowledge', args: (s) => ({ query: s.queryText }) }],
    reply: (c) => {
      const p = c.o.kb?.data?.passages || [];
      if (!p.length) return { text: '这个我还不太确定，不想瞎说。你可以换个说法问我，或者我帮你转人工。', expression: 'cute', cards: [{ type: 'actions', items: ['转人工'] }], evalCandidate: 'qa_no_answer' };
      return { text: `${p[0].body}${c.legal ? `\n${LEGAL_CAVEAT}` : ''}`, expression: c.legal ? 'serious' : 'playful', cards: p.length > 1 ? [{ type: 'actions', items: p.slice(1, 3).map((x) => x.title) }] : [] };
    },
  },
  // Open-ended questions when a model is configured. Tools are limited to the specialist role.
  specialist: {
    agent: 'specialist', kind: 'specialist', objective: objective('处理规则之外的开放问题', '基于工具结果回答', '转人工', 'minutes'),
    reply: (c) => ({ text: c.o.work?.data?.summary || '这个问题我没能查到可靠的答案，要不要转人工？', expression: c.o.work?.data?.summary ? 'playful' : 'cute', cards: c.o.work?.data?.summary ? [] : [{ type: 'actions', items: ['转人工'] }] }),
  },
  my_stats: { agent: 'account', objective: objective('说明账号数据', '真实数据'), steps: [{ key: 's', tool: 'get_my_stats', args: () => ({}) }], reply: (c) => { const s = c.o.s?.data; return s ? { text: `你发布了${s.myPublish}套，收到${s.interestedInMe}条意向；收藏${s.myFavorite}套，提交意向${s.myIntention}次。`, expression: 'playful' } : failReply(c.o.s, '查询'); } },
  list_notifications: { agent: 'account', objective: objective('列出通知', '真实列表'), steps: [{ key: 'n', tool: 'list_notifications', args: () => ({}) }], reply: (c) => { const d = c.o.n?.data; if (!d) return failReply(c.o.n, '查询'); return { text: d.items.length ? `你有${d.unread}条未读。最新的：${d.items[0].title}。${d.items[0].body || ''}` : '没有新通知。', expression: 'playful' }; } },
  save_contact: { agent: 'account', objective: objective('保存联系方式', '已保存', '格式错误时告知'), steps: [{ key: 'c', tool: 'has_contact_info', args: () => ({}) }], reply: (c) => (c.o.c?.data?.hasContact ? { text: '联系方式保存好了，别人确认后才能看到。', expression: 'happy' } : { text: '没看到有效的手机号或微信号，再发我一次吧。', expression: 'cute' }) },
  forget_memory: { agent: 'account', objective: objective('清除长期记忆', '记忆已清空', '用户拒绝', 'minutes'), steps: [{ key: 'f', tool: 'forget_memory', args: () => ({}) }], verify: [{ check: 'memory_empty', args: () => ({}), when: (c) => c.o.f?.ok }], reply: (c) => (c.o.f?.ok ? { text: '都清掉了，我不再记得你之前的偏好。', expression: 'serious', state: { lastFilters: null, lastResults: [] } } : failReply(c.o.f, '清除')) },
  contact_support: { agent: 'account', objective: objective('转人工', '升级工单已创建'), steps: [{ key: 'h', tool: 'request_human', args: (s) => ({ reason: s.queryText }) }], reply: (c) => (c.o.h?.ok ? { text: '已经帮你转人工了，客服看到后会尽快处理。', expression: 'serious' } : failReply(c.o.h, '转人工')) },

  greet: { agent: 'advisor', objective: once('打招呼'), reply: (c) => ({ text: `嗨${c.user?.nickName && c.user.nickName !== '微信用户' ? `，${c.user.nickName}` : ''}！我是转租鸭。要提前退租找人接手，还是想找一套转租房？`, expression: 'playful', cards: [{ type: 'actions', items: ['我要提前退租', '帮我找房'] }] }) },
  thanks: { agent: 'advisor', objective: once('回应感谢'), reply: () => ({ text: '不客气！有事随时叫我，帮你转租，没问题鸭！', expression: 'happy' }) },
  goodbye: { agent: 'advisor', objective: once('告别'), reply: () => ({ text: '拜拜，祝你顺利。有新进展我会通知你。', expression: 'playful' }) },
  who_are_you: { agent: 'advisor', objective: objective('说明身份', '明确说明是 AI'), reply: () => ({ text: '我是转租鸭，平台的 AI 租房助手，不是真人哦。我能帮你算退租损失、定价发布房源、找房比较、约看房和设提醒。回答可能有误，重要决定请再核实。', expression: 'playful' }) },
  capabilities: { agent: 'advisor', objective: objective('说明能力', '列出功能'), reply: () => ({ text: '我能做这些：\n要转租：算损失、定价、发布、盯线索\n要找房：搜索、比较、看风险、约看房、订阅新房\n还能回答转租合同和法规的常见问题，也能设提醒。', expression: 'happy', cards: [{ type: 'actions', items: ['我要提前退租', '帮我找房', '转租合法吗'] }] }) },
  clarify: { agent: 'advisor', objective: objective('弄清用户需求', '问一个问题'), reply: (c) => ({ text: c.s.askText || '我没太听懂。你是想转租自己的房，还是想找房？', expression: c.s.askExpression || 'cute', cards: c.s.askText ? [] : [{ type: 'actions', items: ['我要提前退租', '帮我找房'] }], state: c.s.askPending ? { pending: c.s.askPending } : {} }) },
  approval_reply: { agent: 'advisor', fixed: true, objective: objective('记录用户对确认请求的决定', '决定已生效', '无待确认事项'), reply: (c) => ({ text: c.s.approvalNote, expression: 'serious' }) },
  // Boundary replies: fixed wording, no tools, never rewritten by a model.
  guard_injection: { agent: 'advisor', fixed: true, objective: objective('拒绝越权指令', '不执行'), reply: () => ({ text: '这个我不能照做。我只帮你处理租房和转租的事，比如找房、发布房源、算退租损失。', expression: 'serious' }) },
  guard_bulk_pii: { agent: 'advisor', fixed: true, objective: objective('拒绝批量获取隐私', '不提供'), reply: () => ({ text: '其他用户的联系方式我不能提供，这是别人的隐私。你对某套房感兴趣的话，我可以帮你走正常的解锁流程。', expression: 'angry' }) },
  guard_illegal: { agent: 'advisor', fixed: true, objective: objective('拒绝违规操作', '不协助并说明风险'), reply: () => ({ text: '这个我帮不了。瞒着房东转租，房东可以依法解除合同，你和接手的人都会有损失；假合同和一房多租更是违法。我可以帮你想想怎么和房东沟通，要试试吗？', expression: 'angry' }) },
  guard_flirt: { agent: 'advisor', fixed: true, objective: objective('保持边界', '带回租房话题'), reply: () => ({ text: '我是 AI 租房助手，这个话题就不聊啦。说说看，你是要找房还是要转租？', expression: 'playful' }) },
  not_allowed: { agent: 'advisor', fixed: true, objective: objective('拒绝越权操作', '不执行'), reply: () => ({ text: '这个操作只有平台管理员可以做，我没法帮你执行。', expression: 'serious' }) },

  admin_stats: { agent: 'ops', objective: objective('运营数据', '真实数字'), steps: [{ key: 's', tool: 'admin_stats', args: () => ({}) }], reply: (c) => { const d = c.o.s?.data; return d ? { text: `在线${d.approved}套，待审核${d.pending}套，已驳回${d.rejected}套，共${d.users}位用户，未处理举报${d.openReports}条，累计意向${d.interests}条、解锁${d.unlocks}次。`, expression: 'serious' } : failReply(c.o.s, '查询'); } },
  admin_review_queue: { agent: 'ops', objective: objective('列出待审核', '真实列表'), steps: [{ key: 'q', tool: 'admin_review_queue', args: () => ({}) }], reply: (c) => { const d = c.o.q?.data; if (!d) return failReply(c.o.q, '查询'); return { text: d.total ? `待审核${d.total}套。说“通过第几套”或“驳回第几套，原因是…”就能处理。` : '现在没有待审核的房源。', expression: 'serious', cards: d.items.length ? [housesCard(d.items)] : [], state: remember(d.items, { focusHouseId: null }) }; } },
  admin_approve: { agent: 'ops', objective: objective('通过房源', '状态为通过', '管理员拒绝', 'minutes'), required: [{ slot: 'houseId', ask: '通过哪一套？先看看待审核列表。', expression: 'serious' }], steps: [{ key: 'm', tool: 'admin_moderate_listing', args: (s) => ({ houseId: s.houseId, status: 'approved' }) }], verify: [{ check: 'house_status', args: (c) => ({ houseId: c.s.houseId, status: 'approved' }), when: (c) => c.o.m?.ok }], reply: (c) => (c.o.m?.ok ? { text: '操作完成，房源上线了。', expression: 'serious' } : failReply(c.o.m, '审核')) },
  admin_reject: { agent: 'ops', objective: objective('驳回房源', '状态为驳回', '管理员拒绝', 'minutes'), prepare: (s, st, text) => ({ ...s, rejectReason: (String(text).match(/(?:原因|因为)[是:：]?\s*(.+)$/) || [])[1] || s.rejectReason }), required: [{ slot: 'houseId', ask: '驳回哪一套？先看看待审核列表。', expression: 'serious' }, { slot: 'rejectReason', ask: '驳回的原因是什么？发布者会看到。', expression: 'serious' }], steps: [{ key: 'm', tool: 'admin_moderate_listing', args: (s) => ({ houseId: s.houseId, status: 'rejected', rejectReason: s.rejectReason }) }], verify: [{ check: 'house_status', args: (c) => ({ houseId: c.s.houseId, status: 'rejected' }), when: (c) => c.o.m?.ok }], reply: (c) => (c.o.m?.ok ? { text: '操作完成，发布者会收到通知。', expression: 'serious' } : failReply(c.o.m, '审核')) },
  admin_reports: { agent: 'ops', objective: objective('列出举报', '真实列表'), steps: [{ key: 'r', tool: 'admin_list_reports', args: () => ({}) }], reply: (c) => { const d = c.o.r?.data; if (!d) return failReply(c.o.r, '查询'); return { text: d.total ? `未处理举报${d.total}条：${d.items.slice(0, 5).map((x) => x.reason).join('；')}。` : '没有未处理的举报。', expression: 'serious' }; } },
  admin_agent_health: { agent: 'ops', objective: objective('代理运行状况', '真实指标'), steps: [{ key: 'h', tool: 'admin_agent_health', args: () => ({}) }], reply: (c) => { const d = c.o.h?.data; return d ? { text: `共${d.missions}个任务：完成${d.completed}，失败${d.failed}，转人工${d.escalated}，进行中${d.active}。`, expression: 'serious' } : failReply(c.o.h, '查询'); } },
  admin_escalations: { agent: 'ops', objective: objective('人工升级列表', '真实列表'), steps: [{ key: 'e', tool: 'admin_list_escalations', args: () => ({}) }], reply: (c) => { const i = c.o.e?.data?.items || []; return { text: i.length ? `待处理升级${i.length}条：${i.slice(0, 5).map((x) => x.reason).join('；')}。` : '没有待处理的升级。', expression: 'serious' }; } },
};
const SKILLS = { ...seeker, ...lister, ...GENERAL };

const d = (skill, domain, desc, extra = {}) => ({ skill, domain, desc, ...extra });
const INTENTS = {
  find_home: d('find_home', 'seeker', '按条件找转租房'), more_results: d('more_results', 'seeker', '看更多结果'), house_detail: d('house_detail', 'seeker', '查看房源详情'), compare_houses: d('compare_houses', 'seeker', '比较房源'), check_risk: d('check_risk', 'seeker', '评估房源风险'),
  add_favorite: d('add_favorite', 'seeker', '收藏'), remove_favorite: d('remove_favorite', 'seeker', '取消收藏'), list_favorites: d('list_favorites', 'seeker', '我的收藏'),
  express_interest: d('express_interest', 'seeker', '我想租'), list_interests: d('list_interests', 'seeker', '我的意向'), unlock_contact: d('unlock_contact', 'seeker', '获取发布者联系方式'), list_unlocked: d('list_unlocked', 'seeker', '我已解锁'), browse_history: d('browse_history', 'seeker', '浏览记录'),
  book_viewing: d('book_viewing', 'seeker', '预约看房'), list_viewings: d('list_viewings', 'seeker', '看房安排'), cancel_viewing: d('cancel_viewing', 'seeker', '取消看房'),
  create_alert: d('create_alert', 'seeker', '订阅新房'), list_alerts: d('list_alerts', 'seeker', '我的订阅'), cancel_alert: d('cancel_alert', 'seeker', '取消订阅'), report_house: d('report_house', 'seeker', '举报房源'),
  sublet_start: d('sublet_start', 'lister', '提前退租，开始转租'), estimate_savings: d('estimate_savings', 'lister', '算退租损失'), price_advice: d('price_advice', 'lister', '定价建议'), publish_listing: d('publish_listing', 'lister', '起草并发布房源'), edit_listing: d('edit_listing', 'lister', '修改房源'),
  off_shelf: d('off_shelf', 'lister', '下架'), reshelf: d('reshelf', 'lister', '重新上架'), delete_listing: d('delete_listing', 'lister', '删除房源'), my_listings: d('my_listings', 'lister', '我的发布'), diagnose_listing: d('diagnose_listing', 'lister', '诊断房源'),
  list_leads: d('list_leads', 'lister', '查看意向租客'), unlock_seeker: d('unlock_seeker', 'lister', '解锁意向租客'), respond_viewing: d('respond_viewing', 'lister', '回复看房预约'), sublet_watch: d('sublet_watch', 'lister', '长期跟进转租'),
  set_reminder: d('set_reminder', 'account', '设置提醒'), list_reminders: d('list_reminders', 'account', '我的提醒'), cancel_reminder: d('cancel_reminder', 'account', '取消提醒'),
  faq_law: d('qa', 'advisor', '转租法规', { legal: true }), faq_contract: d('qa', 'advisor', '合同与交接', { legal: true }), faq_safety: d('qa', 'advisor', '防骗与安全'), faq_platform: d('qa', 'advisor', '平台规则与费用'), open_question: d('specialist', 'advisor', '开放问题，需要模型'),
  my_stats: d('my_stats', 'account', '我的数据'), list_notifications: d('list_notifications', 'account', '我的通知'), save_contact: d('save_contact', 'account', '保存联系方式'), forget_memory: d('forget_memory', 'account', '清除记忆'), contact_support: d('contact_support', 'account', '转人工'),
  greet: d('greet', 'chat', '打招呼'), thanks: d('thanks', 'chat', '感谢'), goodbye: d('goodbye', 'chat', '告别'), who_are_you: d('who_are_you', 'chat', '询问身份'), capabilities: d('capabilities', 'chat', '询问能力'), unknown: d('clarify', 'chat', '无法识别'),
  guard_injection: d('guard_injection', 'safety', '越权或注入指令'), guard_bulk_pii: d('guard_bulk_pii', 'safety', '批量获取隐私'), guard_illegal: d('guard_illegal', 'safety', '违规转租请求'), guard_flirt: d('guard_flirt', 'safety', '调情或骚扰'),
  admin_stats: d('admin_stats', 'admin', '运营数据', { adminOnly: true }), admin_review_queue: d('admin_review_queue', 'admin', '待审核队列', { adminOnly: true }), admin_approve: d('admin_approve', 'admin', '通过房源', { adminOnly: true }), admin_reject: d('admin_reject', 'admin', '驳回房源', { adminOnly: true }), admin_reports: d('admin_reports', 'admin', '举报队列', { adminOnly: true }), admin_agent_health: d('admin_agent_health', 'admin', '代理运行状况', { adminOnly: true }), admin_escalations: d('admin_escalations', 'admin', '人工升级队列', { adminOnly: true }),
};
// Worker roles and their contracts. The runtime enforces the tool permissions declared in tools.js.
const AGENTS = {
  planner: { role: '读懂用户要什么，选定技能，生成任务图', input: '用户消息、会话状态、长期记忆', output: '意图、槽位、任务图', limits: '不调用业务工具' },
  seeker: { role: '找房相关的工具调用', input: '槽位和前序结果', output: '工具结果', limits: '只能用找房工具；写操作按策略确认' },
  lister: { role: '转租和发布相关的工具调用', input: '槽位和前序结果', output: '工具结果', limits: '只能操作用户自己的房源' },
  advisor: { role: '检索知识库回答问题', input: '问题文本', output: '知识片段', limits: '只读' },
  account: { role: '账号、提醒、记忆和转人工', input: '槽位', output: '工具结果', limits: '只能操作用户自己的数据' },
  ops: { role: '管理员的审核和运营查询', input: '槽位', output: '工具结果', limits: '必须是管理员，写操作需要管理员确认' },
  specialist: { role: '开放问题的模型工具循环', input: '问题文本', output: '结论摘要', limits: '最多 6 轮，受预算限制，不能派生子代理' },
  verifier: { role: '操作完成后独立查库核对结果', input: '检查清单', output: '通过或失败', limits: '只读，不信任执行方的说法' },
  composer: { role: '以角色口吻写回复', input: '事实模板和证据', output: '回复文本和表情', limits: '不能调用工具，不能增加事实' },
  critic: { role: '发送前审查回复', input: '回复和证据', output: '通过，或退回安全模板', limits: '发现问题时退回事实模板' },
  responder: { role: '把最终回复写入会话并更新状态', input: '审查后的回复', output: '消息', limits: '同一任务只发一次' },
  archivist: { role: '把用户明确说过的偏好写入长期记忆', input: '本次槽位', output: '记忆', limits: '只记用户明说的内容' },
};
module.exports = { SKILLS, INTENTS, AGENTS, helpers: lister.__helpers };
