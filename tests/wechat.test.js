// End-to-end WeChat login and WeChat Pay, with payments switched on (real mode, credits charged).
// cloudPay is faked with the response shapes and field limits of the real wx-server-sdk, so a
// mismatch between our code and what WeChat sends or accepts fails here instead of in production.
process.env.PAYMENT_MODE = 'real';
process.env.SUB_MCH_ID = '1900009231';
process.env.FREE_UNLOCK = 'false';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const cloud = require('./fake-cloud');
const { store, call, user, listing } = require('./helpers');

const bytes = (s) => Buffer.byteLength(String(s), 'utf8');
let orders; // outTradeNo -> unifiedOrder input
let wxState; // outTradeNo -> what WeChat Pay knows about the order
let failNextOrder;

cloud.cloudPay.unifiedOrder = async (p) => {
  // Limits from the WeChat Pay v2 unifiedorder API that cloudPay wraps.
  for (const k of ['body', 'outTradeNo', 'spbillCreateIp', 'subMchId', 'totalFee', 'envId', 'functionName', 'nonceStr', 'tradeType']) {
    assert.ok(p[k] !== undefined && p[k] !== '', `unifiedOrder: ${k} is required`);
  }
  assert.equal(typeof p.envId, 'string', 'envId must be a string, not cloud.DYNAMIC_CURRENT_ENV');
  assert.ok(bytes(p.body) <= 128, 'body over 128 bytes');
  assert.ok(/^[0-9A-Za-z_\-|*@]{1,32}$/.test(p.outTradeNo), `outTradeNo invalid: ${p.outTradeNo}`);
  assert.ok(bytes(p.nonceStr) <= 32, 'nonceStr over 32 bytes');
  assert.ok(!p.attach || bytes(p.attach) <= 127, `attach is ${bytes(p.attach)} bytes, WeChat allows 127`);
  assert.ok(Number.isInteger(p.totalFee) && p.totalFee > 0, 'totalFee must be a positive integer in fen');
  assert.equal(p.functionName, 'payCallback');
  if (failNextOrder) { failNextOrder = false; return { returnCode: 'SUCCESS', resultCode: 'FAIL', errCode: 'NOAUTH', errCodeDes: '商户无此接口权限' }; }
  orders.set(p.outTradeNo, p);
  wxState.set(p.outTradeNo, { tradeState: 'NOTPAY' });
  return {
    returnCode: 'SUCCESS', resultCode: 'SUCCESS', subMchId: p.subMchId, nonceStr: 'n',
    payment: { appId: 'wx13aa818411470489', timeStamp: '1700000000', nonceStr: 'abc', package: 'prepay_id=wx2017', signType: 'MD5', paySign: 'SIGN' },
  };
};
cloud.cloudPay.queryOrder = async (p) => {
  assert.ok(p.outTradeNo && p.subMchId && p.nonceStr, 'queryOrder needs outTradeNo, subMchId, nonceStr');
  const o = orders.get(p.outTradeNo);
  const s = wxState.get(p.outTradeNo) || { tradeState: 'NOTPAY' };
  return { returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo: p.outTradeNo, totalFee: o && o.totalFee, ...s };
};
cloud.cloudPay.refund = async (p) => {
  assert.ok(p.subMchId && p.nonceStr && p.outRefundNo && p.totalFee && p.refundFee, 'refund missing a required field');
  return { returnCode: 'SUCCESS', resultCode: 'SUCCESS' };
};

// What wx.requestPayment receives on the client: the unlock and detail pages read data.paymentParams.
const requestPaymentArgs = (r) => {
  const p = r.data.paymentParams;
  for (const k of ['timeStamp', 'nonceStr', 'package', 'signType', 'paySign']) assert.ok(p && p[k], `wx.requestPayment would get no ${k}`);
  return p;
};
// The user pays, then WeChat calls payCallback with the real notification shape (no tradeState).
const userPays = (outTradeNo) => { wxState.set(outTradeNo, { tradeState: 'SUCCESS', transactionId: `4200${Date.now()}` }); };
const wechatNotifies = (outTradeNo, over = {}) => {
  const o = orders.get(outTradeNo);
  return call('payCallback', '', {
    returnCode: 'SUCCESS', resultCode: 'SUCCESS', outTradeNo, transactionId: wxState.get(outTradeNo).transactionId,
    totalFee: o.totalFee, cashFee: o.totalFee, subMchId: o.subMchId, attach: o.attach, tradeType: 'JSAPI', ...over,
  });
};
const balance = (openid) => store.rows('users').find((u) => u.openid === openid).remainingUnlocks;

beforeEach(async () => {
  store.reset(); orders = new Map(); wxState = new Map(); failNextOrder = false;
  await user('lister'); await user('seeker');
});

// ---------------- WeChat login ----------------
test('login: a new WeChat user is created from their openid with the avatar and nickname they chose', async () => {
  const r = await call('login', 'o_new', { userInfo: { nickName: '小鸭', avatarUrl: 'cloud://avatars/1.jpg' }, customAvatarUrl: 'cloud://avatars/1.jpg', customNickName: '小鸭' });
  assert.equal(r.code, 0);
  assert.equal(r.data.openid, 'o_new');
  assert.equal(r.data.userRecord.nickName, '小鸭');
  assert.equal(r.data.userRecord.avatarUrl, 'cloud://avatars/1.jpg');
  assert.equal(r.data.userRecord.unlockBalance, 0);
  const rows = store.rows('users').filter((u) => u.openid === 'o_new');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].appid, 'wx13aa818411470489');
});
test('login: logging in again reuses the same account, and silent login keeps the chosen profile', async () => {
  await call('login', 'o_new', { customNickName: '小鸭', customAvatarUrl: 'cloud://a.jpg' });
  const silent = await call('login', 'o_new', {});
  assert.equal(silent.code, 0);
  assert.equal(silent.data.userRecord.nickName, '小鸭');
  assert.equal(silent.data.userRecord.avatarUrl, 'cloud://a.jpg');
  await call('login', 'o_new', { customNickName: '新名字' });
  assert.equal(store.rows('users').filter((u) => u.openid === 'o_new').length, 1);
  assert.equal(store.rows('users').find((u) => u.openid === 'o_new').nickName, '新名字');
});
test('login: updateProfile changes the avatar and nickname', async () => {
  const r = await call('login', 'seeker', { action: 'updateProfile', customAvatarUrl: 'cloud://b.jpg', customNickName: '改名' });
  assert.equal(r.code, 0);
  assert.equal(r.data.nickName, '改名');
  assert.equal(r.data.avatarUrl, 'cloud://b.jpg');
});
test('login: the response never leaks other fields of the user record', async () => {
  const r = await call('login', 'seeker', {});
  for (const k of ['openid', 'unionid', 'appid', 'isBlocked']) assert.equal(r.data.userRecord[k], undefined, k);
});

// ---------------- WeChat Pay: unlock packages ----------------
test('pay: buying a package returns valid wx.requestPayment args, the callback credits it, and credits are spent on unlock', async () => {
  const houseId = await listing('lister');
  // With payments on and no credits, unlocking is refused.
  assert.equal((await call('unlock', 'seeker', { action: 'unlock', houseId })).code, 402);

  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'standard' });
  assert.equal(r.code, 0, r.message);
  assert.equal(r.data.isMock, false);
  requestPaymentArgs(r);
  assert.equal(orders.get(r.data.outTradeNo).totalFee, 2490);

  userPays(r.data.outTradeNo);
  const cb = await wechatNotifies(r.data.outTradeNo);
  assert.deepEqual(cb, { errcode: 0, errmsg: 'OK' });
  assert.equal(store.table('payments').get(r.data.orderId).status, 'paid');
  assert.equal(balance('seeker'), 15);

  // The client then polls queryOrder, which sees it paid.
  const q = await call('payment', 'seeker', { action: 'queryOrder', orderId: r.data.orderId, outTradeNo: r.data.outTradeNo });
  assert.equal(q.data.status, 'paid');

  const u = await call('unlock', 'seeker', { action: 'unlock', houseId });
  assert.equal(u.code, 0);
  assert.equal(u.data.contactPhone, '13900000011');
  assert.equal(u.data.remainingUnlocks, 14);
  // Unlocking the same listing again is free.
  await call('unlock', 'seeker', { action: 'unlock', houseId });
  assert.equal(balance('seeker'), 14);
});
test('pay: WeChat retrying the callback does not credit twice', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  userPays(r.data.outTradeNo);
  for (let i = 0; i < 3; i++) assert.equal((await wechatNotifies(r.data.outTradeNo)).errcode, 0);
  assert.equal(balance('seeker'), 5);
});
test('pay: callback and the client poll racing each other credit once', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  userPays(r.data.outTradeNo);
  await call('payment', 'seeker', { action: 'queryOrder', orderId: r.data.orderId });
  await wechatNotifies(r.data.outTradeNo);
  assert.equal(balance('seeker'), 5);
});
test('pay: a failed or tampered notification credits nothing', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'premium' });
  userPays(r.data.outTradeNo);
  await wechatNotifies(r.data.outTradeNo, { resultCode: 'FAIL' });
  await wechatNotifies(r.data.outTradeNo, { totalFee: 1 });
  await wechatNotifies(r.data.outTradeNo, { totalFee: '1' });
  assert.equal(balance('seeker'), 0);
  // attach pointing at another order does not let one payment pay for a different order
  const other = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  await wechatNotifies(r.data.outTradeNo, { attach: JSON.stringify({ dbOrderId: other.data.orderId }) });
  assert.equal(store.table('payments').get(other.data.orderId).status, 'pending');
  assert.equal(store.table('payments').get(r.data.orderId).status, 'paid');
  assert.equal(balance('seeker'), 30);
});
test('pay: a notification with totalFee as a string still credits', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  userPays(r.data.outTradeNo);
  await wechatNotifies(r.data.outTradeNo, { totalFee: '990' });
  assert.equal(balance('seeker'), 5);
});
test('pay: if the callback never arrives, the client poll confirms it with WeChat', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  let q = await call('payment', 'seeker', { action: 'queryOrder', orderId: r.data.orderId });
  assert.equal(q.data.status, 'pending');
  assert.equal(balance('seeker'), 0);
  userPays(r.data.outTradeNo);
  q = await call('payment', 'seeker', { action: 'queryOrder', orderId: r.data.orderId, outTradeNo: r.data.outTradeNo });
  assert.equal(q.data.status, 'paid');
  assert.equal(balance('seeker'), 5);
});
test('pay: cancelling then the order closing credits nothing', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  wxState.set(r.data.outTradeNo, { tradeState: 'CLOSED' });
  const q = await call('payment', 'seeker', { action: 'queryOrder', orderId: r.data.orderId });
  assert.equal(q.data.status, 'closed');
  assert.equal(balance('seeker'), 0);
});
test('pay: the client cannot confirm a real payment itself, and cannot read another user\'s order', async () => {
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  const c = await call('payment', 'seeker', { action: 'confirmPayment', orderId: r.data.orderId, transactionId: 'fake' });
  assert.equal(c.data.needQuery, true);
  assert.equal(balance('seeker'), 0);
  assert.equal((await call('payment', 'lister', { action: 'queryOrder', orderId: r.data.orderId })).code, 403);
});
test('pay: when WeChat refuses the order, the user gets a clear error and the order is marked failed', async () => {
  failNextOrder = true;
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  assert.equal(r.code, 500);
  const row = store.rows('payments')[0];
  assert.equal(row.status, 'failed');
  assert.match(row.failReason, /商户无此接口权限/);
});
test('pay: unknown package and logged-out callers are refused', async () => {
  assert.equal((await call('payment', 'seeker', { action: 'purchase', packageId: 'gold' })).code, 400);
  assert.equal((await call('payment', '', { action: 'purchase', packageId: 'basic' })).code, 401);
});

// ---------------- WeChat Pay: single ¥3 unlock ----------------
test('pay: single ¥3 unlock goes order -> pay -> confirm -> unlock, then cannot be bought twice', async () => {
  const houseId = await listing('lister');
  const r = await call('payment', 'seeker', { action: 'singlePurchase', houseId });
  assert.equal(r.code, 0, r.message);
  requestPaymentArgs(r);
  assert.equal(orders.get(r.data.outTradeNo).totalFee, 300);
  userPays(r.data.outTradeNo);
  await wechatNotifies(r.data.outTradeNo);
  assert.equal(balance('seeker'), 1);
  const u = await call('unlock', 'seeker', { action: 'unlock', houseId });
  assert.equal(u.code, 0);
  assert.equal(u.data.contactWechat, 'lister_wx');
  assert.equal(balance('seeker'), 0);
  assert.equal((await call('payment', 'seeker', { action: 'singlePurchase', houseId })).code, 409);
});
test('pay: a lister pays ¥3 to unlock an interested seeker', async () => {
  const houseId = await listing('lister');
  await call('interest', 'seeker', { action: 'add', houseId, seekerPhone: '13800000022' });
  const interestId = store.rows('interests')[0]._id;
  assert.equal((await call('unlock', 'lister', { action: 'unlockSeeker', interestId })).code, 402);
  const r = await call('payment', 'lister', { action: 'singlePurchase', houseId });
  assert.equal(r.code, 0, r.message);
  userPays(r.data.outTradeNo);
  await wechatNotifies(r.data.outTradeNo);
  const u = await call('unlock', 'lister', { action: 'unlockSeeker', interestId });
  assert.equal(u.code, 0, u.message);
  assert.equal(balance('lister'), 0);
});

// ---------------- Refund ----------------
test('pay: an admin refund calls WeChat and takes the credits back', async () => {
  store.table('admins').set('a1', { _id: 'a1', openid: 'lister', status: 'active' });
  const r = await call('payment', 'seeker', { action: 'purchase', packageId: 'basic' });
  userPays(r.data.outTradeNo);
  await wechatNotifies(r.data.outTradeNo);
  assert.equal((await call('payment', 'seeker', { action: 'refund', orderId: r.data.orderId, reason: 'x' })).code, 403);
  const rf = await call('payment', 'lister', { action: 'refund', orderId: r.data.orderId, reason: '误购' });
  assert.equal(rf.code, 0, rf.message);
  assert.equal(store.table('payments').get(r.data.orderId).status, 'refunded');
  assert.equal(balance('seeker'), 0);
});
