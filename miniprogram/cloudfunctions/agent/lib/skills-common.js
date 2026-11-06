// Shared helpers for skill definitions.
const { roomLabel } = require('./tools');

const LEGAL_CAVEAT = '以上是通用信息，不是法律意见，具体请看你的合同，或咨询专业人士和当地住建部门。';
const money = (n) => `${Number(n)}元`;
const houseCard = (h) => ({ _id: h._id, title: h.title, city: h.city, district: h.district, monthlyRent: h.monthlyRent, remainingDays: h.remainingDays, room: roomLabel(h.roomType), image: h.image, subway: h.nearestSubway, isVerified: h.isVerified, status: h.status });
const housesCard = (items, title) => ({ type: 'houses', title, items: items.map(houseCard) });
const link = (text, url) => ({ type: 'link', text, url });
const remember = (items, extra = {}) => ({ lastResults: items.map((i) => i._id), focusHouseId: items.length === 1 ? items[0]._id : null, ...extra });
// Standard wording when a tool did not complete. Business errors are safe to show as they are.
function failReply(r, what = '这一步') {
  if (r?.error?.code === 'declined') return { text: '好的，这次先不操作。需要的时候再跟我说。', expression: 'cute' };
  return { text: `${what}没有完成：${r?.error?.message || '系统开小差了'}`, expression: 'cute' };
}
const filtersFrom = (s) => {
  const f = {};
  for (const k of ['city', 'district', 'minPrice', 'maxPrice', 'roomType', 'rentType', 'keyword', 'remainingDays', 'pet', 'bedrooms']) if (s[k] !== undefined && s[k] !== null) f[k] = s[k];
  return f;
};
const describeFilters = (s) => [s.city, s.district, s.rentType === 'sub' ? '合租' : s.rentType === 'whole' ? '整租' : '', s.bedrooms ? `${s.bedrooms}室` : '', s.maxPrice ? `${money(s.maxPrice)}以内` : '', s.keyword ? `近${s.keyword}` : ''].filter(Boolean).join(' ');
const hasHouse = { slot: 'houseId', ask: '你说的是哪一套？可以告诉我“第几套”，或者先让我帮你找房。', expression: 'cute' };
const objective = (goal, success, failure = '无', duration = 'seconds') => ({ goal, success, failure, duration });
const timeText = (d) => new Date(d).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function depositOf(s) {
  if (s.deposit !== undefined) return s.deposit;
  if (s.depositMonths && s.monthlyRent) return s.depositMonths * s.monthlyRent;
  return undefined;
}
module.exports = { LEGAL_CAVEAT, money, houseCard, housesCard, link, remember, failReply, filtersFrom, describeFilters, hasHouse, objective, timeText, depositOf, roomLabel };
