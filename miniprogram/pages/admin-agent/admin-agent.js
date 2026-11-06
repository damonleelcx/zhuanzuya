// pages/admin-agent/admin-agent.js - 代理运行情况：可靠性、人工升级、任务时间线
const { callCloudFunction } = require('../../utils/request-cloud');

const time = (d) => (d ? new Date(d).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '');
const STATUS = { running: '进行中', waiting_approval: '等待确认', completed: '已完成', failed: '失败', escalated: '已转人工', cancelled: '已取消' };

Page({
  data: { stats: null, escalations: [], missions: [], timeline: null, loading: true, denied: false },
  onShow() { this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    this.setData({ loading: true });
    try {
      const [s, e, m] = await Promise.all([
        callCloudFunction('agent', { action: 'adminReliability' }, { toast: false }),
        callCloudFunction('agent', { action: 'adminEscalations' }, { toast: false }),
        callCloudFunction('agent', { action: 'adminMissions', limit: 30 }, { toast: false }),
      ]);
      this.setData({
        stats: s.data, loading: false,
        escalations: e.data.map((x) => ({ ...x, at: time(x.createdAt) })),
        missions: m.data.map((x) => ({ ...x, at: time(x.createdAt), statusText: STATUS[x.status] || x.status })),
      });
    } catch (err) {
      this.setData({ loading: false, denied: err.code === 403 });
      if (err.code !== 403) wx.showToast({ title: '加载失败', icon: 'none' });
    }
  },
  async onOpenMission(e) {
    try {
      const r = await callCloudFunction('agent', { action: 'adminTimeline', missionId: e.currentTarget.dataset.id }, { toast: false });
      const t = r.data;
      this.setData({ timeline: { ...t, statusText: STATUS[t.mission.status] || t.mission.status, events: t.events.map((x) => ({ ...x, at: time(x.at), detail: Object.keys(x.data || {}).length ? JSON.stringify(x.data) : '' })) } });
    } catch (err) { wx.showToast({ title: '加载失败', icon: 'none' }); }
  },
  onCloseTimeline() { this.setData({ timeline: null }); },
  noop() {},
  onResolve(e) {
    const { id } = e.currentTarget.dataset;
    wx.showModal({
      title: '处理升级', editable: true, placeholderText: '处理结果',
      success: async (r) => {
        if (!r.confirm) return;
        try {
          await callCloudFunction('agent', { action: 'adminResolveEscalation', escalationId: id, resolution: r.content || '' }, { toast: false });
          this.load();
        } catch (err) { wx.showToast({ title: err.message || '操作失败', icon: 'none' }); }
      },
    });
  },
});
