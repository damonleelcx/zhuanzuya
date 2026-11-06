// What the one-minute timer does: recover from crashes, fire wakeups, deliver reminders, check saved searches.
const { sha, notify, searchHouses } = require('./tools');
const { buildGraph } = require('./planner');
const { SKILLS } = require('./skills');

function createScheduler({ db, _, rt, workers }) {
  const fireWakeups = async () => {
    const due = await db.collection('agent_wakeups').where({ status: 'pending', runAt: _.lte(new Date()) }).limit(20).get();
    let fired = 0;
    for (const w of due.data) {
      const won = await db.collection('agent_wakeups').where({ _id: w._id, status: 'pending' }).update({ data: { status: 'fired', firedAt: new Date() } });
      if (won.stats.updated !== 1) continue;
      if (w.kind === 'sublet_checkin') {
        const m = await rt.createMission({ id: sha(`wakeup:${w._id}`).slice(0, 32), openid: w.openid, trigger: 'schedule', intent: 'sublet_watch', skill: 'sublet_checkin', objective: SKILLS.sublet_checkin.objective, slots: w.payload, input: { wakeup: w._id } });
        if (!m.existed) await rt.addTasks(m, buildGraph('sublet_checkin'));
        fired++;
      }
    }
    return fired;
  };
  const fireReminders = async () => {
    const due = await db.collection('reminders').where({ status: 'pending', dueAt: _.lte(new Date()) }).limit(50).get();
    let sent = 0;
    for (const r of due.data) {
      const won = await db.collection('reminders').where({ _id: r._id, status: 'pending' }).update({ data: { status: 'sent', sentAt: new Date() } });
      if (won.stats.updated !== 1) continue;
      await notify({ db }, r.openid, { kind: `reminder_${r.kind}`, title: r.title, body: r.body || '', payload: { houseId: r.houseId }, dedupeKey: `reminder:${r._id}` });
      sent++;
    }
    return sent;
  };
  const checkSavedSearches = async () => {
    const hourAgo = new Date(Date.now() - Number(process.env.AGENT_ALERT_INTERVAL_MS || 3600e3));
    const due = await db.collection('saved_searches').where({ active: true, lastCheckedAt: _.lte(hourAgo) }).limit(20).get();
    let matched = 0;
    for (const s of due.data) {
      const now = new Date();
      const won = await db.collection('saved_searches').where({ _id: s._id, lastCheckedAt: s.lastCheckedAt }).update({ data: { lastCheckedAt: now } });
      if (won.stats.updated !== 1) continue;
      const r = await searchHouses({ db, _, openid: s.openid }, { ...s.filters, createdAfter: s.lastCheckedAt, limit: 5, sortBy: 'createdAt' });
      for (const h of r.items) {
        await notify({ db }, s.openid, { kind: 'new_listing', title: '有新房符合你的订阅', body: `「${h.title}」月租${h.monthlyRent}元`, payload: { houseId: h._id, savedSearchId: s._id }, dedupeKey: `alert:${s._id}:${h._id}` });
        matched++;
      }
    }
    return matched;
  };
  const tick = async ({ deadlineMs = 40000 } = {}) => {
    const reaped = await rt.reap();
    const wakeups = await fireWakeups();
    const reminders = await fireReminders();
    const alerts = await checkSavedSearches();
    const ran = await workers.drain({ deadlineMs });
    return { reaped, wakeups, reminders, alerts, ran };
  };
  return { tick, fireWakeups, fireReminders, checkSavedSearches };
}
module.exports = { createScheduler };
