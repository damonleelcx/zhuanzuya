// pages/admin/admin.js - 管理后台
// =============================================
// API 接口说明（为 Web 管理后台方案三预留）
// 所有管理操作通过云函数 house 的 action 参数路由：
//   - adminList:    分页查询房源列表（支持 status/isOfficial/city/keyword 筛选）
//   - adminStats:   仪表盘统计（各状态数量、标记数量）
//   - adminUpdate:  更新单条房源（status/isOfficial/isFeatured/isTop）
//   - create:       创建房源（管理员可设 isOfficial/status=approved）
//   - getHousesWithoutImages: 查询无图片房源
//   - deleteHousesWithoutImages: 批量删除无图片房源
//   - deleteByKeyword: 按关键词批量删除
//   - deleteAllHouses: 清空所有房源（危险）
// 认证方式：verifyAdmin(openid, adminPassword) 双重验证
// 响应格式：{ code: 0, message: '', data: {} }
// 错误码：0=成功, 400=参数错误, 403=认证失败, -1=服务器错误
// =============================================
const APP = getApp();

Page({
  data: {
    adminPassword: '',
    isAuthenticated: false,
    isLoading: false,
    houseList: [],
    page: 1,
    limit: 10,
    hasMore: false,
    total: 0,

    // 仪表盘统计
    stats: null,
    statsLoading: false,

    // 搜索
    searchKeyword: '',

    // 筛选条件
    filters: {
      status: '',
      isOfficial: '',
      city: '',
      startDate: '',
      endDate: '',
    },

    // 筛选器选项
    statusRange: [
      { value: '', label: '全部状态' },
      { value: 'pending', label: '待审核' },
      { value: 'approved', label: '已通过' },
      { value: 'rejected', label: '已拒绝' },
      { value: 'deleted', label: '已删除' },
    ],
    officialRange: [
      { value: '', label: '官方状态' },
      { value: 'true', label: '官方' },
      { value: 'false', label: '非官方' },
    ],
    statusLabels: ['全部状态', '待审核', '已通过', '已拒绝', '已删除'],
    officialLabels: ['官方状态', '官方', '非官方'],
    statusIndex: 0,
    isOfficialIndex: 0,

    // 操作房源
    selectedHouse: null,
    operationType: '',
    rejectReason: '',
    showOperationModal: false,

    // 房源详情弹窗
    showDetailModal: false,
    detailHouse: null,

    // 无图片房源管理
    noImageHouses: [],
    noImageHousesLoading: false,
    noImageHousesCount: 0,
    showNoImageModal: false,
    deleteNoImageConfirm: false,

    // 按关键词删除
    showDeleteByKeywordModal: false,
    deleteKeyword: '',
    deleteByKeywordResult: null,
  },

  // ===== Lifecycle =====

  onLoad() {
    this._firstShow = true;
    const savedAuth = wx.getStorageSync('admin_auth');
    if (savedAuth && savedAuth.authenticated && savedAuth.expires > Date.now()) {
      this._adminPassword = savedAuth.password || '';
      this.setData({
        isAuthenticated: true,
        adminPassword: '',
      });
      this.loadHouseList();
      this.loadStats();
    }
  },

  onUnload() {
    if (this._loginTimer) {
      clearTimeout(this._loginTimer);
      this._loginTimer = null;
    }
  },

  onShow() {
    // 跳过首次 onShow（onLoad 已处理），仅从子页面返回时刷新
    if (this._firstShow) {
      this._firstShow = false;
      return;
    }
    if (this.data.isAuthenticated) {
      this.loadHouseList(true);
      this.loadStats();
    }
  },

  onPullDownRefresh() {
    Promise.all([
      this.loadHouseList(true),
      this.loadStats(),
    ]).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.isLoading) {
      this.loadHouseList(false);
    }
  },

  // ===== 统一 API 调用（减少重复代码，方便 Web 端复用） =====

  _callAdminApi(action, data = {}) {
    return wx.cloud.callFunction({
      name: 'house',
      data: {
        action,
        adminPassword: this._adminPassword,
        ...data,
      },
    });
  },

  // ===== Auth =====

  async adminLogin() {
    const { adminPassword } = this.data;

    if (!adminPassword) {
      wx.showToast({ title: '请输入管理员密码', icon: 'none' });
      return;
    }

    const trimmedPassword = adminPassword.trim();

    try {
      wx.showLoading({ title: '验证中...' });
      const result = await wx.cloud.callFunction({
        name: 'house',
        data: {
          action: 'adminList',
          adminPassword: trimmedPassword,
          page: 1,
          limit: 1,
        },
        config: { timeout: 10000 },
      });

      wx.hideLoading();

      const res = result.result;
      if (res.code === 403) {
        wx.showToast({
          title: '管理员密码错误',
          icon: 'none',
          duration: 3000
        });
        return;
      }

      if (res.code !== 0) {
        wx.showToast({ title: '验证失败，请重试', icon: 'none' });
        return;
      }
    } catch (err) {
      wx.hideLoading();
      console.error('管理员验证失败:', err);
      wx.showToast({ title: '网络错误，请重试', icon: 'none' });
      return;
    }

    wx.setStorageSync('admin_auth', {
      authenticated: true,
      password: trimmedPassword,
      expires: Date.now() + 2 * 60 * 60 * 1000,
    });

    this._adminPassword = trimmedPassword;
    this.setData({
      isAuthenticated: true,
      adminPassword: '',
    });
    wx.showToast({ title: '登录成功', icon: 'success', duration: 2000 });

    this._loginTimer = setTimeout(() => {
      this.loadHouseList();
      this.loadStats();
    }, 500);
  },

  adminLogout() {
    wx.removeStorageSync('admin_auth');
    this._adminPassword = '';
    this.setData({
      isAuthenticated: false,
      adminPassword: '',
      houseList: [],
      stats: null,
    });
    wx.showToast({ title: '已退出', icon: 'success' });
  },

  // ===== 仪表盘统计 =====

  async loadStats() {
    if (!this.data.isAuthenticated || !this._adminPassword) return;

    this.setData({ statsLoading: true });

    try {
      const result = await this._callAdminApi('adminStats');
      if (result.result.code === 0) {
        this.setData({
          stats: result.result.data,
          statsLoading: false,
        });
      } else {
        this.setData({ statsLoading: false });
      }
    } catch (err) {
      console.error('加载统计失败:', err);
      this.setData({ statsLoading: false });
    }
  },

  // ===== 数据加载 =====

  // 点击仪表盘卡片快速筛选
  filterByStatus(e) {
    const { status } = e.currentTarget.dataset;
    if (!status) return;

    const index = this.data.statusRange.findIndex(s => s.value === status);
    this.setData({
      statusIndex: index >= 0 ? index : 0,
      'filters.status': status,
      page: 1,
    });
    this.loadHouseList(true);
  },

  _preprocessHouses(houses) {
    if (!houses || !Array.isArray(houses)) return [];
    return houses.map(house => ({
      ...house,
      _statusText: this.getStatusText(house.status),
      _statusColor: this.getStatusColor(house.status),
      _formattedCreatedAt: this.formatTime(house.createdAt),
      _formattedApprovedAt: this.formatTime(house.approvedAt),
    }));
  },

  async loadHouseList(reset = true) {
    if (!this.data.isAuthenticated) return;

    this.setData({ isLoading: true });

    try {
      const { page, limit, filters, searchKeyword } = this.data;
      const currentPage = reset ? 1 : page;

      const result = await this._callAdminApi('adminList', {
        page: currentPage,
        limit,
        status: filters.status || undefined,
        isOfficial: filters.isOfficial === '' ? undefined : (filters.isOfficial === 'true'),
        city: filters.city || undefined,
        keyword: searchKeyword || undefined,
        startDate: filters.startDate || undefined,
        endDate: filters.endDate || undefined,
      });

      if (result.result.code === 0) {
        const houseList = this._preprocessHouses(result.result.data.list || []);
        this.setData({
          houseList: reset ? houseList : [...this.data.houseList, ...houseList],
          page: currentPage + 1,
          hasMore: result.result.data.hasMore,
          total: result.result.data.total,
          isLoading: false,
        });
      } else if (result.result.code === 403) {
        this.setData({ isLoading: false });
        wx.showToast({ title: '认证已过期，请重新登录', icon: 'none' });
        this.adminLogout();
      } else {
        wx.showToast({ title: result.result.message || '获取失败', icon: 'none' });
        this.setData({ isLoading: false });
      }
    } catch (error) {
      console.error('加载房源列表失败:', error);
      wx.showToast({ title: '加载失败，请检查网络', icon: 'none' });
      this.setData({ isLoading: false });
    }
  },

  // ===== 搜索 =====

  onSearchInput(e) {
    this.setData({ searchKeyword: e.detail.value });
  },

  onSearchConfirm() {
    this.setData({ page: 1 });
    this.loadHouseList(true);
  },

  clearSearch() {
    this.setData({ searchKeyword: '', page: 1 });
    this.loadHouseList(true);
  },

  // ===== 筛选 =====

  onFilterChange(e) {
    const { field } = e.currentTarget.dataset;
    const value = e.detail.value;

    if (field === 'adminPassword') {
      this.setData({ adminPassword: value });
      return;
    }

    if (field === 'rejectReason') {
      this.setData({ rejectReason: value });
      return;
    }

    let actualValue = value;
    if (field === 'status') {
      const index = parseInt(value, 10) || 0;
      actualValue = this.data.statusRange[index].value;
      this.setData({ statusIndex: index });
    } else if (field === 'isOfficial') {
      const index = parseInt(value, 10) || 0;
      actualValue = this.data.officialRange[index].value;
      this.setData({ isOfficialIndex: index });
    }

    this.setData({ [`filters.${field}`]: actualValue });
  },

  applyFilters() {
    this.setData({ page: 1 });
    this.loadHouseList(true);
  },

  resetFilters() {
    this.setData({
      filters: { status: '', isOfficial: '', city: '', startDate: '', endDate: '' },
      statusIndex: 0,
      isOfficialIndex: 0,
      searchKeyword: '',
      page: 1,
    });
    this.loadHouseList(true);
  },

  stopPropagation() {},

  // ===== 房源操作 =====

  openOperationModal(e) {
    const { type, house } = e.currentTarget.dataset;
    this.setData({
      selectedHouse: house,
      operationType: type,
      showOperationModal: true,
      rejectReason: '',
    });
  },

  closeOperationModal() {
    this.setData({
      showOperationModal: false,
      selectedHouse: null,
      operationType: '',
      rejectReason: '',
    });
  },

  async executeOperation() {
    const { selectedHouse, operationType, rejectReason } = this.data;
    const adminPassword = this._adminPassword;

    if (!adminPassword) {
      wx.showToast({ title: '请先登录', icon: 'none' });
      return;
    }

    if (!selectedHouse) {
      wx.showToast({ title: '请选择房源', icon: 'none' });
      return;
    }

    const operationData = {
      houseId: selectedHouse._id,
    };

    const operationMap = {
      'official':   { isOfficial: true },
      'unofficial': { isOfficial: false },
      'featured':   { isFeatured: true },
      'unfeatured': { isFeatured: false },
      'top':        { isTop: true },
      'untop':      { isTop: false },
      'approve':    { status: 'approved' },
      'reject':     { status: 'rejected', rejectReason: rejectReason.trim() },
      'delete':     { status: 'deleted', rejectReason: '管理员下架：房源违规' },
      'restore':    { status: 'approved', rejectReason: '' },
    };

    const op = operationMap[operationType];
    if (!op) return;

    if (operationType === 'reject' && !rejectReason.trim()) {
      wx.showToast({ title: '请输入拒绝原因', icon: 'none' });
      return;
    }

    Object.assign(operationData, op);

    wx.showLoading({ title: '操作中...' });

    try {
      const result = await this._callAdminApi('adminUpdate', operationData);

      if (result.result.code === 0) {
        wx.showToast({ title: '操作成功', icon: 'success' });

        const updatedHouse = this._preprocessHouses([{ ...selectedHouse, ...result.result.data }])[0];
        const houseList = this.data.houseList.map(house =>
          house._id === updatedHouse._id ? updatedHouse : house
        );

        this.setData({ houseList });
        this.closeOperationModal();
        this.loadStats();
      } else {
        wx.showToast({ title: result.result.message || '操作失败', icon: 'none' });
      }
    } catch (error) {
      console.error('操作失败:', error);
      wx.showToast({ title: '操作失败，请重试', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // ===== 批量操作 =====

  async batchMarkOfficial() {
    const officialHouses = this.data.houseList.filter(house => !house.isOfficial).slice(0, 5);

    if (officialHouses.length === 0) {
      wx.showToast({ title: '没有可标记的房源', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '批量标记官方确认',
      content: `将把当前列表中显示的前${officialHouses.length}个非官方房源标记为官方房源，确定吗？`,
      confirmText: '确定标记',
      cancelText: '取消',
      success: async (res) => {
        if (!res.confirm) return;

        wx.showLoading({ title: `标记${officialHouses.length}个房源...` });

        try {
          const promises = officialHouses.map(house =>
            this._callAdminApi('adminUpdate', { houseId: house._id, isOfficial: true })
          );

          const results = await Promise.all(promises);
          const successCount = results.filter(r => r.result.code === 0).length;

          wx.showToast({ title: `成功标记${successCount}个`, icon: 'success' });
          this.loadHouseList(true);
          this.loadStats();
        } catch (error) {
          console.error('批量操作失败:', error);
          wx.showToast({ title: '批量操作失败', icon: 'none' });
        } finally {
          wx.hideLoading();
        }
      },
    });
  },

  async batchDeleteHouses() {
    const deleteHouses = this.data.houseList.filter(house => house.status !== 'deleted').slice(0, 5);

    if (deleteHouses.length === 0) {
      wx.showToast({ title: '没有可下架的房源', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '批量下架确认',
      content: `将下架当前列表中显示的前${deleteHouses.length}个未下架房源，确定吗？`,
      confirmText: '确定下架',
      cancelText: '取消',
      confirmColor: '#ff4d4f',
      success: async (res) => {
        if (!res.confirm) return;

        wx.showLoading({ title: `下架${deleteHouses.length}个房源...` });

        try {
          const promises = deleteHouses.map(house =>
            this._callAdminApi('adminUpdate', {
              houseId: house._id,
              status: 'deleted',
              rejectReason: '批量下架：管理员操作',
            })
          );

          const results = await Promise.all(promises);
          const successCount = results.filter(r => r.result.code === 0).length;

          wx.showToast({ title: `成功下架${successCount}个`, icon: 'success' });
          this.loadHouseList(true);
          this.loadStats();
        } catch (error) {
          console.error('批量下架失败:', error);
          wx.showToast({ title: '批量下架失败', icon: 'none' });
        } finally {
          wx.hideLoading();
        }
      },
    });
  },

  // ===== 创建房源（跳转发布页） =====

  navigateToPublish() {
    wx.navigateTo({
      url: '/pages/publish/publish',
    });
  },

  // ===== 无图片房源管理 =====

  showNoImageHousesModal() {
    this.setData({ showNoImageModal: true });
    this.loadHousesWithoutImages();
  },

  closeNoImageHousesModal() {
    this.setData({ showNoImageModal: false, deleteNoImageConfirm: false });
  },

  async loadHousesWithoutImages() {
    if (!this.data.isAuthenticated) return;

    this.setData({ noImageHousesLoading: true });

    try {
      const result = await this._callAdminApi('getHousesWithoutImages', { limit: 1000 });

      if (result.result.code === 0) {
        this.setData({
          noImageHouses: result.result.data.houses || [],
          noImageHousesCount: result.result.data.total || 0,
          noImageHousesLoading: false,
        });
      } else {
        wx.showToast({ title: result.result.message || '查询失败', icon: 'none' });
        this.setData({ noImageHousesLoading: false });
      }
    } catch (error) {
      console.error('查询无图片房源失败:', error);
      wx.showToast({ title: '查询失败', icon: 'none' });
      this.setData({ noImageHousesLoading: false });
    }
  },

  confirmDeleteNoImageHouses() {
    const { noImageHousesCount } = this.data;

    if (noImageHousesCount === 0) {
      wx.showToast({ title: '没有需要删除的房源', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '确认删除',
      content: `确定要删除 ${noImageHousesCount} 个没有图片的房源吗？此操作不可恢复！`,
      confirmText: '确定删除',
      cancelText: '取消',
      confirmColor: '#ff4d4f',
      success: (res) => {
        if (res.confirm) this.deleteHousesWithoutImages();
      },
    });
  },

  async deleteHousesWithoutImages() {
    if (!this.data.isAuthenticated) return;

    wx.showLoading({ title: '正在删除...' });

    try {
      const result = await this._callAdminApi('deleteHousesWithoutImages');

      wx.hideLoading();

      if (result.result.code === 0) {
        wx.showToast({
          title: `成功删除 ${result.result.data.deletedCount} 个`,
          icon: 'success',
          duration: 3000,
        });
        this.closeNoImageHousesModal();
        this.loadHouseList(true);
        this.loadStats();
      } else {
        wx.showToast({ title: result.result.message || '删除失败', icon: 'none' });
      }
    } catch (error) {
      wx.hideLoading();
      console.error('删除无图片房源失败:', error);
      wx.showToast({ title: '删除失败，请重试', icon: 'none' });
    }
  },

  // ===== 按关键词删除 =====

  showDeleteByKeywordModal() {
    this.setData({
      showDeleteByKeywordModal: true,
      deleteKeyword: '',
      deleteByKeywordResult: null,
    });
  },

  closeDeleteByKeywordModal() {
    this.setData({ showDeleteByKeywordModal: false });
  },

  onDeleteKeywordInput(e) {
    this.setData({ deleteKeyword: e.detail.value, deleteByKeywordResult: null });
  },

  async confirmDeleteByKeyword() {
    const { deleteKeyword } = this.data;
    if (!deleteKeyword || deleteKeyword.trim() === '') return;

    const kw = deleteKeyword.trim();
    const confirmed = await new Promise(resolve => {
      wx.showModal({
        title: '确认删除',
        content: `将搜索并删除所有包含"${kw}"的房源，此操作不可恢复！`,
        confirmText: '确认删除',
        confirmColor: '#ff4d4f',
        cancelText: '取消',
        success: (res) => resolve(res.confirm),
      });
    });

    if (!confirmed) return;

    wx.showLoading({ title: '搜索并删除中...' });

    try {
      const result = await this._callAdminApi('deleteByKeyword', { keyword: kw });

      wx.hideLoading();

      if (result.result.code === 0) {
        this.setData({ deleteByKeywordResult: result.result });
        wx.showToast({ title: result.result.message, icon: 'none', duration: 3000 });
        this.loadHouseList(true);
        this.loadStats();
      } else {
        wx.showToast({ title: result.result.message || '操作失败', icon: 'none' });
      }
    } catch (error) {
      wx.hideLoading();
      console.error('按关键词删除失败:', error);
      wx.showToast({ title: '操作失败，请重试', icon: 'none' });
    }
  },

  async confirmDeleteAllHouses() {
    const confirmed = await new Promise(resolve => {
      wx.showModal({
        title: '⚠️ 危险操作',
        content: '将删除数据库中的所有房源，此操作不可恢复！',
        confirmText: '确认清空',
        confirmColor: '#000000',
        cancelText: '取消',
        success: (res) => resolve(res.confirm),
      });
    });

    if (!confirmed) return;

    const confirmed2 = await new Promise(resolve => {
      wx.showModal({
        title: '⚠️ 最后确认',
        content: '再次确认：删除全部房源，无法恢复！',
        confirmText: '我确定',
        confirmColor: '#000000',
        cancelText: '取消',
        success: (res) => resolve(res.confirm),
      });
    });

    if (!confirmed2) return;

    wx.showLoading({ title: '清空中...' });

    try {
      const result = await this._callAdminApi('deleteAllHouses');

      wx.hideLoading();

      if (result.result.code === 0) {
        wx.showToast({ title: result.result.message, icon: 'none', duration: 3000 });
        this.setData({ houseList: [], total: 0, stats: null });
      } else {
        wx.showToast({ title: result.result.message || '操作失败', icon: 'none' });
      }
    } catch (error) {
      wx.hideLoading();
      console.error('清空房源失败:', error);
      wx.showToast({ title: '操作失败，请重试', icon: 'none' });
    }
  },

  // ===== 工具方法 =====

  copyHouseId(e) {
    const { id } = e.currentTarget.dataset;
    wx.setClipboardData({
      data: id,
      success: () => wx.showToast({ title: '已复制ID', icon: 'success' }),
    });
  },

  viewHouseDetail(e) {
    const { id } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // ===== 房源详情弹窗 =====

  openDetailModal(e) {
    const { house } = e.currentTarget.dataset;
    this.setData({
      showDetailModal: true,
      detailHouse: house,
    });
  },

  closeDetailModal() {
    this.setData({
      showDetailModal: false,
      detailHouse: null,
    });
  },

  previewDetailImage(e) {
    const { url, list } = e.currentTarget.dataset;
    wx.previewImage({
      current: url,
      urls: list,
    });
  },

  copyText(e) {
    const { text } = e.currentTarget.dataset;
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制', icon: 'success' }),
    });
  },

  callPhone(e) {
    const { phone } = e.currentTarget.dataset;
    if (!phone) return;
    wx.makePhoneCall({ phoneNumber: phone });
  },

  detailAction(e) {
    const { type, house } = e.currentTarget.dataset;
    this.closeDetailModal();
    this.openOperationModal({
      currentTarget: {
        dataset: { type, house },
      },
    });
  },

  formatTime(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    return `${date.getMonth() + 1}-${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  },

  getStatusText(status) {
    const statusMap = {
      'pending': '待审核',
      'approved': '已通过',
      'rejected': '已拒绝',
      'deleted': '已删除',
    };
    return statusMap[status] || status;
  },

  getStatusColor(status) {
    const colorMap = {
      'pending': '#faad14',
      'approved': '#52c41a',
      'rejected': '#ff4d4f',
      'deleted': '#999999',
    };
    return colorMap[status] || '#999999';
  },

  formatHouseInfo(house) {
    if (!house) return '';
    const parts = [];
    if (house.title) parts.push(house.title);
    if (house.city) parts.push(house.city);
    if (house.district) parts.push(house.district);
    if (house.monthlyRent) parts.push(`¥${house.monthlyRent}`);
    return parts.join(' · ');
  },

  copyHouseInfo(e) {
    const { index } = e.currentTarget.dataset;
    const house = this.data.noImageHouses[index];
    if (!house) return;

    const info = this.formatHouseInfo(house);
    wx.setClipboardData({
      data: info,
      success: () => wx.showToast({ title: '已复制', icon: 'success' }),
    });
  },
});
