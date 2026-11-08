// Points: daily check-in, invite rewards for new sign-ups, and redeeming points for unlocks.
// Nothing is earned by the act of sharing (WeChat bans 诱导分享).
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { store, call, user } = require('./helpers');

const FN = path.join(__dirname, '..', 'miniprogram', 'cloudfunctions');
const growthFor = (fn) => require(path.join(FN, fn, 'growth.js'))(require('./fake-cloud').database());
const u = (openid) => store.rows('users').find((x) => x.openid === openid);
const codeOf = async (openid) => (await call('user', openid, { action: 'growthStatus' })).data.inviteCode;

beforeEach(async () => { store.reset(); await user('alice'); });

test('the growth module is the same file in login and user', () => {
  const a = fs.readFileSync(path.join(FN, 'login', 'growth.js'), 'utf8').replace(/\r\n/g, '\n');
  const b = fs.readFileSync(path.join(FN, 'user', 'growth.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(a, b);
});

test('login returns an opaque invite code, stable across logins, never the openid', async () => {
  const r1 = await call('login', 'bob', { customNickName: 'bob' });
  const r2 = await call('login', 'bob', {});
  assert.match(r1.data.userRecord.inviteCode, /^[A-HJ-NP-Z2-9]{8}$/);
  assert.equal(r1.data.userRecord.inviteCode, r2.data.userRecord.inviteCode);
  assert.ok(!r1.data.userRecord.inviteCode.includes('bob'));
});

test('a new user who signs up through a link rewards both sides once', async () => {
  const code = await codeOf('alice');
  await call('login', 'bob', { customNickName: 'bob', inviteCode: code });
  assert.equal(u('alice').points, 10);
  assert.equal(u('alice').invitedCount, 1);
  assert.equal(u('bob').points, 5);
  // logging in again with the same code changes nothing
  await call('login', 'bob', { inviteCode: code });
  assert.equal(u('alice').points, 10);
  assert.equal(u('bob').points, 5);
});

test('existing users, self-invites, unknown and malformed codes earn nothing', async () => {
  const code = await codeOf('alice');
  await user('carol');
  await call('login', 'carol', { inviteCode: code }); // carol already had an account
  await call('login', 'alice', { inviteCode: code }); // self
  await call('login', 'dave', { customNickName: 'd', inviteCode: 'ZZZZZZZZ' });
  await call('login', 'erin', { customNickName: 'e', inviteCode: { $ne: '' } });
  assert.equal(u('alice').points || 0, 0);
  assert.equal(u('carol').points || 0, 0);
  assert.equal(u('dave').points || 0, 0);
  assert.equal(u('erin').points || 0, 0);
  assert.equal(store.rows('invites').length, 0);
});

test('the inviter is capped per day but the new user still gets their points', async () => {
  process.env.INVITE_DAILY_CAP = '2';
  try {
    const code = await codeOf('alice');
    for (const n of ['b1', 'b2', 'b3']) await call('login', n, { customNickName: n, inviteCode: code });
    assert.equal(u('alice').points, 20);
    assert.equal(u('alice').invitedCount, 3);
    assert.equal(u('b3').points, 5);
  } finally { delete process.env.INVITE_DAILY_CAP; }
});

test('check-in once per China day; double taps earn once', async () => {
  const [a, b] = await Promise.all([call('user', 'alice', { action: 'checkin' }), call('user', 'alice', { action: 'checkin' })]);
  assert.deepEqual([a.code, b.code].sort(), [0, 409]);
  assert.equal(u('alice').points, 1);
  const s = (await call('user', 'alice', { action: 'growthStatus' })).data;
  assert.equal(s.checkedInToday, true);
  assert.equal(s.streak, 1);
});

test('the streak grows on consecutive days, pays a bonus on day 7, and resets after a gap', async () => {
  const g = growthFor('user');
  const day = (n) => new Date(Date.UTC(2026, 10, 1, 4) + n * 864e5); // 12:00 in Shanghai
  for (let i = 0; i < 7; i++) assert.equal((await g.checkin('alice', day(i))).code, 0);
  assert.equal(u('alice').checkinStreak, 7);
  assert.equal(u('alice').points, 7 + 3);
  await g.checkin('alice', day(9)); // missed two days
  assert.equal(u('alice').checkinStreak, 1);
  assert.equal((await g.status('alice', day(12))).streak, 0);
});

test('the China day boundary is midnight in Shanghai, not UTC', async () => {
  const g = growthFor('user');
  // 15:59 UTC = 23:59 Shanghai, then 16:01 UTC = 00:01 the next Shanghai day
  assert.equal((await g.checkin('alice', new Date(Date.UTC(2026, 10, 1, 15, 59)))).code, 0);
  assert.equal((await g.checkin('alice', new Date(Date.UTC(2026, 10, 1, 16, 1)))).code, 0);
  assert.equal(u('alice').checkinStreak, 2);
});

test('redeeming points buys one unlock and cannot overdraw under concurrency', async () => {
  u('alice').points = 25;
  const results = await Promise.all([1, 2, 3].map(() => call('user', 'alice', { action: 'redeemPoints' })));
  assert.deepEqual(results.map((r) => r.code).sort(), [0, 0, 402]);
  assert.equal(u('alice').points, 5);
  assert.equal(u('alice').remainingUnlocks, 2);
  assert.equal(store.rows('points_log').filter((l) => l.reason === 'redeem_unlock').length, 2);
});

test('growth actions need a logged-in user', async () => {
  assert.equal((await call('user', '', { action: 'growthStatus' })).code, 404);
  assert.equal((await call('user', '', { action: 'checkin' })).code, 404);
});

test('the growth collections are created on first use, so a fresh environment needs no init step', async () => {
  const created = [];
  const cloud = require('./fake-cloud');
  const real = cloud.database;
  const db = real();
  const orig = db.createCollection;
  db.createCollection = async (n) => { created.push(n); return orig(n); };
  const g = require(path.join(FN, 'user', 'growth.js'))(db);
  await g.checkin('alice');
  await g.checkin('alice');
  assert.deepEqual(created.sort(), ['checkins', 'invites', 'points_log']);
});
