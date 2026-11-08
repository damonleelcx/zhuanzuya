// Points (check-in, invite, redeem) and sharing, driven through the real pages in the DevTools simulator.
// Cloud calls are answered by the real cloud function code on the in-memory database (as in ui/run.js).
//   UI_PROJECT=<ascii copy with config.features.payment=true> node ui/growth.js
const path = require('path');
const fs = require('fs');
const automator = require('miniprogram-automator');
const h = require('../helpers');

const ROOT = process.env.UI_PROJECT || path.join(__dirname, '..', '..');
const OUT = process.env.UI_OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const CLI = process.env.WX_CLI || 'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };
const userOf = (o) => h.store.rows('users').find((u) => u.openid === o);
let openid = 'ui_newcomer';

(async () => {
  let mp;
  for (let i = 0; i < 4 && !mp; i++) {
    try {
      const m = i === 0
        ? await automator.connect({ wsEndpoint: 'ws://localhost:9420' }).catch(() => automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 }))
        : await automator.launch({ cliPath: CLI, projectPath: ROOT, trustProject: true, timeout: 90000 });
      await sleep(5000); await m.systemInfo(); mp = m;
    } catch (e) { console.log('connect retry:', e.message); await sleep(8000); }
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
  await mp.evaluate(() => {
    const pending = {};
    let seq = 0;
    globalThis.__cloudDone = (id, result) => { const p = pending[id]; delete pending[id]; const out = { result, errMsg: 'cloud.callFunction:ok' }; if (p.opts.success) p.opts.success(out); if (p.opts.complete) p.opts.complete(out); p.resolve(out); };
    wx.cloud.callFunction = (opts) => new Promise((resolve) => { const id = ++seq; pending[id] = { opts, resolve }; globalThis.__cloudCall(id, opts.name, JSON.stringify(opts.data || {})); });
    wx.cloud.uploadFile = (opts) => { const r = { fileID: `cloud://cloud1-test/${opts.cloudPath}`, statusCode: 200, errMsg: 'cloud.uploadFile:ok' }; opts.success && opts.success(r); return Promise.resolve(r); };
    wx.cloud.database = () => { const q = { where: () => q, orderBy: () => q, limit: () => q, get: async () => ({ data: [] }) }; return { collection: () => q, command: {} }; };
    wx.showModal = (opts) => { setTimeout(() => { opts.success && opts.success({ confirm: true, cancel: false }); }, 50); };
  });
  const shot = async (name) => { await sleep(600); await mp.screenshot({ path: path.join(OUT, `growth-${name}.png`) }); };
  const waitUntil = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(300); } return false; };
  // automator's page.callMethod loses 'this' on this DevTools version, so call through getCurrentPages()
  const callPage = (method, arg) => mp.evaluate((m, a) => { const p = getCurrentPages().pop(); return p[m](a); }, method, arg === undefined ? null : arg);
  const CODE = /^[A-HJ-NP-Z2-9]{8}$/;

  // ---------------- points card on 我的 ----------------
  await h.user(openid, { nickName: '小鸭同学' });
  await mp.evaluate((o) => { wx.removeStorageSync('inviter_code'); wx.setStorageSync('wx_auth', { openid: o, userInfo: { nickName: '小鸭同学' }, loginTime: Date.now() }); const a = getApp(); a.globalData.openid = o; a.globalData.isLogin = true; a.globalData.userInfo = { nickName: '小鸭同学' }; }, openid);
  let page = await mp.reLaunch('/pages/mine/mine');
  check('我的 shows the points card', await waitUntil(async () => !!(await page.$('.growth-card'))));
  const g0 = await page.data('growth');
  check('the invite code reaches globalData', CODE.test(await mp.evaluate(() => getApp().globalData.inviteCode)));
  await shot('before');
  await (await page.$('.checkin-btn')).tap();
  check('check-in adds a point', await waitUntil(async () => ((await page.data('growth')) || {}).points === 1));
  check('the button turns into 今日已签到', (await page.data('growth')).checkedInToday === true);
  await callPage('onCheckinTap');
  await sleep(800);
  check('a second tap earns nothing', userOf(openid).points === 1);
  userOf(openid).points = 12;
  await callPage('loadGrowth');
  await sleep(600);
  await callPage('onRedeemTap');
  check('10 points buy 1 unlock', await waitUntil(async () => userOf(openid).remainingUnlocks === 1 && userOf(openid).points === 2));
  await shot('after');
  const share = await mp.evaluate(() => getCurrentPages().pop().onShareAppMessage());
  check('the share path carries the invite code', share.path === `/pages/index/index?inviter=${g0.inviteCode}`, share.path);
  check('the share title never mentions a reward', !/积分|奖励|红包|领取/.test(share.title), share.title);
  const tl = await mp.evaluate(() => getCurrentPages().pop().onShareTimeline());
  check('the Moments query carries the invite code', tl.query === `inviter=${g0.inviteCode}`, tl.query);

  // ---------------- a new user arriving through that link ----------------
  openid = 'ui_friend';
  await mp.evaluate((code) => { wx.removeStorageSync('wx_auth'); const a = getApp(); a.globalData.isLogin = false; a.globalData.openid = null; a.onShow({ query: { inviter: code } }); }, g0.inviteCode);
  check('the app remembers the inviter from the link', (await mp.evaluate(() => wx.getStorageSync('inviter_code'))) === g0.inviteCode);
  page = await mp.reLaunch('/pages/login/login');
  await sleep(1200);
  await callPage('onChooseAvatar', { detail: { avatarUrl: 'http://tmp/f.jpg' } });
  await (await page.$('.nickname-input')).input('新朋友');
  await (await page.$('.checkbox-wrap')).tap();
  await (await page.$('.wx-login-btn')).tap();
  check('the friend signs up', await waitUntil(async () => !!userOf('ui_friend')));
  await sleep(800);
  const inviter = userOf('ui_newcomer'); const friend = userOf('ui_friend');
  check('inviter +10, friend +5', inviter.points === 12 && friend.points === 5, `${inviter.points}/${friend.points}`);
  check('the pending code is cleared after login', !(await mp.evaluate(() => wx.getStorageSync('inviter_code'))));

  // ---------------- home page sharing ----------------
  page = await mp.reLaunch('/pages/index/index');
  await sleep(1500);
  const home = await mp.evaluate(() => getCurrentPages().pop().onShareAppMessage());
  check('the home page shares with the sharer\'s code', /^\/pages\/index\/index\?inviter=[A-HJ-NP-Z2-9]{8}$/.test(home.path), home.path);

  await mp.evaluate(() => { wx.removeStorageSync('wx_auth'); });
  mp.disconnect();
  const real = errors.filter((e) => !/getApp|preload|deprecated|webviewId|__route__|超时/i.test(e));
  console.log(`\nerrors during run: ${real.length}`);
  [...new Set(real)].slice(0, 30).forEach((e) => console.log('  ', e));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('UI RUN FAILED:', e.stack || e); process.exit(2); });
