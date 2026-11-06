// pages/publish/publish.js - 发布房源页
const { callCloudFunction, publishHouse, uploadFile } = require('../../utils/request-cloud');
const { checkLogin, requireLogin } = require('../../utils/auth');
const { isAdminUser, getAdminHouseTags, getAdminHouseFacilities, getAdminHouseDescriptionPrefix } = require('../../utils/admin-config');
const app = getApp();

Page({
  data: {
    // 图片列表（3-6张）
    images: [],
    maxImages: 6,
    minImages: 3,
    // 视频（选填，1个）
    video: null,           // { url, uploaded }
    // 房源验真
    contractImages: [],    // 合同关键页图片（最多3张）
    verifyVideo: '',       // 随机数字验证视频
    verifyCode: '',        // 验证随机数字码
    // 必填字段
    location: '',         // 详细地址（地图选取）
    locationName: '',     // 小区/地点名称
    latitude: 0,
    longitude: 0,
    district: '',         // 行政区
    roomType: '',         // 户型
    roomTypeLabel: '',    // 户型显示文本
    houseType: '',        // 房源类型
    houseTypeLabel: '',   // 房源类型标签
    price: '',            // 价格（元/月）
    expiryDate: '',       // 到期日期（YYYY-MM-DD）
    remainingMonthsHint: '', // 自动计算的剩余月数提示
    phoneNumber: '',      // 手机号（选填）
    wechatId: '',         // 微信号（选填）
    // 选填字段
    orientation: '',      // 朝向
    floor: '',            // 楼层
    area: '',             // 面积
    notes: '',            // 备注
    features: '',         // 亮点标签（如近地铁）
    balcony: '',          // 阳台：有/无
    elevator: '',         // 电梯：有/无
    pet: '',              // 宠物：可养/不可养
    // 管理员状态
    isAdmin: false,       // 当前用户是否为管理员
    adminTags: [],        // 管理员专属标签
    // 最近地铁站
    nearestSubway: '',    // 如 "距张江高科站约480米"
    // 修改模式
    isModifyMode: false,   // 是否为修改模式
    modifyHouseId: null,   // 修改的房源ID
    // 选项
    // 整租滚动选择器
    roomOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    hallOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    bathOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    roomPickerValue: [0, 0, 0],         // picker-view 当前索引 [室, 厅, 卫]，默认 0室0厅0卫
    roomSelectMode: 'none',             // 'none' | 'whole' | 'sub'
    // 合租选项（不变）
    roomTypeOptions: [
      { label: '合租-主卧', value: 'sub_master', group: 'sub' },
      { label: '合租-次卧', value: 'sub_second', group: 'sub' },
      { label: '合租-其他', value: 'sub_other', group: 'sub' },
    ],
    roomTypeGroups: [
      { title: '合租', group: 'sub', items: ['主卧', '次卧', '其他'], values: ['sub_master', 'sub_second', 'sub_other'] },
    ],
    orientationOptions: ['南', '北', '东', '西', '东南', '西南', '东北', '西北'],
    houseTypeOptions: [
      { label: '小区房', value: 'community' },
      { label: '城中村', value: 'village' },
      { label: '独栋公寓', value: 'apartment' },
      { label: '豪宅别墅', value: 'villa' },
      { label: '其他', value: 'other' },
    ],
    facilityOptions: [
      '独立卫浴', '配套家电', '拎包入住', '近地铁', '近商圈', '电梯房', '有停车位', '允许养宠物',
      '暖气', '空调', '洗衣机', '冰箱', '热水器', '宽带', '天然气', '阳台', '飘窗', '朝南',
      '精装修', '新装修', '简装修', '毛坯', '可做饭', '可养宠物', '独门独户', '室友少', '安静',
      '采光好', '通风好', '视野好', '楼层好', '小区环境好', '物业管理好', '安全', '便捷'
    ],
    selectedFacilities: [],
    // 设施配套（图标化）
    facilityGroups: [
      {
        name: '通用',
        items: [
          { icon: '📶', name: 'WiFi', value: 'WiFi', selected: false },
          { icon: '📺', name: '电视', value: '电视', selected: false },
          { icon: '🔥', name: '供暖', value: '供暖', selected: false },
          { icon: '❄️', name: '空调', value: '空调', selected: false },
          { icon: '🚪', name: '衣柜', value: '衣柜', selected: false },
          { icon: '🪑', name: '椅子', value: '椅子', selected: false },
          { img: '/assets/icons/facility-table.svg', name: '桌子', value: '桌子', selected: false },
          { icon: '🛏️', name: '床', value: '床', selected: false },
          { icon: '🛋️', name: '沙发', value: '沙发', selected: false },
          { icon: '📚', name: '书架', value: '书架', selected: false },
        ]
      },
      {
        name: '厨卫',
        items: [
          { icon: '🧊', name: '冰箱', value: '冰箱', selected: false },
          { icon: '🔥', name: '燃气灶', value: '燃气灶', selected: false },
          { icon: '📦', name: '微波炉', value: '微波炉', selected: false },
          { icon: '💨', name: '油烟机', value: '油烟机', selected: false },
          { icon: '🥘', name: '烤箱', value: '烤箱', selected: false },
          { img: '/assets/icons/facility-washing-machine.svg', name: '洗衣机', value: '洗衣机', selected: false },
          { icon: '♨️', name: '热水器', value: '热水器', selected: false },
          { icon: '🚽', name: '马桶', value: '马桶', selected: false },
          { icon: '🚿', name: '淋浴', value: '淋浴', selected: false },
          { icon: '🪞', name: '试衣镜', value: '试衣镜', selected: false },
        ]
      }
    ],
    // UI状态
    submitting: false,
    showRoomTypePicker: false,
    showHouseTypePicker: false,
    showOrientationPicker: false,
  },

  onShow() {
    // 设置今天日期作为最早可选日期
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    this.setData({ todayDate: today });

    if (!checkLogin()) {
      requireLogin(() => {
        // 已登录（同步回调），检查管理员状态
        this.checkAdminStatus();
        // 检查是否有要修改的房源数据
        this.loadModifyData();
      });
    } else {
      // 已登录，检查管理员状态
      this.checkAdminStatus();
      // 检查是否有要修改的房源数据
      this.loadModifyData();
    }
  },

  // 从转租鸭聊天带过来的草稿
  async loadAgentDraft(draftId) {
    if (this._draftId === draftId) return;
    this._draftId = draftId;
    try {
      const r = await callCloudFunction('agent', { action: 'getDraft', draftId }, { toast: false });
      const d = r.data.data || {};
      const expiryDate = d.expiryDate || (d.remainingDays ? new Date(Date.now() + d.remainingDays * 864e5).toISOString().slice(0, 10) : '');
      this.setData({
        images: (d.houseImages || []).map((url) => ({ url, uploaded: String(url).startsWith('cloud://') })),
        location: d.address || '', locationName: d.title || '',
        district: d.city ? (d.district ? `${d.city}-${d.district}` : d.city) : '',
        roomType: d.roomType || '', roomTypeLabel: this.getRoomTypeLabel(d.roomType || ''),
        price: d.monthlyRent || '', expiryDate, remainingMonthsHint: expiryDate ? this.calcRemainingHint(expiryDate) : '',
        area: d.area || '', notes: d.description || '',
      });
      this._restoreRoomPickerState();
      wx.showToast({ title: '已带入鸭鸭记下的信息', icon: 'none' });
    } catch (e) {
      console.warn('草稿加载失败', e);
    }
  },

  // 加载修改数据
  loadModifyData() {
    const pages = getCurrentPages();
    const draftId = pages.length && pages[pages.length - 1].options && pages[pages.length - 1].options.draftId;
    if (draftId) this.loadAgentDraft(draftId);
    const modifyData = wx.getStorageSync('modify_house_data');
    if (modifyData && modifyData.isModify) {
      console.log('发现要修改的房源数据:', modifyData);
      
      // 填充表单数据
      this.setData({
        // 图片
        images: (modifyData.houseImages || modifyData.images || []).map(url => ({ url, uploaded: url && url.startsWith('cloud://') })),
        // 位置信息
        location: modifyData.location || modifyData.address || '',
        locationName: modifyData.locationName || modifyData.title || '',
        // 如果数据库中有city和district，组合成"城市-行政区"格式
        district: modifyData.city
          ? (modifyData.district ? `${modifyData.city}-${modifyData.district}` : modifyData.city)
          : this.parseDistrict(modifyData.district || modifyData.address || ''),
        latitude: modifyData.latitude || 0,
        longitude: modifyData.longitude || 0,
        // 房源信息
        roomType: modifyData.roomType || modifyData.room_type || '',
        roomTypeLabel: this.getRoomTypeLabel(modifyData.roomType || modifyData.room_type || ''),
        houseType: modifyData.houseType || '',
        houseTypeLabel: modifyData.houseType ? this.data.houseTypeOptions.find(o => o.value === modifyData.houseType)?.label || '' : '',
        price: modifyData.monthlyRent || modifyData.price || '',
        expiryDate: modifyData.expiryDate || '',
        remainingMonthsHint: modifyData.expiryDate ? this.calcRemainingHint(modifyData.expiryDate) : '',
        phoneNumber: modifyData.contactPhone || modifyData.phoneNumber || '',
        wechatId: modifyData.contactWechat || modifyData.wechatId || '',
        // 其他信息
        orientation: modifyData.orientation || '',
        floor: modifyData.floor || '',
        area: modifyData.area || '',
        notes: modifyData.description || modifyData.notes || '',
        features: modifyData.features || '',
        // 补充信息（阳台、电梯、宠物）
        balcony: modifyData.balcony || '',
        elevator: modifyData.elevator || '',
        pet: modifyData.pet || '',
        // 配套设施
        selectedFacilities: modifyData.facilities || modifyData.selectedFacilities || [],
        // 视频
        video: modifyData.houseVideo ? { url: modifyData.houseVideo, uploaded: modifyData.houseVideo.startsWith('cloud://') } : null,
        // 房源验真
        contractImages: modifyData.contractImages || (modifyData.contractImage ? [modifyData.contractImage] : []),
        verifyVideo: modifyData.gestureVideo || modifyData.verifyVideo || '',
        verifyCode: modifyData.verifyCode || '',
        // 标记为修改模式
        isModifyMode: true,
        modifyHouseId: modifyData.originalId,
      });
      
      // 更新设施配套的选中状态
      const loadedFacilities = modifyData.facilities || modifyData.selectedFacilities || [];
      const facilityGroups = this.data.facilityGroups.map(group => ({
        ...group,
        items: group.items.map(item => ({
          ...item,
          selected: loadedFacilities.includes(item.value)
        }))
      }));
      this.setData({ facilityGroups });

      // 恢复户型选择器状态（roomSelectMode + roomPickerValue）
      this._restoreRoomPickerState();
      
      // 显示修改提示
      wx.showToast({ 
        title: '已加载房源信息，请修改后重新发布', 
        icon: 'success',
        duration: 3000
      });
      
      // 清空修改数据，避免重复加载
      wx.removeStorageSync('modify_house_data');
    }
  },

  // 检查管理员状态（优先从 globalData 获取，兜底用 admin-config）
  checkAdminStatus() {
    const isAdmin = app.globalData.isAdmin || isAdminUser();
    const adminTags = isAdmin ? getAdminHouseTags() : [];
    
    this.setData({
      isAdmin,
      adminTags,
    });

    // 如果是管理员，首次进入时自动选中默认设施（只选页面上展示的，保证可以取消）
    if (isAdmin && !this._adminDefaultsApplied && this.data.selectedFacilities.length === 0) {
      this._adminDefaultsApplied = true;
      const displayedFacilities = [];
      this.data.facilityGroups.forEach(group => {
        group.items.forEach(item => displayedFacilities.push(item.value));
      });
      const availableFacilities = getAdminHouseFacilities()
        .filter(facility => displayedFacilities.includes(facility))
        .slice(0, 5); // 最多选5个
      this.setData({
        selectedFacilities: availableFacilities,
        facilityGroups: this.data.facilityGroups.map(group => ({
          ...group,
          items: group.items.map(item => ({
            ...item,
            selected: availableFacilities.includes(item.value),
          })),
        })),
      });
    }
  },

  // ===== 图片管理 =====
  onChooseImage() {
    const { images, maxImages } = this.data;
    const remaining = maxImages - images.length;
    if (remaining <= 0) {
      wx.showToast({ title: `最多上传${maxImages}张图片`, icon: 'none' });
      return;
    }
    wx.showActionSheet({
      itemList: ['从相册选择', '拍照上传'],
      success: (res) => {
        const sourceType = res.tapIndex === 0 ? ['album'] : ['camera'];
        wx.chooseMedia({
          count: remaining,
          mediaType: ['image'],
          sourceType: sourceType,
          sizeType: ['compressed'],
          success: (mediaRes) => {
            const newImages = mediaRes.tempFiles.map((f) => ({ url: f.tempFilePath, uploaded: false }));
            this.setData({ images: [...images, ...newImages] });
          },
        });
      },
    });
  },

  onDeleteImage(e) {
    const { index } = e.currentTarget.dataset;
    const images = this.data.images.filter((_, i) => i !== index);
    this.setData({ images });
  },

  onPreviewImage(e) {
    const { index } = e.currentTarget.dataset;
    const urls = this.data.images.map((i) => i.url);
    wx.previewImage({ current: urls[index], urls });
  },

  // ===== 视频管理 =====
  onChooseVideo() {
    wx.showActionSheet({
      itemList: ['从相册选择', '拍摄视频'],
      success: (res) => {
        const sourceType = res.tapIndex === 0 ? ['album'] : ['camera'];
        wx.chooseMedia({
          count: 1,
          mediaType: ['video'],
          sourceType: sourceType,
          maxDuration: 30,
          camera: 'back',
          success: (mediaRes) => {
            const tempFile = mediaRes.tempFiles[0];
            if (tempFile.duration > 30) {
              wx.showToast({ title: '视频不能超过30秒', icon: 'none' });
              return;
            }
            this.setData({
              video: { url: tempFile.tempFilePath, uploaded: false },
            });
            wx.showToast({ title: '视频已选择', icon: 'success' });
          },
        });
      },
    });
  },

  onDeleteVideo() {
    this.setData({ video: null });
  },

  onPreviewVideo() {
    if (this.data.video) {
      wx.previewMedia({
        sources: [{ url: this.data.video.url, type: 'video' }],
        current: 0,
      });
    }
  },

  // ===== 房源验真 =====
  // 选择合同图片
  onChooseContract() {
    wx.showModal({
      title: '提示',
      content: '本功能用于验证房源真实性，请上传包含房源地址、房东/租客姓名等信息的关键页（最多3张）',
      confirmText: '知道了',
      confirmColor: '#5B5BF8',
      success: (modalRes) => {
        if (modalRes.confirm) {
          const remaining = 3 - this.data.contractImages.length;
          if (remaining <= 0) {
            wx.showToast({ title: '最多上传3张合同页', icon: 'none' });
            return;
          }
          wx.chooseMedia({
            count: remaining,
            mediaType: ['image'],
            sourceType: ['album', 'camera'],
            success: (res) => {
              const tempFilePaths = res.tempFiles.map(file => file.tempFilePath);
              const contractImages = [...this.data.contractImages, ...tempFilePaths].slice(0, 3);
              this.setData({ contractImages });
              wx.showToast({ title: `已选择${contractImages.length}张合同页`, icon: 'success' });
            },
          });
        }
      }
    });
  },

  // 预览合同图片
  onPreviewContract(e) {
    const { index } = e.currentTarget.dataset;
    const images = this.data.contractImages;
    if (images && images.length > 0) {
      wx.previewImage({
        urls: images,
        current: images[index] || images[0],
      });
    }
  },

  // 删除合同图片
  onDeleteContract(e) {
    const { index } = e.currentTarget.dataset;
    const images = [...this.data.contractImages];
    images.splice(index, 1);
    this.setData({ contractImages: images });
  },

  // 选择验证视频（随机读数字）
  onChooseVerifyVideo() {
    // 生成4位随机数字验证码
    const verifyCode = String(Math.floor(1000 + Math.random() * 9000));

    wx.showModal({
      title: '房源真实性验证',
      content: `为了证明房源真实，请在本房屋室内拍摄一段短视频，并在视频中朗读以下数字：\n\n      「${verifyCode}」\n\n拍摄要求：\n• 需拍到房屋室内真实画面\n• 在视频中清晰朗读上述数字\n• 无需露脸，时长30秒以内\n\n该视频仅用于审核验证，不会公开展示。`,
      confirmText: '开始拍摄',
      confirmColor: '#5B5BF8',
      cancelText: '取消',
      success: (modalRes) => {
        if (modalRes.confirm) {
          wx.showActionSheet({
            itemList: ['从相册选择', '拍摄视频'],
            success: (res) => {
              const sourceType = res.tapIndex === 0 ? ['album'] : ['camera'];
              wx.chooseMedia({
                count: 1,
                mediaType: ['video'],
                sourceType: sourceType,
                maxDuration: 30,
                camera: 'back',
                success: (mediaRes) => {
                  const { tempFilePath, duration } = mediaRes.tempFiles[0];
                  if (duration > 30) {
                    wx.showToast({ title: '视频不能超过30秒', icon: 'none' });
                    return;
                  }
                  this.setData({ verifyVideo: tempFilePath, verifyCode: verifyCode });
                  wx.showToast({ title: '视频已选择', icon: 'success' });
                },
              });
            },
          });
        }
      }
    });
  },

  // 删除验证视频
  onDeleteVerifyVideo() {
    this.setData({ verifyVideo: '', verifyCode: '' });
  },

  // ===== 地图选位 =====
  async onChooseLocation() {
    try {
      const res = await wx.chooseLocation({});
      this.setData({
        location: res.address,
        locationName: res.name,
        latitude: res.latitude,
        longitude: res.longitude,
        nearestSubway: '搜索中...',
      });
      // 解析城市和行政区（解析不出时清空，不沿用上一次选择的位置）
      this.setData({ district: this.parseDistrict(res.address) });
      // 搜索最近地铁站
      this.searchNearestSubway(res.latitude, res.longitude);
    } catch (e) {
      if (e.errMsg && e.errMsg.includes('cancel')) return;
      wx.showToast({ title: '选择位置失败', icon: 'none' });
    }
  },

  // 搜索最近地铁站（通过云函数代理，避免 API Key 暴露在前端）
  searchNearestSubway(lat, lng) {
    // 调用云函数查询最近地铁站，API Key 存储在云端环境变量中
    wx.cloud.callFunction({
      name: 'house',
      data: {
        action: 'searchSubway',
        latitude: lat,
        longitude: lng,
      },
      success: (res) => {
        const result = res.result;
        if (result.code === 0 && result.data && result.data.nearestSubway) {
          this.setData({ nearestSubway: result.data.nearestSubway });
        } else {
          this.setData({ nearestSubway: '' });
        }
      },
      fail: () => {
        // 云函数不可用时降级为本地请求（仅开发环境）
        this.searchNearestSubwayFallback(lat, lng);
      },
    });
  },

  // 降级方案：直接请求地图 API（仅开发调试用，Key 从配置读取）
  searchNearestSubwayFallback(lat, lng) {
    // ⚠️ 仅开发调试：生产环境应使用云函数代理
    const TMAP_KEY = process.env.TMAP_KEY || ''; // 不再硬编码
    if (!TMAP_KEY) {
      this.setData({ nearestSubway: '' });
      return;
    }
    wx.request({
      url: 'https://apis.map.qq.com/ws/place/v1/search',
      data: {
        keyword: '地铁站',
        boundary: `nearby(${lat},${lng},2000)`,
        page_size: 1,
        page_index: 1,
        orderby: '_distance',
        key: TMAP_KEY,
      },
      success: (res) => {
        if (res.data && res.data.status === 0 && res.data.data && res.data.data.length > 0) {
          const station = res.data.data[0];
          const distance = Math.round(station._distance);
          // 提取站名（去掉"站"后面的冗余字）
          let name = station.title || station.name || '未知地铁站';
          // 去掉括号内的内容
          name = name.replace(/[（(].*?[）)]/g, '').trim();
          if (name.endsWith('地铁站')) name = name.slice(0, -3);
          if (name.endsWith('站')) name = name.slice(0, -1);
          let distanceText = '';
          if (distance < 1000) {
            distanceText = `${distance}米`;
          } else {
            distanceText = `${(distance / 1000).toFixed(1)}公里`;
          }
          this.setData({ nearestSubway: `距${name}站约${distanceText}` });
        } else {
          this.setData({ nearestSubway: '' });
        }
      },
      fail: () => {
        this.setData({ nearestSubway: '' });
      },
    });
  },

  // 从地址解析出 "城市-行政区"，只识别到城市时返回 "城市"，都识别不出返回 ''
  parseDistrict(address) {
    if (!address) return '';
    
    // 全国主要城市的行政区
    const cityDistricts = {
      '上海': ['浦东新区', '闵行区', '徐汇区', '杨浦区', '长宁区', '静安区', '虹口区', '虹桥', '松江区', '嘉定区', '宝山区', '普陀区', '黄浦区', '青浦区', '奉贤区', '金山区', '崇明区'],
      '北京': ['东城区', '西城区', '朝阳区', '海淀区', '丰台区', '石景山区', '通州区', '顺义区', '大兴区', '昌平区', '房山区', '门头沟区', '怀柔区', '平谷区', '密云区', '延庆区'],
      '广州': ['越秀区', '天河区', '海珠区', '荔湾区', '白云区', '黄埔区', '番禺区', '花都区', '南沙区', '从化区', '增城区'],
      '深圳': ['福田区', '罗湖区', '南山区', '盐田区', '宝安区', '龙岗区', '龙华区', '坪山区', '光明区', '大鹏新区'],
      '杭州': ['上城区', '下城区', '江干区', '拱墅区', '西湖区', '滨江区', '萧山区', '余杭区', '富阳区', '临安区', '建德市', '桐庐县', '淳安县'],
      '南京': ['玄武区', '秦淮区', '建邺区', '鼓楼区', '浦口区', '栖霞区', '雨花台区', '江宁区', '六合区', '溧水区', '高淳区'],
      '成都': ['锦江区', '青羊区', '金牛区', '武侯区', '成华区', '高新区', '龙泉驿区', '青白江区', '新都区', '温江区', '双流区', '郫都区', '新津区', '简阳市', '都江堰市', '彭州市', '邛崃市', '崇州市', '金堂县', '大邑县', '蒲江县'],
      '武汉': ['江岸区', '江汉区', '硚口区', '汉阳区', '武昌区', '青山区', '洪山区', '东西湖区', '汉南区', '蔡甸区', '江夏区', '黄陂区', '新洲区'],
      '重庆': ['渝中区', '大渡口区', '江北区', '沙坪坝区', '九龙坡区', '南岸区', '北碚区', '渝北区', '巴南区', '万州区', '涪陵区', '永川区', '璧山区', '大足区', '綦江区', '江津区', '合川区', '南川区', '铜梁区', '潼南区', '荣昌区', '开州区', '梁平区', '武隆区', '城口县', '丰都县', '垫江县', '忠县', '云阳县', '奉节县', '巫山县', '巫溪县', '石柱土家族自治县', '秀山土家族苗族自治县', '酉阳土家族苗族自治县', '彭水苗族土家族自治县'],
      '苏州': ['姑苏区', '虎丘区', '吴中区', '相城区', '吴江区', '常熟市', '张家港市', '昆山市', '太仓市'],
      '天津': ['和平区', '河东区', '河西区', '南开区', '河北区', '红桥区', '东丽区', '西青区', '津南区', '北辰区', '武清区', '宝坻区', '滨海新区', '宁河区', '静海区', '蓟州区'],
      '西安': ['新城区', '碑林区', '莲湖区', '灞桥区', '未央区', '雁塔区', '阎良区', '临潼区', '长安区', '高陵区', '鄠邑区', '蓝田县', '周至县'],
      '郑州': ['中原区', '二七区', '管城回族区', '金水区', '上街区', '惠济区', '中牟县', '巩义市', '荥阳市', '新密市', '新郑市', '登封市'],
      '长沙': ['芙蓉区', '天心区', '岳麓区', '开福区', '雨花区', '望城区', '长沙县', '浏阳市', '宁乡市'],
      '沈阳': ['和平区', '沈河区', '大东区', '皇姑区', '铁西区', '苏家屯区', '浑南区', '沈北新区', '于洪区', '辽中区', '新民市', '法库县', '康平县'],
      '青岛': ['市南区', '市北区', '黄岛区', '崂山区', '李沧区', '城阳区', '即墨区', '胶州市', '平度市', '莱西市'],
      '大连': ['中山区', '西岗区', '沙河口区', '甘井子区', '旅顺口区', '金州区', '普兰店区', '瓦房店市', '庄河市', '长海县'],
      '厦门': ['思明区', '海沧区', '湖里区', '集美区', '同安区', '翔安区'],
      '宁波': ['海曙区', '江北区', '北仑区', '镇海区', '鄞州区', '奉化区', '余姚市', '慈溪市', '宁海县', '象山县'],
      '无锡': ['梁溪区', '锡山区', '惠山区', '滨湖区', '新吴区', '江阴市', '宜兴市'],
      '佛山': ['禅城区', '南海区', '顺德区', '三水区', '高明区'],
      '东莞': ['莞城街道', '南城街道', '东城街道', '万江街道', '石碣镇', '石龙镇', '茶山镇', '石排镇', '企石镇', '横沥镇', '桥头镇', '谢岗镇', '东坑镇', '常平镇', '寮步镇', '樟木头镇', '大朗镇', '黄江镇', '清溪镇', '塘厦镇', '凤岗镇', '大岭山镇', '长安镇', '虎门镇', '厚街镇', '沙田镇', '道滘镇', '洪梅镇', '麻涌镇', '望牛墩镇', '中堂镇', '高埗镇'],
      '合肥': ['瑶海区', '庐阳区', '蜀山区', '包河区', '长丰县', '肥东县', '肥西县', '庐江县', '巢湖市'],
      '福州': ['鼓楼区', '台江区', '仓山区', '马尾区', '晋安区', '长乐区', '福清市', '闽侯县', '连江县', '罗源县', '闽清县', '永泰县', '平潭县'],
      '济南': ['历下区', '市中区', '槐荫区', '天桥区', '历城区', '长清区', '章丘区', '济阳区', '莱芜区', '钢城区', '平阴县', '商河县'],
      '哈尔滨': ['道里区', '南岗区', '道外区', '平房区', '松北区', '香坊区', '呼兰区', '阿城区', '双城区', '依兰县', '方正县', '宾县', '巴彦县', '木兰县', '通河县', '延寿县', '尚志市', '五常市'],
      '长春': ['南关区', '宽城区', '朝阳区', '二道区', '绿园区', '双阳区', '九台区', '农安县', '榆树市', '德惠市', '公主岭市'],
      '石家庄': ['长安区', '桥西区', '新华区', '井陉矿区', '裕华区', '藁城区', '鹿泉区', '栾城区', '井陉县', '正定县', '行唐县', '灵寿县', '高邑县', '深泽县', '赞皇县', '无极县', '平山县', '元氏县', '赵县', '晋州市', '新乐市'],
      '南昌': ['东湖区', '西湖区', '青云谱区', '青山湖区', '新建区', '红谷滩区', '南昌县', '安义县', '进贤县'],
      '南宁': ['兴宁区', '青秀区', '江南区', '西乡塘区', '良庆区', '邕宁区', '武鸣区', '横州市', '宾阳县', '上林县', '马山县', '隆安县'],
      '太原': ['小店区', '迎泽区', '杏花岭区', '尖草坪区', '万柏林区', '晋源区', '清徐县', '阳曲县', '娄烦县', '古交市'],
      '昆明': ['五华区', '盘龙区', '官渡区', '西山区', '东川区', '呈贡区', '晋宁区', '富民县', '宜良县', '石林彝族自治县', '嵩明县', '禄劝彝族苗族自治县', '寻甸回族彝族自治县', '安宁市'],
      '贵阳': ['南明区', '云岩区', '花溪区', '乌当区', '白云区', '观山湖区', '开阳县', '息烽县', '修文县', '清镇市'],
      '兰州': ['城关区', '七里河区', '西固区', '安宁区', '红古区', '永登县', '皋兰县', '榆中县'],
      '海口': ['秀英区', '龙华区', '琼山区', '美兰区'],
      '银川': ['兴庆区', '西夏区', '金凤区', '永宁县', '贺兰县', '灵武市'],
      '西宁': ['城东区', '城中区', '城西区', '城北区', '大通回族土族自治县', '湟中区', '湟源县'],
      '乌鲁木齐': ['天山区', '沙依巴克区', '新市区', '水磨沟区', '头屯河区', '达坂城区', '米东区', '乌鲁木齐县'],
      '拉萨': ['城关区', '堆龙德庆区', '达孜区', '林周县', '当雄县', '尼木县', '曲水县', '墨竹工卡县'],
      '香港': [],
      '澳门': [],
    };

    const knownCities = Object.keys(cityDistricts);
    const findDistrict = (city) => (cityDistricts[city] || []).find(district => address.includes(district)) || '';
    const withDistrict = (city) => {
      const district = findDistrict(city);
      return district ? `${city}-${district}` : city;
    };
    // 地址中出现的城市，按出现位置从前到后排序
    const citiesByPosition = (suffix = '') => knownCities
      .filter(city => address.includes(city + suffix))
      .sort((a, b) => address.indexOf(a + suffix) - address.indexOf(b + suffix));

    // 1. 地址以"省+市"或"市"开头时以此为准，不会被后面的路名（如"上海路"）带偏
    const prefix = address.match(/^(?:[^市区县]{2,12}?(?:省|自治区))?(?:[^市区县]{2,12}?自治州)?([^市省区县路街道巷号\d\s]{2,4}?)市/);
    if (prefix) return withDistrict(prefix[1]);

    // 2. 地址中出现"<城市>市"
    const cityWithSuffix = citiesByPosition('市')[0];
    if (cityWithSuffix) return withDistrict(cityWithSuffix);

    // 3. 地址中出现城市名，且同时出现该城市的行政区
    const mentionedCities = citiesByPosition();
    const mentionedWithDistrict = mentionedCities.find(city => findDistrict(city));
    if (mentionedWithDistrict) return withDistrict(mentionedWithDistrict);

    // 4. 只出现行政区（如"静安区南京西路"）
    const cityOfDistrict = knownCities.find(city => findDistrict(city));
    if (cityOfDistrict) return withDistrict(cityOfDistrict);

    // 5. 只出现城市名；都没有匹配到时返回空字符串
    return mentionedCities[0] || '';
  },

  // ===== 户型选择 =====
  onRoomTypeTap() {
    // 打开弹窗前，从已有选择恢复 picker 状态
    this._restoreRoomPickerState();
    this.setData({ showRoomTypePicker: true });
  },

  // 从 roomType 恢复 picker-view 的选中索引和模式
  _restoreRoomPickerState() {
    const { roomType, roomOptions, hallOptions, bathOptions } = this.data;
    if (roomType && roomType.startsWith('whole_')) {
      const match = roomType.match(/whole_(\d+\+?)r(\d+\+?)l(\d+\+?)b/);
      if (match) {
        const roomVal = match[1];
        const hallVal = match[2] === 'null' || match[2] === 'undefined' ? '0' : match[2];
        const bathVal = match[3] === 'null' || match[3] === 'undefined' ? '0' : match[3];
        // '10+' 保留字符串，纯数字转 number 以匹配数组中的数字元素
        const room = roomVal.includes('+') ? roomVal : parseInt(roomVal);
        const hall = hallVal.includes('+') ? hallVal : parseInt(hallVal);
        const bath = bathVal.includes('+') ? bathVal : parseInt(bathVal);
        const roomIdx = roomOptions.indexOf(room);
        const hallIdx = hallOptions.indexOf(hall);
        const bathIdx = bathOptions.indexOf(bath);
        this.setData({
          roomPickerValue: [
            roomIdx >= 0 ? roomIdx : 0,
            hallIdx >= 0 ? hallIdx : 0,
            bathIdx >= 0 ? bathIdx : 0,
          ],
          roomSelectMode: 'whole',
        });
      }
    } else if (roomType && roomType.startsWith('sub_')) {
      this.setData({ roomSelectMode: 'sub' });
    } else {
      this.setData({ roomSelectMode: 'none' });
    }
  },

  // 整租 picker-view 滚动回调
  onRoomPickerChange(e) {
    this.setData({
      roomPickerValue: e.detail.value,
      roomSelectMode: 'whole',
      // 清除合租选中
      roomType: '',
      roomTypeLabel: '',
    });
  },

  // 确认户型（整租+合租统一确定按钮）
  onConfirmRoomType() {
    const { roomSelectMode, roomPickerValue, roomOptions, hallOptions, bathOptions, roomType, roomTypeLabel } = this.data;

    // 整租：从 picker-view 读取
    if (roomSelectMode === 'whole') {
      const room = roomOptions[roomPickerValue[0]];
      const hall = hallOptions[roomPickerValue[1]];
      const bath = bathOptions[roomPickerValue[2]];
      const label = `${room}室${hall}厅${bath}卫`;
      const value = `whole_${room}r${hall}l${bath}b`;
      this.setData({
        roomType: value,
        roomTypeLabel: `整租·${label}`,
        showRoomTypePicker: false,
      });
      return;
    }

    // 合租：直接关闭
    if (roomSelectMode === 'sub' && roomType && roomType.startsWith('sub_')) {
      this.setData({ showRoomTypePicker: false });
      return;
    }

    // 什么都没选
    wx.showToast({ title: '请选择户型', icon: 'none' });
  },

  // 选择合租户型（标记选中，不关闭弹窗）
  onSelectRoomType(e) {
    const { value } = e.currentTarget.dataset;
    // 再次点击取消选中
    if (this.data.roomType === value && this.data.roomSelectMode === 'sub') {
      this.setData({ roomType: '', roomTypeLabel: '', roomSelectMode: 'none' });
      return;
    }
    const label = this.data.roomTypeOptions.find((o) => o.value === value)?.label || '';
    this.setData({
      roomType: value,
      roomTypeLabel: label,
      roomSelectMode: 'sub',
    });
  },

  // ===== 房源类型选择 =====
  onHouseTypeTap() {
    this.setData({ showHouseTypePicker: true });
  },

  onSelectHouseType(e) {
    const { value, label } = e.currentTarget.dataset;
    this.setData({ houseType: value, houseTypeLabel: label, showHouseTypePicker: false });
  },

  closePicker() {
    // 关闭弹窗时恢复选中模式（用于下次打开时高亮）
    this._restoreRoomPickerState();
    this.setData({ showRoomTypePicker: false, showHouseTypePicker: false, showOrientationPicker: false });
  },

  // 阻止事件冒泡
  stopProp() {
    // 空方法，仅用于阻止事件冒泡
  },

  // ===== 朝向选择 =====
  onOrientationTap() {
    this.setData({ showOrientationPicker: true });
  },

  onSelectOrientation(e) {
    this.setData({ orientation: e.currentTarget.dataset.value, showOrientationPicker: false });
  },

  // ===== 输入绑定 =====
  onPriceInput(e) { this.setData({ price: e.detail.value }); },
  onExpiryDateChange(e) {
    const dateStr = e.detail.value;
    const hint = this.calcRemainingHint(dateStr);
    this.setData({ expiryDate: dateStr, remainingMonthsHint: hint });
  },

  // 根据到期日期计算剩余月数提示
  calcRemainingHint(dateStr) {
    if (!dateStr) return '';
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const expiry = new Date(dateStr);
    const diffMs = expiry - today;
    if (diffMs <= 0) return '已到期';
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays < 30) return '剩余不足1个月';
    const diffMonths = Math.round(diffDays / 30);
    if (diffMonths >= 12) {
      const years = Math.floor(diffMonths / 12);
      const remainMonths = diffMonths % 12;
      return remainMonths > 0 ? `剩余约${years}年${remainMonths}个月` : `剩余约${years}年`;
    }
    return `剩余${diffMonths}个月`;
  },

  // 根据 roomType value 生成显示标签
  getRoomTypeLabel(type) {
    if (!type) return '';
    // 新格式：whole_XrYlZb（整租X室Y厅Z卫），支持 10+ 表示超过10
    const match = type.match(/whole_(\d+\+?)r(\d+\+?)l(\d+\+?)b/);
    if (match) {
      const room = match[1];
      const hall = match[2] === 'null' || match[2] === 'undefined' ? '0' : match[2];
      const bath = match[3] === 'null' || match[3] === 'undefined' ? '0' : match[3];
      return `整租·${room}室${hall}厅${bath}卫`;
    }
    // 兼容旧格式
    const map = {
      'whole_single': '整租·单间', 'whole_studio': '整租·一居室',
      'whole_one': '整租·一室一厅', 'whole_two': '整租·两室一厅', 'whole_other': '整租·其他',
      'sub_master': '合租·主卧', 'sub_second': '合租·次卧', 'sub_other': '合租·其他',
      'other': '其他',
    };
    return map[type] || '';
  },

  onPhoneInput(e) { this.setData({ phoneNumber: e.detail.value }); },
  onWechatInput(e) { this.setData({ wechatId: e.detail.value }); },

  onFloorInput(e) { this.setData({ floor: e.detail.value }); },
  onAreaInput(e) { this.setData({ area: e.detail.value }); },
  onNotesInput(e) {
    const value = e.detail.value;
    if (value.length > 200) {
      wx.showToast({ title: '补充说明最多200字', icon: 'none' });
      return;
    }
    this.setData({ notes: value });
  },

  // 阳台选择
  onBalconyTap(e) {
    const { value } = e.currentTarget.dataset;
    const newValue = this.data.balcony === value ? '' : value;
    this.setData({ balcony: newValue });
  },

  // 电梯选择
  onElevatorTap(e) {
    const { value } = e.currentTarget.dataset;
    const newValue = this.data.elevator === value ? '' : value;
    this.setData({ elevator: newValue });
  },

  // 宠物选择
  onPetTap(e) {
    const { value } = e.currentTarget.dataset;
    const newValue = this.data.pet === value ? '' : value;
    this.setData({ pet: newValue });
  },

  // 设施切换
  onToggleFacility(e) {
    const { value } = e.currentTarget.dataset;
    let { selectedFacilities, facilityGroups } = this.data;
    const idx = selectedFacilities.indexOf(value);
    if (idx >= 0) {
      selectedFacilities.splice(idx, 1);
    } else {
      selectedFacilities.push(value);
    }
    // 更新 facilityGroups 中的选中状态
    facilityGroups = facilityGroups.map(group => ({
      ...group,
      items: group.items.map(item => ({
        ...item,
        selected: selectedFacilities.includes(item.value)
      }))
    }));
    this.setData({ selectedFacilities: [...selectedFacilities], facilityGroups });
  },

  // ===== 校验 =====
  validate() {
    const { images, location, district, roomType, houseType, price, expiryDate, phoneNumber, wechatId, minImages, notes } = this.data;
    if (images.length < minImages) {
      wx.showToast({ title: `请至少上传${minImages}张图片`, icon: 'none' });
      return false;
    }
    if (!location) {
      wx.showToast({ title: '请选择房源位置', icon: 'none' });
      return false;
    }
    // 城市是必填的，识别不出时不猜测，请用户重新选点
    if (!district) {
      wx.showToast({ title: '未能识别所在城市，请重新选择位置', icon: 'none' });
      return false;
    }
    if (!roomType) {
      wx.showToast({ title: '请选择户型', icon: 'none' });
      return false;
    }
    if (!houseType) {
      wx.showToast({ title: '请选择房源类型', icon: 'none' });
      return false;
    }
    if (!price || isNaN(Number(price)) || Number(price) <= 0) {
      wx.showToast({ title: '请填写正确的价格', icon: 'none' });
      return false;
    }
    if (!expiryDate) {
      wx.showToast({ title: '请选择到期日期', icon: 'none' });
      return false;
    }
    // 房源描述至少10个字符（与服务端校验一致）
    if (!notes || notes.trim().length < 10) {
      wx.showToast({ title: `请填写至少10个字符的房源描述（当前${notes ? notes.trim().length : 0}字）`, icon: 'none' });
      return false;
    }
    // 检查联系方式：手机号或微信号至少填写一个
    if (!phoneNumber && !wechatId) {
      wx.showToast({ title: '请至少填写手机号或微信号', icon: 'none' });
      return false;
    }
    // 检查手机号格式
    if (phoneNumber && !/^1[3-9]\d{9}$/.test(phoneNumber)) {
      wx.showToast({ title: '请填写正确的手机号', icon: 'none' });
      return false;
    }
    // 检查微信号格式
    if (wechatId && !/^[a-zA-Z][a-zA-Z0-9_-]{5,19}$/.test(wechatId) && !/^1[3-9]\d{9}$/.test(wechatId) && !/^wx_[a-zA-Z0-9]+$/.test(wechatId)) {
      wx.showToast({ title: '请填写正确的微信号', icon: 'none' });
      return false;
    }
    // 验证码的具体校验在提交时由云函数 verify action 完成
    return true;
  },

  // ===== 提交发布 =====
  async onSubmit() {
    const app = getApp();
    
    // 先检查登录状态
    if (!checkLogin()) {
      // 未登录，弹窗提示并跳转登录页
      requireLogin(() => {
        // 已登录（同步回调），继续提交流程
        this.onSubmit();
      });
      return;
    }
    
    if (!this.validate()) return;
    if (this.data.submitting) return;

    this.setData({ submitting: true });

    try {
      // Step 1: 先做文字内容审核（快速，在上传图片之前）
      if (!this.data.isAdmin) {
        wx.showLoading({ title: '内容审核中...', mask: true });
        try {
          // 直接调用 wx.cloud.callFunction，绕过 callCloudFunction 的 reject 逻辑
          // 这样能拿到完整的 { code, message, data } 响应，包括 violatingFields
          const checkResult = await new Promise((resolve, reject) => {
            wx.cloud.callFunction({
              name: 'contentCheck',
              data: {
                action: 'checkAll',
                title: this.data.locationName || this.data.location,
                description: this.data.notes || '',
                features: this.data.selectedFacilities.join(',') || '',
                locationName: this.data.locationName || '',
                // 不传 images 和 video，先只检查文字
              },
              success: (res) => resolve(res.result),
              fail: (err) => reject(err),
            });
          });

          // code === 87014 表示确认有违规内容
          if (checkResult && checkResult.code === 87014) {
            wx.hideLoading();
            const violatingFields = (checkResult.data && checkResult.data.violatingFields) || [];
            const detailMsg = violatingFields.length > 0
              ? `以下内容包含违规信息，请修改后重试：\n\n${violatingFields.join('、')}`
              : checkResult.message || '发布内容包含违规信息，请修改后重试';
            wx.showModal({
              title: '审核未通过',
              content: detailMsg,
              showCancel: false,
              confirmText: '去修改',
              confirmColor: '#5B5BF8',
            });
            return;
          }

          // code === 0 表示审核通过（包括API异常时云函数自动放行的情况）
          // code === -1 等其他错误，视为服务异常，不阻止发布
          if (checkResult && checkResult.code !== 0) {
            console.warn('内容审核服务异常，不阻止发布:', checkResult.message);
          }
        } catch (checkErr) {
          // 云函数调用本身失败（网络错误等），不阻止发布
          console.warn('内容审核服务暂不可用，跳过审核直接提交:', checkErr);
        }
        wx.hideLoading();
      }

      // Step 2: 上传图片
      wx.showLoading({ title: '发布中...', mask: true });
      const uploadedUrls = [];
      console.log('开始上传图片，共', this.data.images.length, '张');
      
      for (let i = 0; i < this.data.images.length; i++) {
        const img = this.data.images[i];
        console.log(`处理第${i+1}张图片:`, img.url, 'uploaded:', img.uploaded);
        
        // 如果图片已经是云存储路径（修改模式加载的已有图片），直接使用
        if (img.url && img.url.startsWith('cloud://')) {
          uploadedUrls.push(img.url);
        } else {
          // 新图片，上传到云存储
          // loading:false 避免与外层 showLoading 冲突
          // 最多重试 2 次
          let fileID = null;
          for (let retry = 0; retry < 3; retry++) {
            const cloudPath = `houses/${Date.now()}_${Math.random().toString(36).slice(2)}_${i}.jpg`;
            try {
              fileID = await uploadFile(img.url, cloudPath, { loading: false, toast: false });
              break;
            } catch (err) {
              console.error(`第${i+1}张图片上传失败(第${retry+1}次):`, err);
              if (retry < 2) {
                await new Promise(r => setTimeout(r, 1000 * (retry + 1)));
              }
            }
          }
          if (!fileID) {
            throw new Error(`第${i + 1}张图片上传失败，请检查网络后重试`);
          }
          uploadedUrls.push(fileID);
          this.data.images[i].uploaded = true;
          this.data.images[i].url = fileID;
        }
      }

      // Step 3: 上传视频（如果有）
      let uploadedVideoUrl = '';
      if (this.data.video) {
        const v = this.data.video;
        if (v.url && v.url.startsWith('cloud://')) {
          uploadedVideoUrl = v.url;
        } else {
          const videoCloudPath = `houses/${Date.now()}_${Math.random().toString(36).slice(2)}_video.mp4`;
          try {
            uploadedVideoUrl = await uploadFile(v.url, videoCloudPath, { loading: false, toast: false });
          } catch (err) {
            // 视频上传失败不中断发布流程
            wx.showToast({ title: '视频上传失败，已跳过', icon: 'none' });
          }
        }
      }

      // Step 4: 上传房源验真图片和视频（如果有）
      let uploadedContractImages = [];
      let uploadedVerifyVideo = '';
      
      if (this.data.contractImages && this.data.contractImages.length > 0) {
        for (const img of this.data.contractImages) {
          if (img && !img.startsWith('cloud://')) {
            const contractCloudPath = `verification/${Date.now()}_${Math.random().toString(36).slice(2)}_contract.jpg`;
            try {
              const uploaded = await uploadFile(img, contractCloudPath, { loading: false, toast: false });
              uploadedContractImages.push(uploaded);
            } catch (err) {
              console.error('合同图片上传失败:', err);
            }
          } else if (img) {
            uploadedContractImages.push(img);
          }
        }
      }
      
      if (this.data.verifyVideo && !this.data.verifyVideo.startsWith('cloud://')) {
        const verifyCloudPath = `verification/${Date.now()}_${Math.random().toString(36).slice(2)}_verify.mp4`;
        try {
          uploadedVerifyVideo = await uploadFile(this.data.verifyVideo, verifyCloudPath, { loading: false, toast: false });
        } catch (err) {
          console.error('验证视频上传失败:', err);
        }
      } else {
        uploadedVerifyVideo = this.data.verifyVideo;
      }

      // Step 5: 提交房源信息
      const {
        location, locationName, latitude, longitude, district,
        roomType, houseType, price, expiryDate, phoneNumber, wechatId,
        orientation, floor, area, notes, selectedFacilities,
        balcony, elevator, pet,
        isAdmin, adminTags, isModifyMode, modifyHouseId,
      } = this.data;

      // 计算剩余天数
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const expiry = new Date(expiryDate);
      const remainingDays = Math.max(0, Math.ceil((expiry - today) / (1000 * 60 * 60 * 24)));

      // 调试日志：检查补充信息字段是否被正确收集
      console.log('[publish] 提交前的补充信息:', {
        floor: this.data.floor,
        area: this.data.area,
        balcony: this.data.balcony,
        elevator: this.data.elevator,
        pet: this.data.pet,
        notes: this.data.notes,
        isModifyMode: this.data.isModifyMode,
        modifyHouseId: this.data.modifyHouseId,
      });

      // district 格式为 "城市-行政区" 或 "城市"
      const [cityName = '', districtName = ''] = (district || '').split('-');

      const houseData = {
        title: locationName || '房源发布',
        city: cityName,
        district: districtName,
        address: location,
        latitude: latitude || 0,
        longitude: longitude || 0,
        roomType: roomType,
        houseType: houseType,
        area: area ? Number(area) : 0,
        monthlyRent: Number(price),
        remainingDays: remainingDays,
        expiryDate: expiryDate,
        houseImages: uploadedUrls,
        houseVideo: uploadedVideoUrl || '',
        contactPhone: phoneNumber || '',
        contactWechat: wechatId || '',
        contactName: '',
        description: notes || '',
        facilities: selectedFacilities,
        orientation: orientation || '',
        floor: floor || '',
        balcony: balcony || '',
        elevator: elevator || '',
        pet: pet || '',
        contractImages: uploadedContractImages,
        gestureVideo: uploadedVerifyVideo, // 保留字段名兼容旧数据
        verifyCode: this.data.verifyCode || '',
        rentType: roomType.includes('whole') ? 'whole' : 'sub',
        tags: [],
      };

      // 管理员特殊处理（发布状态由服务端决定，客户端不再传 status）
      if (isAdmin) {
        houseData.tags = adminTags;
        houseData.isOfficial = true;
      }

      // 发布或修改房源
      let saveResult;
      if (isModifyMode && modifyHouseId) {
        houseData.houseId = modifyHouseId;
        saveResult = await callCloudFunction('user', {
          action: 'updateHouse',
          houseData,
        });
      } else {
        saveResult = await publishHouse(houseData);
      }
      if (saveResult.code !== 0) {
        throw new Error(saveResult.message || '发布失败，请重试');
      }

      // Step 6: 异步提交图片/视频内容安全检测（不阻塞跳转）
      if (!isAdmin && uploadedUrls.length > 0) {
        callCloudFunction('contentCheck', {
          action: 'checkImages',
          images: uploadedUrls,
        }, { toast: false }).catch(() => {});
      }

      // 设置首页刷新标记
      const app2 = getApp();
      app2.globalData.needRefreshHomePage = true;

      // 清除修改模式
      this.setData({
        isModifyMode: false,
        modifyHouseId: null,
        video: null,
      });

      wx.hideLoading();

      if (this._draftId) callCloudFunction('agent', { action: 'closeDraft', draftId: this._draftId, houseId: saveResult.data && saveResult.data.houseId }, { toast: false }).catch(() => {});

      // 直接跳转到发布成功页
      wx.redirectTo({ url: '/pages/publish-success/publish-success' });
    } catch (err) {
      console.error('发布失败:', err);
      const errMsg = (err && err.errMsg) || (err && err.message) || '发布失败，请重试';
      wx.showModal({
        title: '发布失败',
        content: errMsg.length > 30 ? '发布失败，请检查网络后重试' : errMsg,
        showCancel: false,
        confirmText: '我知道了',
        confirmColor: '#5B5BF8',
      });
    } finally {
      wx.hideLoading();
      this.setData({ submitting: false });
    }
  },
});
