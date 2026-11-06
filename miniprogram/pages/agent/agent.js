// pages/agent/agent.js - 和转租鸭聊天
const { callCloudFunction, checkLogin, requireLogin, uploadFile } = require('../../utils/request-cloud');

const SEND_TIMEOUT = 58000;
const POLL_MS = 3000;
const POLL_TIMES = 20;
const avatarOf = (expression) => `/assets/agent/${['happy', 'surprised', 'playful', 'serious', 'angry', 'cute'].includes(expression) ? expression : 'playful'}.jpg`;
const rid = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
const riskLabel = {
  shares_contact: '会把你的联系方式留给对方', reveals_contact: '会查看对方的联系方式', public_content: '会改变公开展示的内容',
  contacts_third_party: '对方会收到通知', affects_third_party: '会影响其他用户', destructive: '操作后不容易恢复',
};

Page({
  data: {
    messages: [],
    input: '',
    sending: false,
    thinkingAvatar: avatarOf('playful'),
    scrollTo: '',
    quickReplies: [],
    conversationId: '',
    persona: null,
    contextHouseId: '',
    needLogin: false,
    loadError: false,
    attachments: [],
  },

  onLoad(options) {
    this.options_ = options || {};
    this.setData({ contextHouseId: this.options_.houseId || '' });
    this.start();
  },
  onShow() {
    // Coming back from login, or from a page the chat linked to
    if (this.data.needLogin && checkLogin()) this.start();
  },
  onUnload() { this.stopPolling(); },

  async start() {
    if (!checkLogin()) {
      this.setData({ needLogin: true });
      requireLogin(() => this.start());
      return;
    }
    this.setData({ needLogin: false, loadError: false });
    try {
      const persona = (await callCloudFunction('agent', { action: 'persona' }, { toast: false })).data;
      const surface = this.options_.surface || 'general';
      this.setData({ persona, quickReplies: persona.quickReplies[surface] || persona.quickReplies.general });
      const conv = await callCloudFunction('agent', { action: 'conversation', surface }, { toast: false });
      this.setData({ conversationId: conv.data.conversationId });
      const history = await callCloudFunction('agent', { action: 'messages', conversationId: conv.data.conversationId }, { toast: false });
      this.render(history.data.messages);
      if (this.options_.ask) this.sendText(decodeURIComponent(this.options_.ask));
    } catch (e) {
      this.setData({ loadError: true });
    }
  },

  render(list) {
    const messages = (list || []).map((m) => ({
      ...m,
      avatar: avatarOf(m.expression),
      cards: (m.cards || []).map((c) => (c.type === 'approval' ? { ...c, riskText: riskLabel[c.risk] || '' } : c)),
    }));
    this.setData({ messages, scrollTo: messages.length ? `m${messages.length - 1}` : '' });
  },

  onInput(e) { this.setData({ input: e.detail.value }); },
  onSend() {
    const text = this.data.input.trim();
    if (!text && !this.data.attachments.length) return;
    this.sendText(text);
  },
  onQuick(e) { this.sendText(e.currentTarget.dataset.text); },

  async sendText(text) {
    if (this.data.sending || !this.data.conversationId) return;
    const attachments = this.data.attachments;
    // The same id is reused if this send is retried, so it can't start a second task on the server.
    const clientMsgId = rid();
    const optimistic = { _id: `local_${clientMsgId}`, role: 'user', content: text, attachments, cards: [] };
    this.setData({ input: '', attachments: [], sending: true, messages: [...this.data.messages, optimistic], scrollTo: `m${this.data.messages.length}` });
    this.stopPolling();
    try {
      const r = await callCloudFunction('agent', {
        action: 'send', conversationId: this.data.conversationId, text, clientMsgId, attachments,
        context: this.data.contextHouseId ? { houseId: this.data.contextHouseId } : {},
      }, { toast: false, timeout: SEND_TIMEOUT });
      this.render(r.data.messages);
      this.setData({ sending: false });
      if (r.data.status === 'running') this.startPolling();
    } catch (e) {
      if (e.code !== undefined) {
        this.setData({ sending: false, messages: this.data.messages.filter((m) => m._id !== optimistic._id), input: text });
        wx.showToast({ title: e.message || '发送失败', icon: 'none' });
      } else {
        // Slow network or a cold start. The server keeps going, so wait for the answer rather than failing.
        this.setData({ sending: false });
        this.startPolling();
      }
    }
  },

  // The mission is durable, so a lost response only means we have to read the reply later.
  startPolling() {
    this.stopPolling();
    let left = POLL_TIMES;
    const seen = this.data.messages.length;
    this.pollTimer = setInterval(async () => {
      left -= 1;
      try {
        const r = await callCloudFunction('agent', { action: 'messages', conversationId: this.data.conversationId }, { toast: false });
        const list = r.data.messages;
        if (list.length > seen && list[list.length - 1].role === 'assistant') { this.render(list); this.stopPolling(); return; }
      } catch (e) { /* keep waiting */ }
      if (left <= 0) {
        this.stopPolling();
        wx.showToast({ title: '鸭鸭还在处理，稍后回来看看', icon: 'none' });
      }
    }, POLL_MS);
  },
  stopPolling() { if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; } },

  async onDecide(e) {
    const { id, decision } = e.currentTarget.dataset;
    if (this.data.sending) return;
    this.setData({ sending: true });
    try {
      const r = await callCloudFunction('agent', { action: 'decide', approvalId: id, decision }, { toast: false, timeout: SEND_TIMEOUT });
      this.render(r.data.messages);
    } catch (err) {
      wx.showToast({ title: err.code !== undefined ? err.message : '网络不好，请重试', icon: 'none' });
    }
    this.setData({ sending: false });
  },

  onHouseTap(e) { wx.navigateTo({ url: `/pages/detail/detail?id=${e.currentTarget.dataset.id}` }); },
  onLinkTap(e) {
    const { url } = e.currentTarget.dataset;
    if (url) wx.navigateTo({ url });
  },
  onCopy(e) {
    wx.setClipboardData({ data: String(e.currentTarget.dataset.text) });
  },
  onCall(e) { wx.makePhoneCall({ phoneNumber: String(e.currentTarget.dataset.phone) }); },
  onFeedback(e) {
    const { id } = e.currentTarget.dataset;
    callCloudFunction('agent', { action: 'feedback', messageId: id, helpful: false }, { toast: false }).catch(() => {});
    wx.showToast({ title: '收到，鸭鸭会改进', icon: 'none' });
  },

  // Photos for a listing draft go to cloud storage first; the chat only passes file ids.
  onPickImage() {
    if (this.data.sending) return;
    wx.chooseMedia({
      count: 6, mediaType: ['image'], sizeType: ['compressed'],
      success: async (res) => {
        wx.showLoading({ title: '上传中', mask: true });
        try {
          const ids = [];
          for (const f of res.tempFiles) {
            ids.push(await uploadFile(f.tempFilePath, `houses/${Date.now()}_${rid()}.jpg`, { loading: false, toast: false }));
          }
          this.setData({ attachments: [...this.data.attachments, ...ids].slice(0, 6) });
        } catch (e) {
          wx.showToast({ title: '上传失败，请重试', icon: 'none' });
        }
        wx.hideLoading();
      },
    });
  },
  onRemoveAttachment(e) {
    const list = [...this.data.attachments];
    list.splice(e.currentTarget.dataset.i, 1);
    this.setData({ attachments: list });
  },
  onRetryLoad() { this.start(); },
  onClearMemory() {
    wx.showModal({
      title: '清除记忆', content: '清除鸭鸭记住的偏好（比如城市、预算）？',
      success: async (r) => {
        if (!r.confirm) return;
        try { await callCloudFunction('agent', { action: 'clearMemory' }, { toast: false }); wx.showToast({ title: '已清除', icon: 'success' }); } catch (e) { wx.showToast({ title: '操作失败', icon: 'none' }); }
      },
    });
  },
});
