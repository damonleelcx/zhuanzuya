// pages/detail/detail.js - 房源详情页
const { callCloudFunction, resolveCloudImages, getErrorMessage, waitForOrderPaid } = require('../../utils/request-cloud');
const { withInviter, timelineQuery } = require('../../utils/share');
const { checkLogin, requireLogin } = require('../../utils/auth');
const { formatPrice, formatRemainingLease, formatRemainingDays, formatExpiryDate, formatPublishDate, formatRoomType, formatHouseType } = require('../../utils/format');
const config = require('../../config');
const app = getApp();

Page({
  onAskDuck() {
    wx.navigateTo({ url: `/pages/agent/agent?surface=seeker&houseId=${this.data.houseId}&ask=${encodeURIComponent('这套靠谱吗')}` });
  },
  data: {
    houseId: '',
    house: null,
    loading: true,
    isFavorite: false,
    isInterested: false,
    isContactUnlocked: false,
    contactInfo: null,
    currentImageIndex: 0,
    // 解锁弹窗相关
    showUnlockModal: false,
    remainingUnlocks: 0,
    hasPurchasedPackage: false,
    unlockLoading: false,
    // 支付功能开关（审核期间为 false，点击联系Ta后免费解锁联系方式）
    paymentEnabled: config.features.payment === true,
    // 举报功能
    showReportModal: false,
    reportSelected: -1,
    reportDescription: '',
    reportImages: [],
    reportSubmitting: false,
    reportReasons: ['\u4e2d\u4ecb\u5192\u5145\u4e2a\u4eba\u623f\u6e90', '\u623f\u6e90\u4fe1\u606f\u865a\u5047/\u5df2\u4e0b\u67b6', '\u8054\u7cfb\u4fe1\u606f\u65e0\u6548', '\u56fe\u7247\u4e0e\u5b9e\u9645\u4e0d\u7b26', '\u5176\u4ed6\u539f\u56e0'],
    // 意向联系方式弹窗
    showInterestModal: false,
    interestPhone: '',
    interestWechat: '',
    interestSubmitting: false,
    interestHasSavedContact: false, // 用户是否已在"我的"页面设置过联系方式
  },

  onLoad(options) {
    const { id } = options;
    if (!id) {
      wx.showToast({ title: '参数错误', icon: 'none' });
      wx.navigateBack();
      return;
    }
    this.setData({ houseId: id });
    this.loadHouseDetail(id);
  },

  // 离开当前页（从分享进入时没有上一页，回到首页）
  _leavePage() {
    wx.navigateBack({
      fail: () => wx.switchTab({ url: '/pages/index/index' }),
    });
  },

  // 加载房源详情
  async loadHouseDetail(id) {
    try {
      const result = await callCloudFunction('house', {
        action: 'detail',
        id: id
      }, { loading: true });

      if (result.code === 0 && result.data) {
        const house = result.data;
        // 调试日志：检查补充信息字段是否存在
        console.log('[detail] 云函数返回的房源数据:', {
          floor: house.floor,
          area: house.area,
          balcony: house.balcony,
          elevator: house.elevator,
          pet: house.pet,
          description: house.description,
          hasBalconyField: 'balcony' in house,
          hasElevatorField: 'elevator' in house,
          hasPetField: 'pet' in house,
          nearestSubway: house.nearestSubway,
          latitude: house.latitude,
          longitude: house.longitude,
        });
        let rawImages = house.houseImages || house.images || [];
        if (!rawImages || rawImages.length === 0) {
          rawImages = ['/assets/icons/empty-house.png'];
        }

        this.setData({
          house: {
            ...house,
            price: house.monthlyRent || house.price || 0,
            remaining_months: house.remainingMonths || house.remaining_months || 0,
            created_at: house.createdAt || house.created_at,
            room_type: house.roomType || house.room_type || '',
            images: rawImages,
            district: house.district || house.area || '',
            community: house.community || (house.address ? house.address.replace(/\s*(\d+[栋号楼层座单元室户号]|栋|楼|层|座|单元|室|户|号).*$/g, '').trim() : ''),
            address: house.address || house.location || '',
            area: house.area || '',
            floor: house.floor || '',
            orientation: house.orientation || '',
            balcony: house.balcony || '',
            elevator: house.elevator || '',
            pet: house.pet || '',
            facilities: house.facilities || [],
            notes: house.notes || house.description || '',
            locationName: house.title || house.locationName || '',
            latitude: house.latitude || 0,
            longitude: house.longitude || 0,
            // 显示地址：优先用locationName，其次用community，最后用address（去掉city+district前缀）
            displayAddress: house.locationName || house.title || house.community || (house.address || '').replace(/^(上海市?|北京市?|广州市?|深圳市?)[^区]*[区县]\s*/, ''),
            publisherAvatar: house.publisherAvatar || '',
            publisherName: house.publisherName || '房东',
            priceText: formatPrice(house.monthlyRent || house.price || 0),
            remainText: house.expiryDate
              ? formatExpiryDate(house.expiryDate)
              : formatRemainingDays(house.remainingDays) || formatRemainingLease(house.remainingMonths || house.remaining_months || 0),
            publishDateText: formatPublishDate(house.createdAt || house.created_at),
            roomTypeText: formatRoomType(house.roomType || house.room_type || ''),
            houseTypeText: formatHouseType(house.houseType || ''),
            nearestSubway: house.nearestSubway || '',
            subwayWalkInfo: null, // 步行距离信息（异步加载）
            // 锁定时显示的脱敏联系方式（非房东拿到的已是服务端脱敏值）
            encryptedPhone: this.getMaskedPhone(house),
            encryptedWechat: this.getRealWechat(house) ? this.maskWechat(this.getRealWechat(house)) : '',
          },
          isFavorite: house.isFavorited || false,
          loading: false,
        });

        wx.setNavigationBarTitle({ title: '房源详情' });

        // 异步解析 cloud:// 图片
        if (rawImages.some(img => img && img.startsWith('cloud://'))) {
          resolveCloudImages(rawImages).then(resolvedImages => {
            this.setData({ 'house.images': resolvedImages });
          }).catch(e => console.warn('图片URL解析失败:', e));
        }

        // 地铁步行距离已由 detail 云函数查询并缓存，前端无需再调 searchSubway
        // （避免重复消耗腾讯地图 API 每日配额）

        // 房东直接看到自己的联系方式；其他人保持锁定，点击联系Ta后解锁
        if (house.isOwner) {
          this.setData({
            isContactUnlocked: true,
            contactInfo: this._buildContactInfo(house),
          });
        } else {
          // 上报浏览记录（房东本人不计）
          this.reportBrowse(id);
        }

        // 异步检查收藏、意向和已解锁状态
        if (checkLogin()) {
          this.checkFavoriteStatus(id);
          this.checkInterestStatus(id);
          if (!house.isOwner) {
            this.checkUnlockStatus(id);
          }
        }
      } else if (result.code === 410) {
        this.setData({ loading: false });
        wx.showToast({ title: result.message || '该房源已下架', icon: 'none', duration: 2000 });
        setTimeout(() => this._leavePage(), 2000);
        return;
      } else {
        throw new Error(result.message || '获取房源详情失败');
      }
    } catch (err) {
      console.error('加载房源详情失败:', err);
      this.setData({ loading: false });
      wx.showToast({ title: getErrorMessage(err, '加载失败，请稍后重试'), icon: 'none', duration: 2000 });
      setTimeout(() => this._leavePage(), 3000);
    }
  },

  // 检查收藏状态
  async checkFavoriteStatus(houseId) {
    try {
      const result = await callCloudFunction('favorite', { action: 'check', houseId }, { toast: false });
      if (result.code === 0) {
        this.setData({ isFavorite: result.data.isFavorited });
      }
    } catch (e) { /* 静默 */ }
  },

  // 检查意向状态
  async checkInterestStatus(houseId) {
    try {
      const result = await callCloudFunction('interest', { action: 'myList', page: 1, limit: 50 }, { toast: false });
      if (result.code === 0) {
        const isInterested = (result.data.list || []).some(i => i.houseId === houseId);
        this.setData({ isInterested });
      }
    } catch (e) { /* 静默 */ }
  },

  // 检查解锁状态
  async checkUnlockStatus(houseId) {
    try {
      const result = await callCloudFunction('unlock', { action: 'myUnlockList', page: 1, limit: 50 }, { toast: false });
      if (result.code === 0) {
        const unlockRecord = (result.data.list || []).find(u => u.houseId === houseId);
        if (unlockRecord) {
          this.setData({
            isContactUnlocked: true,
            contactInfo: this._buildContactInfo(unlockRecord),
          });
        }
      }
    } catch (e) { /* 静默 */ }
  },

  // 上报浏览记录（每次打开页面只上报一次）
  async reportBrowse(id) {
    if (!checkLogin() || this._viewReported) return;
    this._viewReported = true;
    try {
      await callCloudFunction('house', { action: 'view', id }, { toast: false });
    } catch (e) { /* 静默 */ }
  },

  // 图片轮播切换
  onSwiperChange(e) {
    this.setData({ currentImageIndex: e.detail.current });
  },

  // 图片加载失败，替换为占位图
  onImageError(e) {
    const { index } = e.currentTarget.dataset;
    const key = `house.images[${index}]`;
    if (this.data.house.images[index] !== '/assets/icons/empty-house.png') {
      this.setData({ [key]: '/assets/icons/empty-house.png' });
    }
  },

  // 预览图片
  onPreviewImage(e) {
    const { index } = e.currentTarget.dataset;
    const images = this.data.house.images || [];
    wx.previewImage({ current: images[index], urls: images });
  },

  // ==================== 收藏/取消收藏 ====================
  onToggleFavorite() {
    if (!checkLogin()) {
      requireLogin(() => this.onToggleFavorite());
      return;
    }
    const { isFavorite, houseId } = this.data;
    const newState = !isFavorite;
    this.setData({ isFavorite: newState });

    // 调用独立的 favorite 云函数
    callCloudFunction('favorite', {
      action: newState ? 'add' : 'remove',
      houseId,
    }).then(result => {
      if (result.code !== 0) {
        this.setData({ isFavorite: !newState }); // 回滚
        wx.showToast({ title: result.message || '操作失败', icon: 'none' });
      } else {
        wx.showToast({ title: newState ? '已收藏' : '已取消收藏', icon: 'none' });
      }
    }).catch((err) => {
      this.setData({ isFavorite: !newState });
      wx.showToast({ title: getErrorMessage(err, '操作失败，请重试'), icon: 'none' });
    });
  },

  // ==================== 想要了解（意向） ====================
  onInterestTap() {
    if (!checkLogin()) {
      requireLogin(() => this.onInterestTap());
      return;
    }
    if (this.data.isInterested) {
      wx.showToast({ title: '您已表达过意向', icon: 'none' });
      return;
    }

    // 先读取用户已保存的联系方式
    this.loadSavedContactAndShowModal();
  },

  // 读取已保存的联系方式并弹窗
  async loadSavedContactAndShowModal() {
    try {
      const result = await callCloudFunction('user', { action: 'getContactInfo' });
      const savedPhone = (result.code === 0 && result.data) ? result.data.contactPhone : '';
      const savedWechat = (result.code === 0 && result.data) ? result.data.contactWechat : '';
      const hasSaved = !!(savedPhone || savedWechat);

      this.setData({
        interestPhone: savedPhone,
        interestWechat: savedWechat,
        interestHasSavedContact: hasSaved,
        showInterestModal: true,
      });
    } catch (e) {
      this.setData({
        interestPhone: '',
        interestWechat: '',
        interestHasSavedContact: false,
        showInterestModal: true,
      });
    }
  },

  // 意向弹窗：输入手机号
  onInterestPhoneInput(e) {
    this.setData({ interestPhone: e.detail.value });
  },

  // 意向弹窗：输入微信号
  onInterestWechatInput(e) {
    this.setData({ interestWechat: e.detail.value });
  },

  // 意向弹窗：关闭
  onCloseInterestModal() {
    this.setData({ showInterestModal: false });
  },

  // 意向弹窗：确认提交
  async onInterestConfirm() {
    const { interestPhone, interestWechat } = this.data;
    if (!interestPhone && !interestWechat) {
      wx.showToast({ title: '请至少填写一种联系方式', icon: 'none' });
      return;
    }

    this.setData({ interestSubmitting: true });
    try {
      // 先保存联系方式到用户记录（便于下次自动回填）
      await callCloudFunction('user', {
        action: 'saveContactInfo',
        contactPhone: interestPhone,
        contactWechat: interestWechat,
      });

      // 提交意向
      const result = await callCloudFunction('interest', {
        action: 'add',
        houseId: this.data.houseId,
        seekerPhone: interestPhone,
        seekerWechat: interestWechat,
      });

      if (result.code === 0) {
        this.setData({
          isInterested: true,
          showInterestModal: false,
          interestSubmitting: false,
        });
        wx.showToast({ title: '已发送意向，等待房东查看', icon: 'success' });
      } else if (result.code === 409) {
        this.setData({ isInterested: true, showInterestModal: false, interestSubmitting: false });
        wx.showToast({ title: '您已表达过意向', icon: 'none' });
      } else {
        throw new Error(result.message || '提交失败');
      }
    } catch (err) {
      console.error('提交意向失败:', err);
      this.setData({ interestSubmitting: false });
      wx.showToast({ title: err.message || '提交失败，请重试', icon: 'none' });
    }
  },

  // ==================== 直接联系（付费解锁） ====================
  onUnlockContactTap() {
    if (!checkLogin()) {
      requireLogin(() => this.onUnlockContactTap());
      return;
    }
    // 已解锁：滚动到联系方式区域
    if (this.data.isContactUnlocked) {
      wx.pageScrollTo({ selector: '.detail-card:last-of-type', duration: 300 });
      return;
    }

    // 先查询剩余解锁次数，再弹窗
    this.loadRemainingUnlocks();
  },

  // 查询剩余解锁次数
  async loadRemainingUnlocks() {
    // 免费模式：不弹付费解锁弹窗，直接向服务端解锁并展示真实联系方式
    if (!this.data.paymentEnabled) {
      await this.unlockContact();
      return;
    }
    try {
      const result = await callCloudFunction('unlock', { action: 'getUnlockStats' });
      if (result.code === 0) {
        this.setData({
          remainingUnlocks: result.data.remainingUnlocks || 0,
          hasPurchasedPackage: (result.data.totalPurchasedUnlocks || 0) > 0,
          showUnlockModal: true,
        });
      } else {
        this.setData({ showUnlockModal: true, remainingUnlocks: 0 });
      }
    } catch (e) {
      this.setData({ showUnlockModal: true, remainingUnlocks: 0 });
    }
  },

  // 关闭解锁弹窗
  onCloseUnlockModal() {
    this.setData({ showUnlockModal: false });
  },

  // 阻止弹窗背景点击穿透
  stopPropagation() {},

  // ===== 举报功能 =====
  onReportTap() {
    this.setData({
      showReportModal: true,
      reportSelected: -1,
      reportDescription: '',
      reportSubmitting: false,
    });
  },

  closeReportModal() {
    this.setData({ showReportModal: false });
  },

  selectReportReason(e) {
    const { index } = e.currentTarget.dataset;
    this.setData({ reportSelected: index });
  },

  onReportDescInput(e) {
    this.setData({ reportDescription: e.detail.value });
  },

  // 添加举报证据图片
  addReportImage() {
    const remaining = 3 - this.data.reportImages.length;
    if (remaining <= 0) {
      wx.showToast({ title: '最多上传3张图片', icon: 'none' });
      return;
    }
    wx.chooseImage({
      count: remaining,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempPaths = res.tempFilePaths;
        const currentImages = [...this.data.reportImages];
        // 上传到云存储
        const uploadTasks = tempPaths.map(path => {
          return new Promise((resolve, reject) => {
            const cloudPath = `reports/${Date.now()}_${Math.random().toString(36).substr(2, 8)}.${path.split('.').pop() || 'jpg'}`;
            wx.cloud.uploadFile({
              cloudPath,
              filePath: path,
              success: (res) => resolve(res.fileID),
              fail: reject,
            });
          });
        });
        Promise.all(uploadTasks).then((fileIDs) => {
          this.setData({
            reportImages: [...currentImages, ...fileIDs],
          });
        }).catch(() => {
          wx.showToast({ title: '图片上传失败', icon: 'none' });
        });
      },
    });
  },

  // 删除举报证据图片
  deleteReportImage(e) {
    const { index } = e.currentTarget.dataset;
    const images = [...this.data.reportImages];
    images.splice(index, 1);
    this.setData({ reportImages: images });
  },

  async submitReport() {
    const { reportSelected, reportReasons, reportDescription, reportImages, houseId } = this.data;
    if (reportSelected === -1) return;

    const reason = reportReasons[reportSelected];

    this.setData({ reportSubmitting: true });

    try {
      const { result } = await wx.cloud.callFunction({
        name: 'house',
        data: {
          action: 'reportHouse',
          houseId,
          reason,
          description: reportDescription,
          images: reportImages,
        },
        config: { timeout: 15000 },
      });

      if (!result || result.code !== 0) {
        wx.showToast({ title: (result && result.message) || '举报提交失败，请重试', icon: 'none' });
        return;
      }

      wx.showToast({ title: result.message || '举报成功，我们会尽快核实', icon: 'none', duration: 2500 });
      this.setData({
        showReportModal: false,
        reportSelected: -1,
        reportDescription: '',
        reportImages: [],
      });
    } catch (err) {
      console.error('举报失败:', err);
      wx.showToast({ title: '举报提交失败，请重试', icon: 'none' });
    } finally {
      this.setData({ reportSubmitting: false });
    }
  },

  // 选项1：微信支付（单次付费解锁）
  onWechatPay() {
    this.setData({ showUnlockModal: false });
    wx.showModal({
      title: '微信支付',
      content: '单次解锁该房源联系方式，费用¥3.00，确认支付？',
      confirmText: '确认支付',
      cancelText: '取消',
      confirmColor: '#07C160',
      success: (res) => {
        if (res.confirm) {
          this.processSinglePay();
        }
      },
    });
  },

  // 处理单次支付（微信支付完整流程：下单 → 支付 → 查询订单确认 → 解锁）
  async processSinglePay() {
    if (!this.data.paymentEnabled) return;

    const stepLoading = (title) => {
      wx.showLoading({ title, mask: true });
    };

    try {
      this.setData({ unlockLoading: true });
      stepLoading('创建订单...');

      // 步骤1：创建订单
      const orderResult = await callCloudFunction('payment', {
        action: 'singlePurchase',
        houseId: this.data.houseId,
      }, { toast: false });

      // 已解锁过：无需重复支付，直接取联系方式
      if (orderResult.code === 409) {
        wx.hideLoading();
        await this.unlockContact();
        return;
      }
      if (orderResult.code !== 0) {
        throw new Error(orderResult.message || '创建订单失败');
      }

      const { orderId, outTradeNo, paymentParams, isMock } = orderResult.data;

      // 步骤2：拉起微信支付（mock模式跳过）
      if (!isMock) {
        try {
          await new Promise((resolve, reject) => {
            wx.requestPayment({
              timeStamp: paymentParams.timeStamp,
              nonceStr: paymentParams.nonceStr,
              package: paymentParams.package,
              signType: paymentParams.signType || 'MD5',
              paySign: paymentParams.paySign,
              success: resolve,
              fail: (err) => {
                if (err.errMsg && err.errMsg.includes('cancel')) {
                  reject({ code: -2, message: '支付已取消' });
                } else {
                  reject({ code: -1, message: '支付失败', detail: err });
                }
              },
            });
          });
        } catch (payErr) {
          wx.hideLoading();
          this.setData({ unlockLoading: false });
          if (payErr.code === -2) {
            wx.showToast({ title: '支付已取消', icon: 'none' });
          } else {
            wx.showToast({ title: payErr.message || '支付失败', icon: 'none' });
          }
          return;
        }
      }

      // 步骤3：轮询订单状态，以服务端确认为准
      stepLoading('确认支付...');
      const confirmed = await waitForOrderPaid(orderId, outTradeNo, isMock);

      if (!confirmed) {
        wx.hideLoading();
        this.setData({ unlockLoading: false });
        wx.showModal({
          title: '支付确认中',
          content: '您的支付已收到，系统正在确认。请稍后在「我的-已解锁」中查看，或联系客服。',
          showCancel: false,
          confirmText: '我知道了',
        });
        return;
      }

      // 步骤4：自动解锁联系方式
      stepLoading('解锁中...');
      const unlockResult = await callCloudFunction('unlock', {
        action: 'unlock',
        houseId: this.data.houseId,
      }, { toast: false });

      wx.hideLoading();
      this.setData({ unlockLoading: false });

      if (unlockResult.code === 0) {
        this.setData({
          isContactUnlocked: true,
          remainingUnlocks: unlockResult.data.remainingUnlocks !== undefined
            ? unlockResult.data.remainingUnlocks
            : this.data.remainingUnlocks,
          contactInfo: this._buildContactInfo(unlockResult.data),
        });
        wx.showToast({ title: '支付成功，已解锁', icon: 'success', duration: 2000 });
      } else if (unlockResult.code === 402) {
        // 理论上不应该出现（刚充了次数），可能是并发问题
        wx.showModal({
          title: '解锁异常',
          content: '支付已成功但解锁时出现异常。您的解锁次数已到账，请重试或联系客服。',
          confirmText: '重试',
          cancelText: '联系客服',
          success: (res) => {
            if (res.confirm) {
              this.unlockContact();
            }
          },
        });
      } else {
        throw new Error(unlockResult.message || '解锁失败');
      }
    } catch (err) {
      console.error('单次支付失败:', err);
      wx.hideLoading();
      this.setData({ unlockLoading: false });
      wx.showToast({ title: err.message || '支付失败，请重试', icon: 'none' });
    }
  },

  // 选项2：使用解锁卡（消耗1次）
  onUseUnlockCard() {
    const { remainingUnlocks } = this.data;
    if (remainingUnlocks <= 0) {
      wx.showToast({ title: '解锁次数不足，请购买解锁卡', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '确认使用解锁卡',
      content: `当前剩余 ${remainingUnlocks} 次解锁机会，本次将消耗 1 次。确认使用？`,
      confirmText: '确认使用',
      cancelText: '取消',
      confirmColor: '#FF6B6B',
      success: async (res) => {
        if (res.confirm) {
          this.setData({ showUnlockModal: false });
          await this.unlockContact();
        }
      },
    });
  },

  // 选项3：购买解锁卡套餐（跳转购买页，直接展示套餐）
  onSinglePurchase() {
    this.setData({ showUnlockModal: false });
    // 跳转到解锁卡套餐购买页，带auto参数直接展示套餐
    const houseId = this.data.houseId ? `&houseId=${this.data.houseId}` : '';
    wx.navigateTo({ url: `/pages/unlock/unlock?auto=packages${houseId}` });
  },

  async unlockContact() {
    try {
      this.setData({ unlockLoading: true });
      const result = await callCloudFunction('unlock', {
        action: 'unlock',
        houseId: this.data.houseId,
      });

      if (result.code === 0) {
        this.setData({
          isContactUnlocked: true,
          remainingUnlocks: result.data.remainingUnlocks !== undefined ? result.data.remainingUnlocks : this.data.remainingUnlocks - 1,
          contactInfo: this._buildContactInfo(result.data),
          unlockLoading: false,
        });
        wx.showToast({ title: '解锁成功', icon: 'success', duration: 2000 });
      } else if (result.code === 402 && this.data.paymentEnabled) {
        this.setData({ unlockLoading: false });
        this.showUnlockPurchasePrompt();
      } else {
        throw new Error(result.message || '解锁失败');
      }
    } catch (err) {
      console.error('解锁失败:', err);
      this.setData({ unlockLoading: false });
      wx.showToast({ title: err.message || '解锁失败，请重试', icon: 'none' });
    }
  },

  showUnlockPurchasePrompt() {
    wx.showModal({
      title: '解锁次数不足',
      content: '您的解锁次数已用完，请购买解锁卡后继续使用。',
      confirmText: '去购买',
      cancelText: '稍后',
      confirmColor: '#5B5BF8',
      success: (res) => {
        if (res.confirm) {
          const houseId = this.data.houseId ? `&houseId=${this.data.houseId}` : '';
          wx.navigateTo({ url: `/pages/unlock/unlock?auto=packages${houseId}` });
        }
      },
    });
  },

  navigateBack() {
    wx.navigateBack();
  },

  // 智能识别真实手机号（修复旧数据字段错位）
  getRealPhone(house) {
    const phone = house.contactPhone || '';
    const wechat = house.contactWechat || '';
    // 如果 contactPhone 是纯数字11位手机号，直接返回
    if (/^1[3-9]\d{9}$/.test(phone)) return phone;
    // 如果 contactPhone 含字母（可能是微信号），且 contactWechat 是纯数字手机号，交换
    if (phone && /[a-zA-Z]/.test(phone) && /^1[3-9]\d{9}$/.test(wechat)) return wechat;
    // 否则返回空（contactPhone 不像手机号）
    return '';
  },

  // 智能识别真实微信号（修复旧数据字段错位）
  getRealWechat(house) {
    const phone = house.contactPhone || '';
    const wechat = house.contactWechat || '';
    // 如果有 contactWechat，直接返回
    if (wechat) return wechat;
    // 如果 contactWechat 为空，但 contactPhone 含字母（实际是微信号）
    if (phone && /[a-zA-Z]/.test(phone)) return phone;
    return '';
  },

  // 由含真实联系方式的数据（房东详情/解锁结果）组装展示内容
  _buildContactInfo(data) {
    const phone = this.getRealPhone(data);
    const wechat = this.getRealWechat(data);
    return {
      // 号码格式不标准且没有微信时，仍展示原始号码，避免解锁后什么都看不到
      phone: phone || (wechat ? '' : (data.contactPhone || '')),
      wechat,
      contactName: data.contactName || '',
    };
  },

  // 锁定状态展示的手机号：服务端已脱敏的值直接用
  getMaskedPhone(house) {
    const phone = String(house.contactPhone || '');
    if (phone.includes('*')) return phone;
    return this.maskPhone(this.getRealPhone(house));
  },

  // 手机号脱敏：138****1234
  maskPhone(phone) {
    if (!phone || phone.length < 7) return phone || '';
    return phone.substring(0, 3) + '****' + phone.substring(phone.length - 4);
  },

  // 微信号脱敏：显示前2后2
  maskWechat(wechat) {
    if (!wechat || wechat.length < 5) return '****';
    return wechat.substring(0, 2) + '****' + wechat.substring(wechat.length - 2);
  },

  // 复制联系方式
  onCopyContact(e) {
    const { text } = e.currentTarget.dataset;
    if (!text) return;
    wx.setClipboardData({
      data: text,
      success: () => wx.showToast({ title: '已复制', icon: 'none' }),
    });
  },

  // 异步加载步行至地铁站距离
  async loadSubwayWalkInfo(house) {
    const lat = Number(house.latitude);
    const lng = Number(house.longitude);
    if (!lat || !lng) {
      console.warn('[loadSubwayWalkInfo] 房源无坐标，跳过地铁查询');
      return;
    }

    // 如果已有步行距离信息（新格式包含"步行"），直接使用，无需重新查询
    const existing = house.nearestSubway || '';
    if (existing && existing.includes('步行')) {
      console.log('[loadSubwayWalkInfo] 已有缓存数据:', existing);
      return;
    }

    // 旧格式或无数据，调用云函数获取步行距离
    // ⚠️ 使用 wx.cloud.callFunction 直接调用，不用 callCloudFunction 封装
    //    因为后者在 code !== 0 时会 reject，导致 searchSubway 失败时错误被静默吞掉
    console.log('[loadSubwayWalkInfo] 调用searchSubway, lat:', lat, 'lng:', lng);
    wx.cloud.callFunction({
      name: 'house',
      data: {
        action: 'searchSubway',
        latitude: lat,
        longitude: lng,
      },
      success: (res) => {
        const result = res.result;
        console.log('[loadSubwayWalkInfo] searchSubway返回:', JSON.stringify(result));
        if (result.code === 0 && result.data && result.data.nearestSubway) {
          this.setData({
            'house.nearestSubway': result.data.nearestSubway,
          });
          console.log('[loadSubwayWalkInfo] 已设置 nearestSubway:', result.data.nearestSubway);
        } else {
          console.warn('[loadSubwayWalkInfo] searchSubway返回但无数据:', result.code, result.message || '', 'diag:', result.data?.diag || '无');
        }
      },
      fail: (err) => {
        console.error('[loadSubwayWalkInfo] searchSubway调用失败:', err.errMsg || err);
      },
    });
  },

  // 点击地址，打开地图查看房源位置
  onOpenMap() {
    const { latitude, longitude, displayAddress } = this.data.house;
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!lat || !lng) {
      wx.showToast({ title: '该房源未设置位置信息', icon: 'none' });
      return;
    }
    
    // 先尝试打开腾讯地图小程序导航，失败则回退到内置地图
    wx.navigateToMiniProgram({
      appId: 'wxd8b6d171b1172f72', // 腾讯地图小程序
      path: `pages/route/route?to=${lat},${lng}&referer=转租鸭`,
      envVersion: 'release',
      fail: () => {
        // 回退到内置地图（内置地图的"去这里"按钮可导航）
        wx.openLocation({
          latitude: lat,
          longitude: lng,
          name: displayAddress || '房源位置',
          address: displayAddress || '',
          scale: 16,
        });
      }
    });
  },

  onShareAppMessage() {
    const { house } = this.data;
    const addr = house ? (house.district || house.displayAddress || '') : '';
    const title = house
      ? `${house.priceText || ''}/月 · ${house.roomTypeText || ''}${addr ? ' · ' + addr : ''}`
      : '转租鸭 - 发现好房源';
    return {
      title,
      path: withInviter(`/pages/detail/detail?id=${this.data.houseId}&from=share`),
      imageUrl: house && house.images && house.images[0] ? house.images[0] : '',
    };
  },

  onShareTimeline() {
    const { house } = this.data;
    const addr = house ? (house.district || house.displayAddress || '') : '';
    const title = house
      ? `${house.priceText || ''}/月 · ${house.roomTypeText || ''}${addr ? ' · ' + addr : ''}`
      : '转租鸭 - 发现好房源';
    return {
      title,
      query: timelineQuery(`id=${this.data.houseId}&from=timeline`),
      imageUrl: house && house.images && house.images[0] ? house.images[0] : '',
    };
  },
});
