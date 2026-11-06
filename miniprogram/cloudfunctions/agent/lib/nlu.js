// Deterministic intent and slot parsing. It is the offline provider, and the fallback whenever the LLM is down or unsure.
const CITY_DISTRICTS = {
  上海: ['浦东新区', '浦东', '黄浦区', '黄浦', '徐汇区', '徐汇', '长宁区', '长宁', '静安区', '静安', '普陀区', '普陀', '虹口区', '虹口', '杨浦区', '杨浦', '闵行区', '闵行', '宝山区', '宝山', '嘉定区', '嘉定', '松江区', '松江', '青浦区', '青浦', '奉贤区', '奉贤', '金山区', '崇明区'],
  北京: ['朝阳区', '朝阳', '海淀区', '海淀', '东城区', '西城区', '丰台区', '丰台', '通州区', '通州', '昌平区', '昌平', '大兴区', '大兴', '顺义区', '石景山区'],
  深圳: ['南山区', '南山', '福田区', '福田', '罗湖区', '罗湖', '宝安区', '宝安', '龙岗区', '龙岗', '龙华区', '龙华', '光明区', '坪山区'],
  广州: ['天河区', '天河', '越秀区', '越秀', '海珠区', '海珠', '荔湾区', '荔湾', '白云区', '白云', '番禺区', '番禺', '黄埔区', '花都区'],
  杭州: ['西湖区', '西湖', '滨江区', '滨江', '余杭区', '余杭', '拱墅区', '拱墅', '上城区', '萧山区', '萧山'],
  南京: ['鼓楼区', '玄武区', '秦淮区', '建邺区', '江宁区', '浦口区', '栖霞区'],
  成都: ['武侯区', '锦江区', '青羊区', '金牛区', '成华区', '高新区', '天府新区'],
  武汉: ['武昌区', '洪山区', '江汉区', '江岸区', '汉阳区'],
  西安: ['雁塔区', '碑林区', '未央区', '长安区', '高新区'],
  苏州: ['工业园区', '姑苏区', '吴中区', '相城区', '虎丘区'],
  重庆: ['渝北区', '渝中区', '江北区', '南岸区', '沙坪坝区', '九龙坡区'],
  天津: ['南开区', '河西区', '和平区', '滨海新区'],
};
const CITIES = [...Object.keys(CITY_DISTRICTS), '长沙', '郑州', '青岛', '厦门', '合肥', '宁波', '东莞', '佛山'];
const NUM_CN = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5 };
const cnNum = (s) => {
  if (s === undefined) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === '十一') return 11; if (s === '十二') return 12;
  return NUM_CN[s];
};
function money(raw, unit) {
  let n = Number(raw);
  if (/k|千/i.test(unit || '')) n *= 1000;
  if (/w|万/i.test(unit || '')) n *= 10000;
  return Math.round(n);
}
function normalizeDistrict(d, city) {
  if (!d) return d;
  const list = CITY_DISTRICTS[city] || [];
  if (d.endsWith('区')) return d;
  return list.find((x) => x === `${d}区` || x === `${d}新区`) || d;
}

function shanghaiDate(offsetDays, hour, minute = 0) {
  const now = new Date(Date.now() + 8 * 3600e3);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays, hour - 8, minute));
  return d.toISOString();
}
function parseWhen(t) {
  const dayWord = t.match(/(今天|今晚|明天|明晚|后天|大后天|下?(?:周|星期|礼拜)[一二三四五六日天])/);
  const iso = t.match(/(\d{1,2})月(\d{1,2})[日号]/);
  const hourM = t.match(/(上午|早上|中午|下午|晚上|今晚|明晚)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,2})\s*[点时:：]\s*(半|\d{1,2})?/);
  if (!dayWord && !iso && !hourM) return null;
  let offset = 0;
  if (dayWord) {
    const w = dayWord[1];
    if (/明/.test(w)) offset = 1; else if (w === '后天') offset = 2; else if (w === '大后天') offset = 3;
    const wk = w.match(/(下)?(?:周|星期|礼拜)([一二三四五六日天])/);
    if (wk) {
      const target = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }[wk[2]];
      const today = new Date(Date.now() + 8 * 3600e3).getUTCDay() || 7; // Monday=1 … Sunday=7
      if (wk[1]) offset = (8 - today) + (target - 1);
      else offset = target >= today ? target - today : target - today + 7;
    }
  } else if (iso) {
    const now = new Date(Date.now() + 8 * 3600e3);
    let d = Date.UTC(now.getUTCFullYear(), Number(iso[1]) - 1, Number(iso[2]));
    if (d < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) d = Date.UTC(now.getUTCFullYear() + 1, Number(iso[1]) - 1, Number(iso[2]));
    offset = Math.round((d - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 864e5);
  }
  let hour = 10; let minute = 0;
  const period = hourM?.[1] || (t.match(/上午|早上|中午|下午|晚上|今晚|明晚/) || [])[0];
  if (hourM) {
    hour = /^\d+$/.test(hourM[2]) ? Number(hourM[2]) : (cnNum(hourM[2]) ?? 10);
    if (hourM[3]) minute = hourM[3] === '半' ? 30 : Number(hourM[3]) || 0;
    if (/下午|晚上|今晚|明晚/.test(period || '') && hour < 12) hour += 12;
  } else if (/下午/.test(period || '')) hour = 15; else if (/晚/.test(period || '')) hour = 19; else if (/中午/.test(period || '')) hour = 12;
  return shanghaiDate(offset, hour, minute);
}

/** Slot extraction common to every intent. Only sets what the message really says. */
function extractSlots(text) {
  const t = String(text || '');
  const s = {};
  for (const c of CITIES) if (t.includes(c)) { s.city = c; break; }
  outer: for (const [c, ds] of Object.entries(CITY_DISTRICTS)) {
    if (s.city && s.city !== c) continue;
    for (const d of ds) if (t.includes(d)) { s.city = s.city || c; s.district = normalizeDistrict(d, c); break outer; }
  }
  // budget
  let m = t.match(/(\d+(?:\.\d+)?)\s*(k|千|w|万)?\s*(?:元|块)?\s*(?:-|~|到|至)\s*(\d+(?:\.\d+)?)\s*(k|千|w|万)?/i);
  const isMoneyish = /(元|块|预算|租金|价格|月租|以内|左右|k|千|\d{4})/i.test(t);
  if (m && isMoneyish && !/(月|日|号|点)\s*$/.test(m[0])) { s.minPrice = money(m[1], m[2] || m[4]); s.maxPrice = money(m[3], m[4]); }
  if (!s.maxPrice && (m = t.match(/(\d+(?:\.\d+)?)\s*(k|千|w|万)?\s*(?:元|块)?\s*(?:以内|以下|之内|内|封顶|不超过)/i))) s.maxPrice = money(m[1], m[2]);
  if (!s.maxPrice && (m = t.match(/(?:不超过|低于|小于|最多|预算)\s*(\d+(?:\.\d+)?)\s*(k|千|w|万)?/i))) s.maxPrice = money(m[1], m[2]);
  if (!s.minPrice && (m = t.match(/(\d+(?:\.\d+)?)\s*(k|千|w|万)?\s*(?:元|块)?\s*(?:以上|起)/i))) s.minPrice = money(m[1], m[2]);
  if (!s.maxPrice && (m = t.match(/(\d+(?:\.\d+)?)\s*(k|千|w|万)?\s*(?:元|块)?\s*左右/i))) { const v = money(m[1], m[2]); s.minPrice = Math.round(v * 0.85); s.maxPrice = Math.round(v * 1.15); }
  // rent, deposit, remaining lease for the lister side
  if ((m = t.match(/(?:月租|房租|租金|每月|一个月)\s*(?:是|为|大概|约)?\s*(\d+(?:\.\d+)?)\s*(k|千|w|万)?/i))) s.monthlyRent = money(m[1], m[2]);
  if (!s.monthlyRent && (m = t.match(/(\d{3,6})\s*(?:元|块)?\s*(?:\/|每|一个?)\s*月/))) s.monthlyRent = Number(m[1]);
  if ((m = t.match(/押金\s*(?:是|为|大概|约|交了)?\s*(\d+(?:\.\d+)?)\s*(k|千|w|万)?/i))) s.deposit = money(m[1], m[2]);
  else if ((m = t.match(/押\s*([一二两三\d])\s*付/))) s.depositMonths = cnNum(m[1]);
  if ((m = t.match(/(?:还剩|剩余?|还有|租期还有|还差)\s*(\d+(?:\.\d+)?|[一二两三四五六七八九十半]+)\s*(?:个)?\s*(月|年)/))) s.remainingMonths = (m[1] === '半' ? 0.5 : cnNum(m[1]) || 0) * (m[2] === '年' ? 12 : 1);
  if ((m = t.match(/(?:至少|起码|最少|租够)\s*(\d+|[一二两三四五六七八九十半]+)\s*(?:个)?\s*(月|年)/))) s.remainingDays = Math.round((m[1] === '半' ? 0.5 : cnNum(m[1]) || 0) * (m[2] === '年' ? 365 : 30));
  if (/半年/.test(t) && /(至少|起码|最少|租够)/.test(t)) s.remainingDays = 180;
  if ((m = t.match(/(20\d{2})[-年/.](\d{1,2})[-月/.](\d{1,2})/))) s.expiryDate = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  // room types
  if (/主卧/.test(t)) s.roomType = 'sub_master';
  else if (/次卧/.test(t)) s.roomType = 'sub_second';
  else if ((m = t.match(/([一二两三四五\d])\s*(?:室|房)\s*([一二两三\d零0])?\s*厅?/))) {
    const r = cnNum(m[1]); const l = m[2] && m[2] !== '零' ? cnNum(m[2]) : (t.includes('厅') ? 1 : 0);
    if (r) s.bedrooms = r, s.livingRooms = l || 0;
  }
  if (/合租/.test(t)) s.rentType = 'sub';
  else if (/整租/.test(t)) s.rentType = 'whole';
  if (/(养|带)(猫|狗|宠物)|宠物/.test(t)) s.pet = '可养';
  const station = t.match(/([一-龥]{2,8}?)(?:地铁站|站附近|地铁)/);
  if (station && !/(近|靠近|离|附近|有|的)$/.test(station[1]) && !/^(近|靠近)$/.test(station[1])) s.keyword = station[1].replace(/^(近|靠近|离|在)/, '');
  else if (/近地铁|靠近地铁|地铁旁|地铁口/.test(t)) s.keyword = '地铁';
  const area = t.match(/(\d{2,3}(?:\.\d+)?)\s*(?:平|平米|㎡)/);
  if (area) s.area = Number(area[1]);
  const when = parseWhen(t);
  if (when) s.when = when;
  // listing fields, only when explicitly labelled
  if ((m = t.match(/(?:小区|房源名|标题)\s*(?:叫|是|为|:|：)\s*([^\s，,。]{2,30})/))) s.title = m[1];
  if ((m = t.match(/(?:地址|位置)\s*(?:在|是|为|:|：)\s*([^\s，,。]{5,60})/))) s.address = m[1];
  // references to listings
  const uuid = t.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) s.houseRef = uuid[0];
  const ord = t.match(/第\s*([一二两三四五六七八九十\d]+)\s*(?:套|个|间|条|家)/);
  if (ord) s.ordinal = cnNum(ord[1]);
  const ords = t.match(/第?\s*([一二三四五\d])\s*(?:和|跟|与|、|,|，)\s*第?\s*([一二三四五\d])\s*(?:套|个)/);
  if (ords) s.ordinals = [cnNum(ords[1]), cnNum(ords[2])];
  if (/(这套|这个房|这间|它|那套|这房|这个)/.test(t)) s.thisHouse = true;
  return s;
}

// Ordered: first match wins, so specific actions sit above general search.
const RULES = [
  ['admin_agent_health', /(代理|agent).{0,6}(运行|状况|健康|状态|可靠)/i],
  ['admin_escalations', /(转人工|升级|人工).{0,4}(队列|工单|列表|有哪些)/],
  ['admin_review_queue', /待审核|审核队列|审核列表/],
  ['admin_reports', /(未处理|待处理|所有|查看).{0,3}举报|举报(列表|队列)/],
  ['admin_approve', /(通过|批准).{0,6}(审核|房源|这套|第)|审核通过/],
  ['admin_reject', /驳回|拒绝.{0,4}(房源|这套)/],
  ['admin_stats', /运营数据|今日数据|今天的数据|平台数据|数据看板/],
  ['forget_memory', /(忘掉|忘记|清除|删除|清空).{0,6}(记忆|我的信息|偏好|我说过|关于我)/],
  ['who_are_you', /^(你是谁|你叫什么|你是真人吗|你是人吗|你是ai吗|你是机器人吗|介绍一下你自己|你是真人还是)/i],
  ['capabilities', /你能做什么|你会什么|有什么功能|能帮我(做)?什么|怎么用/],
  ['contact_support', /人工|客服|投诉平台|找真人/],
  ['report_house', /举报/],
  ['cancel_viewing', /取消.{0,6}(看房|预约)/],
  ['respond_viewing', /(接受|确认|同意|拒绝|婉拒).{0,6}(看房|预约)/],
  ['list_viewings', /(我的|查看|有哪些|看看).{0,4}(预约|看房安排|看房)/],
  ['book_viewing', /预约|约.{0,8}(看房|看看|看一下|时间)|想去看|看房(吧|时间)|去看房/],
  ['list_alerts', /(我的|查看|有哪些).{0,4}(订阅|提醒订阅|新房提醒)/],
  ['cancel_alert', /(取消|关闭|不要).{0,6}(订阅|新房提醒|提醒我新房)/],
  ['create_alert', /(有新房|新房源|新上|上新|有合适的).{0,10}(提醒|通知|告诉)|订阅.{0,6}房源|(提醒|通知)我.{0,6}(新房|上新)/],
  ['cancel_reminder', /取消.{0,6}提醒/],
  ['list_reminders', /(我的|查看|有哪些).{0,4}提醒/],
  ['set_reminder', /提醒我|到期提醒|设置?.{0,3}提醒/],
  ['list_notifications', /通知|消息中心|有新消息/],
  ['unlock_seeker', /解锁.{0,8}(租客|意向|求租|这个人|第.{1,2}个)/],
  ['unlock_contact', /(联系方式|电话|手机号|微信号|怎么联系|联系房东|联系ta|联系他|联系她|联系发布)/i],
  ['list_unlocked', /(我|已).{0,3}解锁(过|的|了)/],
  ['express_interest', /我想租|我要租|想租这|表达意向|有意向|就这套了/],
  ['list_interests', /我的意向|我想租的|提交过.{0,4}意向/],
  ['list_leads', /(谁|哪些人|有人).{0,6}(感兴趣|想租|意向)|对我感兴趣|我的线索|意向(人|者|名单)|谁想租/],
  ['remove_favorite', /取消收藏|不收藏|移除收藏/],
  ['add_favorite', /收藏(这|它|一下|第)|帮我收藏|加入收藏|收藏吧/],
  ['list_favorites', /我的收藏|收藏(了|的)|看看收藏/],
  ['browse_history', /浏览记录|看过的|最近看过|历史记录/],
  ['diagnose_listing', /(为什么|怎么).{0,8}(没人看|没人问|没人租|转不出去|没有人|没咨询)|诊断|优化.{0,4}(房源|标题|描述)|转不出去/],
  ['delete_listing', /删除.{0,6}(房源|这套|我的房)|把.{0,6}(房源|房子).{0,3}删/],
  ['off_shelf', /下架/],
  ['reshelf', /重新上架|再上架|上架/],
  ['edit_listing', /(修改|更新|改一下|改成|调整|降价|涨价).{0,10}(房源|租金|价格|描述|到期|标题|为|到)|(租金|月租|价格).{0,4}改/],
  ['my_listings', /我的(房源|发布)|我发布的|我发的/],
  ['publish_listing', /(帮我|我要|我想)?(发布|发一下|挂).{0,6}(房源|转租|信息|出去|我的房)|发布吧/],
  ['sublet_watch', /(盯着|帮我盯|持续跟进|持续关注|定期检查).{0,8}(房源|转租|进度|线索)?/],
  ['estimate_savings', /((?<!预)算|估|测算|能省|省多少|亏多少|损失多少|划算|值不值)/],
  ['price_advice', /(定价|定多少|租多少|多少钱合适|价格合适|租金合适|卖多少|挂多少)/],
  ['sublet_start', /(提前退租|退租|搬走|搬去|搬到外地|要走|离职|换城市|调动|(这边|现在|我)的?房子?.{0,6}怎么处理|押金.{0,4}(不退|退不了|拿不回)|转租出去|找人接手|找人转|想转租|怎么转租|要转租|我要转)/],
  ['faq_law', /(合法|违法|法律|民法典|房东同意|房东不同意|起诉|纠纷|有效吗|违约)/],
  ['faq_contract', /(合同|协议|条款|三方|签约|交接|水电|抄表|怎么签)/],
  ['check_risk', /(这套|这个|第.{1,2}[套个]).{0,8}(靠谱|安全|风险|有问题|真的吗|是真的)/],
  ['faq_safety', /(骗|安全吗|靠谱吗|真假|防骗|风险|注意什么|要注意)/],
  ['faq_platform', /(收费|免费|多少钱|付费|隐私|验真|审核|平台规则|怎么发布|怎么解锁)/],
  ['compare_houses', /比较(?!好|合适|方便|快|多|少|重要|靠谱|划算)|对比|哪.{0,2}[个套].{0,3}好|哪套更/],
  ['house_detail', /(详情|详细|具体信息|介绍一下|看看第|看第|地铁远吗|离地铁|打开第)/],
  ['more_results', /^(还有吗|还有别的吗|再来几个|下一页|更多|换一批)/],
  ['find_home', /(找房|租房|找.{0,6}房|有没有|有什么房|推荐|想租|整租|合租|室|主卧|次卧|房源|附近|预算|以内|的房|房子)/],
  ['thanks', /^(谢谢|多谢|感谢|谢了|thx|thanks)/i],
  ['goodbye', /^(再见|拜拜|bye)/i],
  ['greet', /^(你好|您好|嗨|hi|hello|哈喽|在吗|早上好|晚上好|下午好)/i],
];
const CONFIRM = /^(确认|确定|可以|好的|好|同意|是的|对|发吧|发布吧|就这样|ok|okay|嗯|行)[!！。.~～\s]*$/i;
const DECLINE = /^(取消|算了|不要了?|不用了?|先不|不了|不行|拒绝|no)[!！。.~～\s]*$/i;

function classify(text) {
  const t = String(text || '').trim();
  for (const [intent, re] of RULES) if (re.test(t)) return { intent, confidence: 0.8 };
  return { intent: 'unknown', confidence: 0 };
}
module.exports = { classify, extractSlots, CONFIRM, DECLINE, CITIES, CITY_DISTRICTS, parseWhen, normalizeDistrict };
