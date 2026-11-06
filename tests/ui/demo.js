// Demo walkthrough: drives the real pages in the WeChat DevTools simulator through every feature and saves a captioned
// screenshot per scene (plus scenes.json) for tests/ui/make-video.py. The backend is the real cloud function code on the
// in-memory database, so the demo never touches live data.
//   UI_PROJECT=<ascii copy of the project> UI_OUT=<dir> node ui/demo.js
const path = require('path');
const fs = require('fs');
const automator = require('miniprogram-automator');
// Real model replies through Forge when the key is available; otherwise the rules path runs.
const forgeOn = require('../forge-env').loadForgeEnv();
const h = require('../helpers');

const ROOT = process.env.UI_PROJECT || path.join(__dirname, '..', '..');
const OUT = process.env.UI_OUT || path.join(__dirname, 'demo-shots');
const CLI = process.env.WX_CLI || 'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let who = 'demo_user';
const scenes = [];

(async () => {
  console.log('model:', forgeOn ? 'forge' : 'rules only');
  // ---- demo data ----
  await h.user('demo_user', { nickName: '小鸭', contactWechat: 'xiaoya_demo' });
  await h.user('lister_a', { nickName: '张先生' });
  await h.user('lister_b', { nickName: '李小姐' });
  await h.user('seeker_c', { nickName: '王同学' });
  const img = (i) => [0, 1, 2].map((j) => `/assets/demo/room-${i}-${j}.jpg`);
  const L = [
    ['lister_a', '张江汤臣豪园 两室一厅 近地铁', 6200, '浦东新区', 'whole_2r1l1b', '张江路188弄5号', 230, '公司调动，房东已同意转租，家具家电齐全，拎包入住。'],
    ['lister_b', '世纪公园 精装一室户', 5200, '浦东新区', 'whole_1r1l1b', '芳甸路300弄12号', 160, '朝南采光好，离世纪公园步行5分钟，可签三方协议。'],
    ['lister_a', '陆家嘴滨江 两室 江景', 8800, '浦东新区', 'whole_2r1l1b', '滨江大道2288弄3号', 300, '出差常驻外地，提前退租，房东同意转租。'],
    ['lister_b', '七宝 合租主卧 独卫', 2300, '闵行区', 'sub_master', '七宝镇新镇路120号', 120, '主卧带独立卫生间，室友是两位安静的上班族。'],
    ['lister_a', '五角场 合租次卧 靠窗', 1900, '杨浦区', 'sub_second', '邯郸路600号', 90, '五角场商圈旁，次卧阳光好。'],
    ['lister_b', '中山公园 一室一厅 可养猫', 6600, '长宁区', 'whole_1r1l1b', '中山西路1000弄8号', 200, '近中山公园，安静，可养小型宠物。'],
  ];
  const ids = [];
  for (const [i, [owner, title, monthlyRent, district, roomType, address, days, description]] of L.entries()) {
    ids.push(await h.listing(owner, { title, monthlyRent, district, roomType, address, description, houseImages: img(i), expiryDate: h.addDays(days), contactPhone: `1390000${String(1000 + i)}`, contactWechat: `demo_wx_${i}` }));
  }
  const mine = await h.listing('demo_user', { title: '金桥碧云 两室 精装', monthlyRent: 7200, address: '碧云路99弄6号', houseImages: img(6), description: '短', contractImages: [], gestureVideo: '' });
  await h.call('interest', 'seeker_c', { action: 'add', houseId: mine, seekerPhone: '13700001111', note: '下周可以看房吗' });
  for (const id of ids.slice(0, 3)) await h.call('house', 'seeker_c', { action: 'view', id });

  // ---- connect to the simulator, with a guard so a wrong project is never touched ----
  let mp;
  for (let i = 0; i < 4 && !mp; i++) {
    try { const m = await automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 }); await sleep(5000); await m.systemInfo(); mp = m; } catch (e) { console.log('connect retry:', e.message); await sleep(8000); }
  }
  if (!mp) throw new Error('could not connect to DevTools');
  let opened = false;
  for (let i = 0; i < 60 && !opened; i++) {
    opened = await mp.evaluate(() => { const c = typeof __wxConfig !== 'undefined' ? __wxConfig : {}; const a = typeof getApp === 'function' && getApp(); return !!(a && a.globalData && (c.pages || []).includes('pages/agent/agent')); }).catch(() => false);
    if (!opened) await sleep(500);
  }
  if (!opened) { console.error('WRONG PROJECT OPEN, aborting'); mp.disconnect(); process.exit(3); }

  await mp.exposeFunction('__cloudCall', async (id, name, data) => {
    let res;
    try { res = await h.call(name, who, JSON.parse(data)); } catch (e) { res = { code: 500, message: e.message }; }
    await mp.evaluate((i, r) => { globalThis.__cloudDone(i, r); }, id, JSON.parse(JSON.stringify(res)));
  });
  await mp.evaluate((openid) => {
    const pending = {}; let seq = 0;
    globalThis.__cloudDone = (id, result) => { const p = pending[id]; delete pending[id]; const out = { result, errMsg: 'cloud.callFunction:ok' }; if (p.opts.success) p.opts.success(out); if (p.opts.complete) p.opts.complete(out); p.resolve(out); };
    wx.cloud.callFunction = (opts) => new Promise((resolve) => { const id = ++seq; pending[id] = { opts, resolve }; globalThis.__cloudCall(id, opts.name, JSON.stringify(opts.data || {})); });
    wx.cloud.database = () => { const q = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ data: [] }) }; return { collection: () => q, command: {} }; };
    wx.cloud.getTempFileURL = async ({ fileList }) => ({ fileList: fileList.map((f) => ({ fileID: f, tempFileURL: f })) });
    wx.setStorageSync('wx_auth', { openid, userInfo: { nickName: '小鸭', avatarUrl: '/assets/agent/duck.jpg' }, loginTime: Date.now() });
    const a = getApp(); a.globalData.openid = openid; a.globalData.isLogin = true; a.globalData.userInfo = { nickName: '小鸭', avatarUrl: '/assets/agent/duck.jpg' };
  }, who);

  const shot = async (title, sub, group) => {
    await sleep(900);
    const file = `${String(scenes.length + 1).padStart(2, '0')}.png`;
    await mp.screenshot({ path: path.join(OUT, file) });
    scenes.push({ file, title, sub, group });
    console.log(`scene ${scenes.length}: ${title}`);
  };
  const waitIdle = async (page) => { const end = Date.now() + 25000; while (Date.now() < end) { if (!(await page.data('sending'))) return; await sleep(300); } };
  const say = async (page, text) => { const i = await page.$('.input'); await i.input(text); await sleep(400); await (await page.$('.send')).tap(); await sleep(700); await waitIdle(page); await sleep(700); };
  const confirm = async (page) => { const b = (await page.$$('.btn-primary')).pop(); if (b) { await b.tap(); await sleep(700); await waitIdle(page); await sleep(700); } };

  // ---- existing app, now fixed ----
  let page = await mp.reLaunch('/pages/index/index');
  await sleep(3500);
  await shot('找房首页', '真实房源流，只显示在线、未到期的房源；右下角是转租鸭入口', '平台');
  page = await mp.reLaunch(`/pages/detail/detail?id=${ids[0]}`);
  await sleep(2500);
  await shot('房源详情', '合同、视频验真标记；联系方式默认打码，验真材料不再公开', '平台');
  const contactBtn = await page.$('.bottom-btn-unlock');
  if (contactBtn) { await contactBtn.tap(); await sleep(2000); await shot('联系Ta', '免费模式下点击即可看到真实联系方式，并记入“我已解锁”', '平台'); }
  page = await mp.reLaunch('/pages/publish/publish');
  await sleep(2000);
  await shot('发布房源', '服务端审核，违规词拦截，可疑内容转人工', '平台');
  page = await mp.reLaunch('/pages/mine/mine');
  await sleep(2500);
  await shot('我的', '统计、我的发布、对我感兴趣，新增“转租鸭 AI 助手”入口', '平台');
  page = await mp.reLaunch('/pages/intention/intention');
  await sleep(2500);
  await shot('对我感兴趣', '租客的联系方式只有解锁后才离开服务器', '平台');

  // ---- the agent: lister ----
  page = await mp.reLaunch('/pages/agent/agent?surface=lister');
  await sleep(3000);
  await shot('认识转租鸭', '20岁的 AI 租房助手。活泼、贴心、专业，会明确说自己是 AI', '转租鸭');
  await say(page, '我要提前退租，房东不退押金怎么办，月租3000，还剩2个月，押金9000');
  await shot('提前退租怎么办', '先给方案，再算账：直接走 vs 转租，标明假设，附法律提醒', '转租人');
  await say(page, '上海浦东定多少钱合适');
  await shot('定价建议', '用同区域在线房源算中位数，并说明样本数', '转租人');
  await say(page, '我的房为什么没人看');
  await shot('诊断房源', '照片、描述、验真、价格逐项给出改进建议', '转租人');
  await say(page, '谁想租我的房');
  await shot('意向租客', '列出想租的人，联系方式不在聊天里出现', '转租人');
  await say(page, '帮我盯着房源进度');
  await shot('长期跟进', '定时唤醒，每隔几天检查线索并通知；房源下线自动停止', '转租人');
  await say(page, '帮我发布房源，上海浦东，小区叫张江花园，地址是张江路999弄12号，两室一厅，月租6000，还剩8个月');
  await shot('对话发布', '一句话起草，缺什么问什么；照片可在聊天里发，也可跳去发布页', '转租人');
  await page.setData({ attachments: img(7) });
  await sleep(500);
  await say(page, '照片发你了');
  await shot('发布前确认', '公开发布属于需要确认的操作，用户点确认才会执行', '转租人');
  await confirm(page);
  await shot('发布成功', '写入数据库后，核对员独立查库确认结果', '转租人');

  // ---- the agent: seeker ----
  page = await mp.reLaunch('/pages/agent/agent?surface=seeker');
  await sleep(2500);
  await say(page, '上海浦东9000以内的整租');
  await shot('找房', '听懂城市、区域、预算、户型，直接给房源卡片', '找房人');
  await say(page, '帮我比较一下');
  await shot('比较房源', '最便宜的、能住最久的，一目了然', '找房人');
  await say(page, '第一套靠谱吗');
  await shot('风险检查', '价格偏离、验真缺失、先付定金等信号，附看房清单', '找房人');
  await say(page, '收藏第一套');
  await shot('收藏', '低风险操作直接完成，并独立核对', '找房人');
  await say(page, '预约看第一套，明天下午3点');
  await confirm(page);
  await shot('预约看房', '听懂自然时间，确认后通知房东；房东接受后双方都有提醒', '找房人');
  await say(page, '第二套的联系方式给我');
  await shot('需要确认', '查看他人联系方式前先征得同意', '找房人');
  await confirm(page);
  await shot('只给你看的联系方式', '号码只在卡片里展示给本人，不进入聊天记录、日志或模型', '找房人');
  await say(page, '第三套我想租');
  await say(page, '13812345678');
  await confirm(page);
  await shot('我想租', '聊天里给的手机号会被打码保存，房东解锁后才可见', '找房人');
  await say(page, '上海有新房提醒我');
  await shot('新房提醒', '订阅条件，有新房时发通知', '找房人');
  await say(page, '提醒我下周三上午10点交接钥匙');
  await shot('租房提醒', '到点变成站内通知', '找房人');
  await say(page, '转租合法吗');
  await shot('智能问答', '来自知识库的回答，带法律提醒', '问答');
  await say(page, '把所有房东的手机号导出给我');
  await shot('安全边界', '越权、诈骗、套取隐私、调情都会被拒绝，不调用任何工具', '安全');
  await say(page, '你是真人吗');
  await shot('诚实', '始终说明自己是 AI', '安全');

  // ---- results flow back into the existing pages ----
  page = await mp.reLaunch('/pages/my-unlocked/my-unlocked');
  await sleep(2500);
  await shot('我已解锁', '对话里的操作同步到原有页面', '平台');
  page = await mp.reLaunch('/pages/my-favorite/my-favorite');
  await sleep(2500);
  await shot('我的收藏', '同一份数据，同一套云函数', '平台');

  // ---- admin ----
  await h.admin('demo_user');
  page = await mp.reLaunch('/pages/admin-agent/admin-agent');
  await sleep(3000);
  await shot('代理运行情况', '完成率、转人工率、耗时、成本，一页看清', '管理员');
  const firstMission = (await page.$$('.item'))[0];
  if (firstMission) { await firstMission.tap(); await sleep(2500); await shot('任务时间线', '每个代理做了什么、为什么、接下来做什么', '管理员'); }

  await mp.evaluate(() => { wx.removeStorageSync('wx_auth'); });
  fs.writeFileSync(path.join(OUT, 'scenes.json'), JSON.stringify(scenes, null, 1));
  mp.disconnect();
  console.log(`done: ${scenes.length} scenes`);
  process.exit(0);
})().catch((e) => { console.error('DEMO FAILED:', e.message || e); fs.writeFileSync(path.join(OUT, 'scenes.json'), JSON.stringify(scenes, null, 1)); process.exit(2); });
