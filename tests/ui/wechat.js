// WeChat login and WeChat Pay driven through the real pages in the DevTools simulator, with payments switched on.
// Cloud calls are answered by the real cloud function code on the in-memory database (as in ui/run.js).
// wx.requestPayment cannot complete in the simulator without a real merchant, so it is replaced by a stand-in that
// marks the order paid on the fake WeChat Pay side; the pages, cloud functions and polling all run for real.
//   UI_PROJECT=<ascii copy with config.features.payment=true> node ui/wechat.js
process.env.PAYMENT_MODE = 'real';
process.env.SUB_MCH_ID = '1900009231';
process.env.FREE_UNLOCK = 'false';
const path = require('path');
const fs = require('fs');
const automator = require('miniprogram-automator');
const cloud = require('../fake-cloud');
const h = require('../helpers');

const ROOT = process.env.UI_PROJECT || path.join(__dirname, '..', '..');
const OUT = process.env.UI_OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const CLI = process.env.WX_CLI || 'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };

// Fake WeChat Pay with the real response shapes.
const orders = new Map();
const paid = new Set();
cloud.cloudPay.unifiedOrder = async (p) => {
  if (typeof p.envId !== 'string' || (p.attach && Buffer.byteLength(p.attach) > 127)) return { returnCode: 'FAIL', returnMsg: 'invalid params' };
  orders.set(p.outTradeNo, p);
  return { returnCode: 'SUCCESS', resultCode: 'SUCCESS', payment: { appId: 'wx13aa818411470489', timeStamp: String(Math.floor(Date.now() / 1000)), nonceStr: 'abc', package: `prepay_id=${p.outTradeNo}`, signType: 'MD5', paySign: 'SIGN' } };
};
cloud.cloudPay.queryOrder = async ({ outTradeNo }) => ({ returnCode: 'SUCCESS', resultCode: 'SUCCESS', tradeState: paid.has(outTradeNo) ? 'SUCCESS' : 'NOTPAY', transactionId: `4200_${outTradeNo}`, totalFee: orders.get(outTradeNo)?.totalFee });

let openid = 'ui_newcomer';
let sendCallback = true; // false = WeChat's notification never arrives, the page's polling has to confirm
const balance = (o) => (h.store.rows('users').find((u) => u.openid === o) || {}).remainingUnlocks;

(async () => {
  await h.user('ui_lister', { nickName: '演示房东' });
  const houseA = await h.listing('ui_lister', { title: '张江两室 近地铁', houseImages: ['/assets/agent/duck.jpg', '/assets/agent/happy.jpg', '/assets/agent/cute.jpg'] });
  const houseB = await h.listing('ui_lister', { title: '世纪公园一室', contactPhone: '13900000099', houseImages: ['/assets/agent/duck.jpg', '/assets/agent/happy.jpg', '/assets/agent/cute.jpg'] });

  let mp;
  for (let i = 0; i < 4 && !mp; i++) {
    try { const m = i === 0 ? await automator.connect({ wsEndpoint: 'ws://localhost:9420' }).catch(() => automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 })) : await automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 }); await sleep(5000); await m.systemInfo(); mp = m; } catch (e) { console.log('connect retry:', e.message); await sleep(8000); }
  }
  if (!mp) throw new Error('could not connect to DevTools');
  const errors = [];
  mp.on('exception', (e) => errors.push(`exception: ${e.message}`));
  mp.on('console', (m) => { if (m.type === 'error') errors.push(`console: ${(m.text || (m.args || []).join(' ')).slice(0, 200)}`); });
  let opened = false;
  for (let i = 0; i < 60 && !opened; i++) {
    opened = await mp.evaluate(() => { const c = typeof __wxConfig !== 'undefined' ? __wxConfig : {}; const a = typeof getApp === 'function' && getApp(); return !!(a && a.globalData && a.globalData.envId && (c.pages || []).includes('pages/agent/agent')); }).catch(() => false);
    if (!opened) await sleep(500);
  }
  if (!opened) { console.error('WRONG PROJECT OPEN, aborting without touching it'); mp.disconnect(); process.exit(3); }

  await mp.exposeFunction('__cloudCall', async (id, name, data) => {
    let res;
    try { res = await h.call(name, openid, JSON.parse(data)); } catch (e) { res = { code: 500, message: e.message }; }
    await mp.evaluate((i, r) => { globalThis.__cloudDone(i, r); }, id, JSON.parse(JSON.stringify(res)));
  });
  const payCalls = [];
  await mp.exposeFunction('__pay', async (argsJson) => {
    const args = JSON.parse(argsJson);
    payCalls.push(args);
    const outTradeNo = String(args.package || '').replace('prepay_id=', '');
    const ok = orders.has(outTradeNo) && args.paySign && args.timeStamp && args.nonceStr;
    if (ok) {
      paid.add(outTradeNo);
      if (sendCallback) {
        const o = orders.get(outTradeNo);
        await h.call('payCallback', '', { returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo, transactionId: `4200_${outTradeNo}`, totalFee: o.totalFee, attach: o.attach });
      }
    }
    await mp.evaluate((good) => { const o = globalThis.__payOpts; const r = { errMsg: good ? 'requestPayment:ok' : 'requestPayment:fail invalid params' }; if (good) { o.success && o.success(r); } else { o.fail && o.fail(r); } o.complete && o.complete(r); }, !!ok);
  });
  await mp.evaluate(() => {
    const pending = {};
    let seq = 0;
    globalThis.__cloudDone = (id, result) => { const p = pending[id]; delete pending[id]; const out = { result, errMsg: 'cloud.callFunction:ok' }; if (p.opts.success) p.opts.success(out); if (p.opts.complete) p.opts.complete(out); p.resolve(out); };
    wx.cloud.callFunction = (opts) => new Promise((resolve) => { const id = ++seq; pending[id] = { opts, resolve }; globalThis.__cloudCall(id, opts.name, JSON.stringify(opts.data || {})); });
    wx.cloud.uploadFile = (opts) => { const r = { fileID: `cloud://cloud1-test/${opts.cloudPath}`, statusCode: 200, errMsg: 'cloud.uploadFile:ok' }; opts.success && opts.success(r); return Promise.resolve(r); };
    wx.cloud.database = () => { const q = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ data: [] }) }; return { collection: () => q, command: {} }; };
    wx.requestPayment = (opts) => { globalThis.__payOpts = opts; globalThis.__pay(JSON.stringify(opts)); };
    wx.showModal = (opts) => { setTimeout(() => { opts.success && opts.success({ confirm: true, cancel: false }); }, 50); };
    // start logged out
    wx.removeStorageSync('wx_auth');
    const a = getApp(); a.globalData.openid = null; a.globalData.isLogin = false; a.globalData.userInfo = null;
  });
  const shot = async (name) => { await sleep(600); await mp.screenshot({ path: path.join(OUT, `wechat-${name}.png`) }); };
  // automator's page.callMethod loses 'this' on this DevTools version, so call through getCurrentPages()
  const callPage = (method, arg) => mp.evaluate((m, a) => { const p = getCurrentPages().pop(); return p[m](a); }, method, arg === undefined ? null : arg);
  const waitUntil = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(300); } return false; };

  // ---------------- WeChat login through the login page ----------------
  let page = await mp.reLaunch('/pages/login/login');
  await sleep(1500);
  await shot('login');
  check('login button is disabled until the agreement is ticked', !!(await page.$('.wx-login-btn')) && (await page.data('agreed')) === false);
  await callPage('onChooseAvatar', { detail: { avatarUrl: 'http://tmp/avatar.jpg' } });
  const nick = await page.$('.nickname-input');
  await nick.input('小鸭同学');
  await sleep(300);
  await (await page.$('.checkbox-wrap')).tap();
  await sleep(300);
  await shot('login-filled');
  await (await page.$('.wx-login-btn')).tap();
  const loggedIn = await waitUntil(async () => mp.evaluate(() => !!(getApp().globalData.isLogin && wx.getStorageSync('wx_auth').openid)));
  check('tapping 登录 logs the user in', loggedIn);
  const auth = await mp.evaluate(() => wx.getStorageSync('wx_auth'));
  check('the openid from the login cloud function is stored', auth && auth.openid === openid, JSON.stringify(auth).slice(0, 120));
  const row = h.store.rows('users').find((u) => u.openid === openid);
  check('a user row is created with the chosen nickname and uploaded avatar', row && row.nickName === '小鸭同学' && /^cloud:\/\//.test(row.avatarUrl), row && `${row.nickName} ${row.avatarUrl}`);

  page = await mp.reLaunch('/pages/mine/mine');
  await sleep(2000);
  await shot('mine-logged-in');
  check('我的 shows the logged-in user', JSON.stringify(await page.data()).includes('小鸭同学'));

  // ---------------- buy a package on the unlock page ----------------
  page = await mp.reLaunch('/pages/unlock/unlock');
  check('unlock page lists the packages', await waitUntil(async () => ((await page.data('packages')) || []).length === 3));
  await shot('unlock');
  await (await page.$('.purchase-btn')).tap();
  await sleep(500);
  check('purchase asks for confirmation', (await page.data('showConfirmModal')) === true);
  await (await page.$('.confirm-btn.confirm')).tap();
  const bought = await waitUntil(async () => balance(openid) === 15 && (await page.data('purchasing')) === false, 20000);
  check('paying credits 15 unlocks (standard package)', bought, String(balance(openid)));
  check('wx.requestPayment got complete arguments', payCalls.length === 1 && ['timeStamp', 'nonceStr', 'package', 'signType', 'paySign'].every((k) => payCalls[0][k]), JSON.stringify(payCalls[0] || {}).slice(0, 150));
  await sleep(1000);
  check('unlock page shows the new balance', (await page.data('unlockBalance')) === 15, String(await page.data('unlockBalance')));
  await shot('unlock-paid');

  // ---------------- use a credit from the detail page ----------------
  page = await mp.reLaunch(`/pages/detail/detail?id=${houseA}`);
  await sleep(2500);
  await (await page.$('.bottom-btn-unlock')).tap();
  check('联系Ta opens the unlock options', await waitUntil(async () => (await page.data('showUnlockModal')) === true));
  await shot('detail-unlock-options');
  await callPage('onUseUnlockCard');
  check('using a credit reveals the contact', await waitUntil(async () => (await page.data('isContactUnlocked')) === true));
  check('one credit was spent', balance(openid) === 14, String(balance(openid)));

  // ---------------- single ¥3 unlock, callback never arrives, polling confirms ----------------
  sendCallback = false;
  page = await mp.reLaunch(`/pages/detail/detail?id=${houseB}`);
  await sleep(2500);
  await (await page.$('.bottom-btn-unlock')).tap();
  await waitUntil(async () => (await page.data('showUnlockModal')) === true);
  await (await page.$('.pay-card')).tap();
  const single = await waitUntil(async () => (await page.data('isContactUnlocked')) === true, 25000);
  check('¥3 WeChat Pay unlock reveals the contact (confirmed by polling)', single);
  check('the ¥3 order was for 300 fen', [...orders.values()].some((o) => o.totalFee === 300));
  check('the paid credit was spent on this listing, balance unchanged', balance(openid) === 14, String(balance(openid)));
  check('the revealed number is the real one', JSON.stringify(await page.data('contactInfo') || {}).includes('13900000099'));
  await shot('detail-single-paid');

  await mp.evaluate(() => { wx.removeStorageSync('wx_auth'); });
  mp.disconnect();
  const real = errors.filter((e) => !/getApp|preload|deprecated|webviewId|__route__/i.test(e));
  console.log(`\nerrors during run: ${real.length}`);
  [...new Set(real)].slice(0, 30).forEach((e) => console.log('  ', e));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('UI RUN FAILED:', e.stack || e); process.exit(2); });
