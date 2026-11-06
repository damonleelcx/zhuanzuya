// Regression tests for the bugs found in the existing cloud functions. Each test states what used to go wrong.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { store, call, user, admin, listing, listingInput, addDays } = require('./helpers');

beforeEach(async () => { store.reset(); await user('lister'); await user('seeker'); });

test('public list and detail never expose contract photos, gesture video, verify code or openid', async () => {
  const id = await listing('lister');
  const list = await call('house', 'seeker', { action: 'list', city: '上海' });
  assert.equal(list.data.list.length, 1);
  for (const h of [list.data.list[0], (await call('house', 'seeker', { action: 'detail', id })).data]) {
    for (const k of ['contractImages', 'gestureVideo', 'verifyCode', 'publisherOpenid', 'contactName']) assert.equal(h[k], undefined, k);
    assert.equal(h.contactPhone, '139****0011');
    assert.equal(h.contactWechat, '****');
    assert.equal(h.isVerified, true);
  }
});
test('owner still sees everything on their own listing', async () => {
  const id = await listing('lister');
  const d = (await call('house', 'lister', { action: 'detail', id })).data;
  assert.equal(d.contactPhone, '13900000011');
  assert.deepEqual(d.contractImages, ['cloud://contract.jpg']);
  assert.equal(d.isOwner, true);
});
test('publishing with only WeChat no longer stores the string "undefined" as a phone', async () => {
  const id = await listing('lister', { contactPhone: undefined });
  assert.equal(store.table('houses').get(id).contactPhone, '');
  assert.equal((await call('house', 'seeker', { action: 'detail', id })).data.contactPhone, null);
});
test('publisher name comes from the publisher, not empty', async () => {
  await user('lister', { nickName: '房东小王' });
  const id = await listing('lister');
  assert.equal((await call('house', 'seeker', { action: 'detail', id })).data.publisherName, '房东小王');
});
test('a missing listing is a 404, not a 500', async () => {
  const r = await call('house', 'seeker', { action: 'detail', id: 'nope' });
  assert.equal(r.code, 404);
});
test('pending and rejected listings are not public', async () => {
  const id = await listing('lister', { description: '看房前请先交定金给我' });
  assert.equal(store.table('houses').get(id).status, 'pending');
  assert.equal((await call('house', 'seeker', { action: 'detail', id })).code, 404);
  assert.equal((await call('house', 'seeker', { action: 'list' })).data.total, 0);
});
test('blocked words are refused on the server', async () => {
  const r = await call('house', 'lister', listingInput({ description: '代孕勿扰' }));
  assert.equal(r.code, 87014);
});
test('one open counts one view, and detail alone counts none', async () => {
  const id = await listing('lister');
  await call('house', 'seeker', { action: 'detail', id });
  await call('house', 'seeker', { action: 'view', id });
  await call('house', 'lister', { action: 'view', id });
  assert.equal(store.table('houses').get(id).viewCount, 1);
});
test('users cannot self-assign staff badges', async () => {
  const id = await listing('lister', { tags: ['官方代发', '近地铁'], isOfficial: true });
  const h = store.table('houses').get(id);
  assert.deepEqual(h.tags, ['近地铁']);
  assert.equal(h.isOfficial, false);
});
test('the owner cannot put an admin-rejected listing straight back online, by any route', async () => {
  await admin('boss');
  for (const relist of [
    (id) => call('house', 'lister', { action: 'reOnShelf', houseId: id }),
    (id) => call('user', 'lister', { action: 'rePublishHouse', houseId: id }),
    (id) => call('user', 'lister', { action: 'updateHouse', houseData: { houseId: id, title: '改个名字' } }),
  ]) {
    const id = await listing('lister');
    await call('house', 'boss', { action: 'adminUpdate', houseId: id, status: 'rejected', rejectReason: '虚假' });
    const r = await relist(id);
    assert.equal(r.code, 0, r.message);
    assert.equal(store.table('houses').get(id).status, 'pending');
  }
});
test('one user repeating a report cannot take a listing down, three different users can', async () => {
  const id = await listing('lister');
  for (let i = 0; i < 3; i++) await call('house', 'seeker', { action: 'reportHouse', houseId: id, reason: '虚假' });
  assert.equal(store.table('houses').get(id).status, 'approved');
  await user('r2'); await user('r3');
  await call('house', 'r2', { action: 'reportHouse', houseId: id, reason: '虚假' });
  await call('house', 'r3', { action: 'reportHouse', houseId: id, reason: '虚假' });
  const h = store.table('houses').get(id);
  assert.equal(h.status, 'pending');
  assert.equal(h.moderationHold, true);
  // and the suspended owner is not stuck
  const u = await call('user', 'lister', { action: 'updateHouse', houseData: { houseId: id, description: '补充说明，房东同意转租' } });
  assert.equal(u.code, 0, u.message);
});
test('delete is idempotent, hides the listing and does not double-decrement the count', async () => {
  const id = await listing('lister');
  const count = () => store.rows('users').find((u) => u.openid === 'lister').houseCount;
  assert.equal(count(), 1);
  await call('house', 'lister', { action: 'delete', houseId: id });
  await call('house', 'lister', { action: 'delete', houseId: id });
  assert.equal(count(), 0);
  assert.equal((await call('user', 'lister', { action: 'getMyHouses' })).data.total, 0);
});
test('remaining days come from the lease end date, not a stale snapshot, and lapsed leases leave the feed', async () => {
  const id = await listing('lister', { remainingDays: 999 });
  const days = (await call('house', 'seeker', { action: 'detail', id })).data.remainingDays;
  assert.ok(days >= 199 && days <= 201, String(days));
  store.table('houses').get(id).expiryDate = addDays(-1);
  assert.equal((await call('house', 'seeker', { action: 'list' })).data.total, 0);
});
test('top listings sort first', async () => {
  const a = await listing('lister', { title: 'A' });
  await listing('lister', { title: 'B' });
  store.table('houses').get(a).isTop = true;
  assert.equal((await call('house', 'seeker', { action: 'list' })).data.list[0].title, 'A');
});
test('keyword search treats regex characters literally', async () => {
  await listing('lister');
  const r = await call('house', 'seeker', { action: 'list', keyword: '.*' });
  assert.equal(r.code, 0);
  assert.equal(r.data.total, 0);
});
test('free-mode unlock works and reveals the real contact (it used to throw inside the transaction)', async () => {
  const id = await listing('lister');
  const r = await call('unlock', 'seeker', { action: 'unlock', houseId: id });
  assert.equal(r.code, 0, r.message);
  assert.equal(r.data.contactPhone, '13900000011');
  assert.equal(r.data.isFirstUnlock, true);
  const again = await call('unlock', 'seeker', { action: 'unlock', houseId: id });
  assert.equal(again.data.isFirstUnlock, false);
  assert.equal(store.rows('unlocks').length, 1);
  assert.equal(store.table('houses').get(id).unlockCount, 1);
  const mine = await call('unlock', 'seeker', { action: 'myUnlockList' });
  assert.equal(mine.data.list[0].contactPhone, '13900000011');
  assert.equal(store.rows('unlocks')[0].contactPhone, undefined, 'no second plaintext copy');
});
test('a taken-down listing cannot be newly unlocked', async () => {
  const id = await listing('lister');
  await call('house', 'lister', { action: 'offShelf', houseId: id });
  assert.equal((await call('unlock', 'seeker', { action: 'unlock', houseId: id })).code, 410);
});
test('seeker contact stays on the server until the lister unlocks it', async () => {
  const id = await listing('lister');
  const add = await call('interest', 'seeker', { action: 'add', houseId: id, seekerPhone: '13800000022' });
  assert.equal(add.code, 0, add.message);
  const before = await call('interest', 'lister', { action: 'allMyHouseIntentions' });
  assert.equal(before.code, 0, before.message);
  assert.equal(before.data.list[0].seekerPhone, undefined);
  assert.equal(before.data.list[0].contactInfo, null);
  const un = await call('unlock', 'lister', { action: 'unlockSeeker', interestId: add.data.interestId });
  assert.equal(un.code, 0, un.message);
  assert.equal(un.data.contactPhone, '13800000022');
  const after = await call('interest', 'lister', { action: 'allMyHouseIntentions' });
  assert.equal(after.data.list[0].contactInfo.phone, '13800000022');
});
test('viewing the leads page marks them seen, so "owner viewed" can become true', async () => {
  const id = await listing('lister');
  await call('interest', 'seeker', { action: 'add', houseId: id, seekerPhone: '13800000022' });
  await call('interest', 'lister', { action: 'allMyHouseIntentions' });
  assert.equal((await call('interest', 'seeker', { action: 'myList' })).data.list[0].isOwnerViewed, true);
});
test('interest on your own or an offline listing is refused', async () => {
  const id = await listing('lister');
  assert.equal((await call('interest', 'lister', { action: 'add', houseId: id, seekerPhone: '13800000022' })).code, 400);
  await call('house', 'lister', { action: 'offShelf', houseId: id });
  assert.equal((await call('interest', 'seeker', { action: 'add', houseId: id, seekerPhone: '13800000022' })).code, 404);
});
test('balance reads the field payments actually write', async () => {
  store.rows('users').find((u) => u.openid === 'seeker').remainingUnlocks = 7;
  assert.equal((await call('user', 'seeker', { action: 'getBalance' })).data.balance, 7);
});
test('a client cannot claim payment with an invented transaction id', async () => {
  delete process.env.PAYMENT_MODE;
  store.table('payments').set('o1', { _id: 'o1', openid: 'seeker', orderId: 'zz1', status: 'pending', unlocks: 5, priceFen: 990 });
  const r = await call('payment', 'seeker', { action: 'confirmPayment', orderId: 'o1', transactionId: 'wx_12345' });
  assert.equal(r.code, 0);
  assert.equal(store.table('payments').get('o1').status, 'pending');
  assert.equal(store.rows('users').find((u) => u.openid === 'seeker').remainingUnlocks, 0);
});
test('the payment callback credits exactly once, and refuses a wrong amount', async () => {
  store.table('payments').set('o1', { _id: 'o1', openid: 'seeker', orderId: 'zz1', status: 'pending', unlocks: 5, priceFen: 990 });
  const bad = await call('payCallback', '', { outTradeNo: 'zz1', transactionId: 't', tradeState: 'SUCCESS', totalFee: 1 });
  assert.equal(bad.errcode, 0);
  assert.equal(store.table('payments').get('o1').status, 'pending');
  for (let i = 0; i < 2; i++) await call('payCallback', '', { outTradeNo: 'zz1', transactionId: 't', tradeState: 'SUCCESS', totalFee: 990 });
  assert.equal(store.table('payments').get('o1').status, 'paid');
  assert.equal(store.rows('users').find((u) => u.openid === 'seeker').remainingUnlocks, 5);
});
test('admin actions need admins membership, plus the password when one is configured', async () => {
  const id = await listing('lister');
  assert.equal((await call('house', 'seeker', { action: 'adminList', adminPassword: 'x' })).code, 403);
  await admin('boss');
  assert.equal((await call('house', 'boss', { action: 'adminList' })).code, 0);
  process.env.ADMIN_PASSWORD = 'secret';
  try {
    assert.equal((await call('house', 'boss', { action: 'adminList', adminPassword: 'wrong' })).code, 403);
    assert.equal((await call('house', 'boss', { action: 'adminList', adminPassword: 'secret' })).code, 0);
    assert.equal((await call('house', 'seeker', { action: 'adminList', adminPassword: 'secret' })).code, 403);
  } finally { delete process.env.ADMIN_PASSWORD; }
  assert.equal((await call('house', 'boss', { action: 'adminUpdate', houseId: id, status: 'nonsense' })).code, 400);
});
test('backfillSubway and init-db are closed to ordinary users', async () => {
  assert.equal((await call('house', 'seeker', { action: 'backfillSubway' })).code, 403);
  assert.equal((await call('init-db', 'seeker', { action: 'clearSeed' })).code, 403);
  assert.equal((await call('init-db', '', { action: 'init' })).code, 0);
});
test('blocked accounts cannot log in or publish', async () => {
  store.rows('users').find((u) => u.openid === 'seeker').isBlocked = true;
  assert.equal((await call('login', 'seeker', {})).code, 403);
  assert.equal((await call('house', 'seeker', listingInput())).code, 403);
});
