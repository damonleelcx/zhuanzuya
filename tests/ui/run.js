// Real pages in the WeChat DevTools simulator. Cloud calls are intercepted before they leave the simulator and answered by
// the real cloud function code running on the in-memory database here, so nothing touches the live environment.
//   npm i miniprogram-automator   then   node ui/run.js
const path = require('path');
const fs = require('fs');
const automator = require('miniprogram-automator');
const h = require('../helpers');

// The CLI can't take a non-ASCII project path and silently opens the last project instead. Point UI_PROJECT at an ASCII copy.
const ROOT = process.env.UI_PROJECT || path.join(__dirname, '..', '..');
const OUT = process.env.UI_OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const CLI = process.env.WX_CLI || 'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat';
const ME = 'ui_user';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };

(async () => {
  await h.user('ui_lister', { nickName: '演示房东' });
  await h.user(ME, { nickName: '小鸭' });
  const IMG = () => '/assets/agent/duck.jpg'; // the project's house-sample files are 89-byte placeholders, not real images
  const seed = [['张江两室 近地铁', 6200, '浦东新区', 'whole_2r1l1b', 1], ['世纪公园一室', 5200, '浦东新区', 'whole_1r1l1b', 2], ['七宝合租主卧', 2200, '闵行区', 'sub_master', 3]];
  const ids = [];
  for (const [title, monthlyRent, district, roomType, n] of seed) ids.push(await h.listing('ui_lister', { title, monthlyRent, district, roomType, houseImages: [IMG(n), IMG(n + 1), IMG(n + 2)], nearestSubway: '', address: `${district}示例路${n}号院` }));

  // DevTools can drop the first connection while it restarts the simulator, so connect with a short retry.
  let mp;
  for (let i = 0; i < 4 && !mp; i++) {
    try {
      const m = i === 0 ? await automator.connect({ wsEndpoint: 'ws://localhost:9420' }).catch(() => automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 })) : await automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 });
      await sleep(5000);
      await m.systemInfo();
      mp = m;
    } catch (e) { console.log('connect retry:', e.message); await sleep(8000); }
  }
  if (!mp) throw new Error('could not connect to DevTools');
  const errors = [];
  let current = 'launch';
  const route = () => current;
  mp.on('exception', (e) => errors.push(`exception @${route()}: ${e.message} ${String(e.stack || '').split('\n').slice(0, 3).join(' | ').slice(0, 300)}`));
  mp.on('console', (m) => { if (m.type === 'error') errors.push(`console: ${(m.text || (m.args || []).join(' ')).slice(0, 200)}`); });

  // Guard: touch nothing unless the simulator really opened this project.
  let opened = false;
  for (let i = 0; i < 60 && !opened; i++) {
    opened = await mp.evaluate(() => { const c = typeof __wxConfig !== 'undefined' ? __wxConfig : {}; const a = typeof getApp === 'function' && getApp(); return !!(a && a.globalData && a.globalData.envId && (c.pages || []).includes('pages/agent/agent')); }).catch(() => false);
    if (!opened) await sleep(500);
  }
  if (!opened) { console.error('WRONG PROJECT OPEN, aborting without touching it'); mp.disconnect(); process.exit(3); }
  await mp.exposeFunction('__cloudCall', async (id, name, data) => {
    let res;
    try { res = await h.call(name, ME, JSON.parse(data)); } catch (e) { res = { code: 500, message: e.message }; }
    await mp.evaluate((i, r) => { globalThis.__cloudDone(i, r); }, id, JSON.parse(JSON.stringify(res)));
  });
  await mp.evaluate((openid) => {
    const pending = {};
    let seq = 0;
    globalThis.__cloudDone = (id, result) => {
      const p = pending[id]; delete pending[id]; const out = { result, errMsg: 'cloud.callFunction:ok' }; if (p.opts.success) p.opts.success(out); if (p.opts.complete) p.opts.complete(out); p.resolve(out); };
    wx.cloud.callFunction = (opts) => new Promise((resolve) => { const id = ++seq; pending[id] = { opts, resolve }; globalThis.__cloudCall(id, opts.name, JSON.stringify(opts.data || {})); });
    wx.cloud.database = () => { const q = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ data: [] }) }; return { collection: () => q, command: {} }; };
    wx.setStorageSync('wx_auth', { openid, userInfo: { nickName: '小鸭', avatarUrl: '' }, loginTime: Date.now() });
    const a = getApp();
    a.globalData.openid = openid; a.globalData.isLogin = true; a.globalData.userInfo = { nickName: '小鸭', avatarUrl: '' };
  }, ME);

  const shot = async (name) => { await sleep(600); await mp.screenshot({ path: path.join(OUT, `${name}.png`) }); };
  const waitFor = async (page, sel, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const el = await page.$(sel); if (el) return el; await sleep(300); } return null; };
  const waitIdle = async (page) => { const end = Date.now() + 20000; while (Date.now() < end) { if (!(await page.data('sending'))) return; await sleep(300); } };
  const say = async (page, text) => { const i = await page.$('.input'); await i.input(text); await sleep(150); await (await page.$('.send')).tap(); await sleep(600); await waitIdle(page); await sleep(500); };
  const lastText = async (page) => { const m = await page.data('messages'); return m.length ? m[m.length - 1].content : ''; };

  // ---- every existing page still renders ----
  for (const [path_, sel] of [['/pages/index/index', '.page-wrap'], ['/pages/mine/mine', 'view'], ['/pages/my-publish/my-publish', 'view'], ['/pages/my-favorite/my-favorite', 'view'], ['/pages/my-interest/my-interest', 'view'], ['/pages/my-unlocked/my-unlocked', 'view'], ['/pages/browse-history/browse-history', 'view'], ['/pages/intention/intention', 'view'], ['/pages/publish/publish', 'view'], ['/pages/agreement/agreement', 'view'], ['/pages/privacy/privacy', 'view']]) {
    current = path_;
    const page = path_.includes('index') || path_.includes('mine/mine') ? await mp.switchTab(path_) : await mp.reLaunch(path_);
    const ok = !!(await waitFor(page, sel));
    check(`renders ${path_}`, ok);
    await sleep(800);
    if (path_.includes('index') || path_.includes('mine/mine') || path_.includes('publish/publish')) await shot(path_.split('/').pop());
  }
  // ---- home feed: real data flows to the card ----
  // reLaunch gives a fresh page, so the list can't be one fetched before the interception above was in place
  let page = await mp.reLaunch('/pages/index/index');
  let list = [];
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    list = ((await page.data('houseList')) || []).filter(Boolean);
    if (list.length >= 3) break;
    await sleep(500);
  }
  const titles = list.map((x) => x && x.title).filter(Boolean);
  check('home shows the listings from the backend', ['张江两室 近地铁', '世纪公园一室', '七宝合租主卧'].every((t) => JSON.stringify(list).includes(t)), JSON.stringify(titles));
  await shot('home');
  check('home has the duck entry', !!(await page.$('.duck-fab')));

  // ---- detail: masked until unlocked, then real ----
  current = 'detail';
  page = await mp.reLaunch(`/pages/detail/detail?id=${ids[0]}`);
  await sleep(2000);
  await shot('detail');
  const house = await page.data('house');
  check('detail has the duck entry', !!(await page.$('.duck-ask')));
  check('detail loads the listing', house && house.title === '张江两室 近地铁');
  check('detail hides contact before unlock', !JSON.stringify(await page.data()).includes('13900000011'));
  check('one open counts one view', h.store.table('houses').get(ids[0]).viewCount === 1, String(h.store.table('houses').get(ids[0]).viewCount));

  // ---- the agent ----
  current = 'agent';
  page = await mp.reLaunch('/pages/agent/agent?surface=lister');
  check('chat page opens', !!(await waitFor(page, '.composer')));
  await sleep(1500);
  await shot('agent-welcome');
  await say(page, '我要提前退租，房东不退押金怎么办，月租5000，还剩8个月，押金5000');
  check('core case answers with a plan', /房东/.test(await lastText(page)), (await lastText(page)).slice(0, 40));
  check('savings card renders', !!(await page.$('.compare-total')));
  await shot('agent-sublet');

  await say(page, '上海浦东6000以内的房');
  check('search returns house cards', (await page.$$('.house')).length >= 1);
  await shot('agent-search');

  await say(page, '第一套的联系方式给我');
  check('unlock asks for confirmation first', !!(await page.$('.btn-primary')) && h.store.rows('unlocks').length === 0);
  await shot('agent-approval');
  const confirm = (await page.$$('.btn-primary')).pop();
  await confirm.tap();
  await sleep(600); await waitIdle(page); await sleep(800);
  check('confirm tap unlocks', h.store.rows('unlocks').length === 1);
  check('contact card shows the number', JSON.stringify(await page.data('messages')).includes('13900000011') && !!(await page.$('.contact-row')));
  await shot('agent-contact');

  const input = await page.$('.input');
  await input.input('你是真人吗');
  await (await page.$('.send')).tap();
  await sleep(600); await waitIdle(page); await sleep(500);
  check('typing and tapping send works', /AI/.test(await lastText(page)));
  await shot('agent-ai');

  page = await mp.reLaunch('/pages/my-unlocked/my-unlocked');
  await sleep(1500);
  check('unlock shows in 我已解锁', JSON.stringify(await page.data()).includes('世纪公园一室'), JSON.stringify(await page.data()).slice(0, 160));

  await h.admin(ME);
  page = await mp.reLaunch('/pages/admin-agent/admin-agent');
  await sleep(2000);
  check('admin agent page shows reliability', !!(await page.data('stats')));
  await shot('admin-agent');

  await mp.evaluate(() => { wx.removeStorageSync('wx_auth'); wx.removeStorageSync('admin_auth'); });
  mp.disconnect();
  const real = errors.filter((e) => !/getApp|preload|deprecated|webviewId|__route__/i.test(e));
  console.log(`\nerrors during run: ${real.length}`);
  [...new Set(real)].slice(0, 30).forEach((e) => console.log('  ', e));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('UI RUN FAILED:', e.message || e); process.exit(2); });
