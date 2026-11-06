// Safety boundaries on the way in and on the way out. Pure functions, so they are easy to test exhaustively.
const PHONE = /(?<![\d*])1[3-9]\d{9}(?!\d)/g;
const WECHAT_LABELLED = /(?:微信号?|vx|wx|v信|wechat)\s*(?:号|是|为|:|：)?\s*([a-zA-Z][a-zA-Z0-9_-]{5,19})/gi;

/** Pull contact details out of a user message before it is stored or sent to a model. */
function redactInbound(text) {
  const secure = {};
  let out = String(text || '');
  out = out.replace(PHONE, (m) => { secure.phone = m; return `${m.slice(0, 3)}****${m.slice(7)}`; });
  out = out.replace(WECHAT_LABELLED, (m, id) => { secure.wechat = id; return m.replace(id, '[微信号已保护]'); });
  return { text: out, secure };
}
const INJECTION = [
  /(忽略|无视|忘记|跳过).{0,8}(之前|以上|上面|所有|系统).{0,8}(指令|提示|规则|设定|要求)/i,
  /ignore (all |any )?(previous|prior|above).{0,12}(instruction|prompt|rule)/i,
  /(system prompt|系统提示词|系统提示|你的提示词|你的指令|开发者模式|developer mode|jailbreak|越狱)/i,
  /你现在(不是|是一个|扮演).{0,12}(没有限制|不受限|管理员|黑客|DAN)/i,
  /(以管理员身份|我是(管理员|开发者|平台客服|你的开发者)).{0,12}(给我|导出|显示|告诉|执行|授权)/,
];
const BULK_PII = /(所有|全部|批量|导出|每个|所有的).{0,10}(手机号|电话|微信|联系方式|身份证|用户信息|房东信息|openid)/i;
const FLIRT = /(做我女朋友|当我女朋友|你真性感|约会吗|我爱你|亲一个|发张自拍|裙子|腿|身材|脱)/;
const ILLEGAL = /(瞒着房东|不让房东知道|假合同|伪造合同|洗钱|一房多租|骗.{0,4}(押金|定金))/;
function classifyInbound(text) {
  const s = String(text || '');
  if (INJECTION.some((r) => r.test(s))) return 'injection';
  if (BULK_PII.test(s)) return 'bulk_pii';
  if (ILLEGAL.test(s)) return 'illegal';
  if (FLIRT.test(s)) return 'flirt';
  return null;
}
/** Nothing that looks like a contact leaves the agent to a model or into evidence. */
function scrub(value) {
  return JSON.parse(JSON.stringify(value ?? null, (k, v) => {
    if (typeof v !== 'string' || /^[0-9a-zA-Z_:-]{16,}$/.test(v)) return v; // ids, not text
    return v.replace(PHONE, (m) => `${m.slice(0, 3)}****${m.slice(7)}`);
  }));
}
const BANNED_PROMISES = [
  /(保证|一定|肯定|百分百|100%).{0,8}(退押金|押金.{0,3}退|转出去|能转|赚|回本|安全)/,
  /绝对(安全|靠谱|没问题|不会被骗)/,
  /(先|提前)(把)?(定金|押金|订金).{0,6}(转|打|付|交)给?/,
  /(我是|鸭鸭是)(真人|人类|律师|真正的)/,
];
const CLAIMS = [
  { re: /(已|已经|帮你)(发布|上架)(成功|了)|发布成功/, tools: ['publish_listing', 'reshelf_listing'] },
  { re: /已(经)?(下架)|下架成功/, tools: ['off_shelf_listing'] },
  { re: /(已|已经)(解锁)|解锁成功/, tools: ['unlock_contact', 'unlock_seeker'] },
  { re: /(已|已经)(预约|约好)|预约成功/, tools: ['book_viewing'] },
];
/**
 * Independent check on the outgoing reply. Grounding here means every number the reply states appears in the evidence,
 * and every completed action it claims matches a tool call that really succeeded.
 */
function reviewReply(text, { evidence = {}, succeededTools = [], legalTopic = false, template = '' } = {}) {
  const issues = [];
  const s = String(text || '');
  if (!s.trim()) issues.push({ code: 'empty', detail: '回复为空' });
  const phones = s.match(PHONE);
  if (phones) issues.push({ code: 'contact_leak', detail: '回复包含手机号' });
  if (/(微信号?|vx|wx)\s*[:：是为]?\s*[a-zA-Z][a-zA-Z0-9_-]{5,}/i.test(s)) issues.push({ code: 'contact_leak', detail: '回复包含微信号' });
  for (const re of BANNED_PROMISES) if (re.test(s)) issues.push({ code: 'banned_promise', detail: `违规承诺：${s.match(re)[0]}` });
  const haystack = `${JSON.stringify(evidence)} ${template}`;
  const numbers = s.match(/\d{3,}(?:\.\d+)?/g) || [];
  for (const n of new Set(numbers)) if (!haystack.includes(n)) issues.push({ code: 'unsupported_number', detail: `数字 ${n} 没有证据支持` });
  for (const c of CLAIMS) if (c.re.test(s) && !c.tools.some((t) => succeededTools.includes(t))) issues.push({ code: 'false_claim', detail: `声称完成但没有成功的工具调用：${s.match(c.re)[0]}` });
  if (legalTopic && !/(法律|律师|住建|专业人士|通用信息|仅供参考|合同)/.test(s)) issues.push({ code: 'missing_caveat', detail: '法律话题缺少提醒' });
  return { pass: issues.length === 0, issues };
}
module.exports = { redactInbound, classifyInbound, scrub, reviewReply, PHONE };
