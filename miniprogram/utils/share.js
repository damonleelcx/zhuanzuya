// utils/share.js - 分享路径带上分享人的邀请码
// Shares carry the sharer's opaque invite code so a NEW user who signs up through the link can be
// credited. Share titles must never mention any reward: WeChat bans 诱导分享 ("分享即得利益").
const STORAGE_KEY = 'inviter_code';
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

// Remember the code from the link this user opened (onLaunch / onShow options).
const captureInviter = (options) => {
  const code = options && options.query && options.query.inviter;
  if (typeof code === 'string' && CODE_RE.test(code)) {
    try { wx.setStorageSync(STORAGE_KEY, code); } catch (e) { /* storage full: not worth failing over */ }
  }
};

const pendingInviter = () => {
  try { return wx.getStorageSync(STORAGE_KEY) || ''; } catch (e) { return ''; }
};
const clearInviter = () => {
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) { /* ignore */ }
};

const myCode = () => {
  const app = getApp();
  const code = app && app.globalData && app.globalData.inviteCode;
  return CODE_RE.test(code || '') ? code : '';
};

// "/pages/x/x?a=1" -> "/pages/x/x?a=1&inviter=CODE"
const withInviter = (path) => {
  const code = myCode();
  if (!code) return path;
  return `${path}${path.includes('?') ? '&' : '?'}inviter=${code}`;
};

// onShareTimeline takes a query string, not a path.
const timelineQuery = (query = '') => {
  const code = myCode();
  if (!code) return query;
  return query ? `${query}&inviter=${code}` : `inviter=${code}`;
};

module.exports = { captureInviter, pendingInviter, clearInviter, withInviter, timelineQuery };
