// pages/index/index.js - 主页（找房源列表）- 云开发版本
const { getHouseList, checkLogin, requireLogin, resolveCloudImages } = require('../../utils/request-cloud');
const { withInviter, timelineQuery } = require('../../utils/share');
const { formatPrice, formatRemainingLease, formatRemainingDays, formatExpiryDate, formatPublishDate, formatRoomType, formatHouseType, getRoomTypeTag } = require('../../utils/format');
const app = getApp();

Page({
  data: {
    // 自定义导航栏
    statusBarHeight: 0,
    // 广告轮播（图片 banner，未配置时不显示）
    adList: [],
    // 搜索
    keyword: '',
    // 搜索防抖计时器
    searchTimer: null,
    // 排序
    sortOptions: [
      { label: '最新发布', value: 'createdAt_desc' },
      { label: '剩余租期长', value: 'remainingDays_desc' },
      { label: '价格从低到高', value: 'monthlyRent_asc' },
      { label: '价格从高到低', value: 'monthlyRent_desc' },
    ],
    currentSort: 'createdAt_desc',
    // 筛选条件
    filters: {
      location: '',
      roomType: '',
      priceMin: '',
      priceMax: '',
      leaseMonths: '',
      houseType: '',
    },
    // 筛选面板
    activeFilter: '',      // 当前展开的筛选面板: location/roomType/price/lease
    // 热门城市（10大）
    hotCities: ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '重庆', '西安'],
    // 城市区域映射
    cityDistricts: {
      '北京': ['朝阳区', '海淀区', '东城区', '西城区', '丰台区', '通州区', '大兴区', '昌平区', '顺义区'],
      '上海': ['浦东新区', '闵行区', '徐汇区', '杨浦区', '长宁区', '静安区', '虹口区', '黄浦区', '松江区', '嘉定区'],
      '广州': ['天河区', '越秀区', '海珠区', '白云区', '荔湾区', '黄埔区', '番禺区', '花都区'],
      '深圳': ['南山区', '福田区', '罗湖区', '宝安区', '龙岗区', '龙华区', '坪山区'],
      '杭州': ['上城区', '拱墅区', '西湖区', '滨江区', '萧山区', '余杭区'],
      '成都': ['锦江区', '青羊区', '金牛区', '武侯区', '成华区', '高新区'],
      '南京': ['玄武区', '秦淮区', '建邺区', '鼓楼区', '浦口区', '栖霞区'],
      '武汉': ['江岸区', '江汉区', '硚口区', '汉阳区', '武昌区', '洪山区', '青山区'],
      '西安': ['新城区', '碑林区', '莲湖区', '雁塔区', '未央区', '灞桥区']
    },
    // 当前选择的城市和区域
    selectedCity: '',
    selectedDistrict: '',
    // 是否显示区域选择
    showDistrictPanel: false,
    // 是否显示更多城市
    showAllCities: false,
    pendingLocation: '',
    selectedCityHighlight: '',
    // 整租滚动选择器（和发布页一致）
    roomOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    hallOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    bathOptions:   [0,1,2,3,4,5,6,7,8,9,10,'10+'],
    roomPickerValue: [0, 0, 0],         // picker-view 当前索引 [室, 厅, 卫]
    roomSelectMode: 'none',             // 'none' | 'whole' | 'sub'
    // 合租选项
    roomTypeGroups: [
      { title: '合租', group: 'sub', items: ['主卧', '次卧', '其他'], values: ['sub_master', 'sub_second', 'sub_other'] },
    ],
    priceOptions: [
      { label: '不限', min: '', max: '' },
      { label: '1500以下', min: '', max: '1500' },
      { label: '1500-3000', min: '1500', max: '3000' },
      { label: '3000-5000', min: '3000', max: '5000' },
      { label: '5000-8000', min: '5000', max: '8000' },
      { label: '8000及以上', min: '8000', max: '' },
    ],
    leaseOptions: [
      { label: '不限', value: '' },
      { label: '1个月以下', value: '0' },
      { label: '1-3个月', value: '1' },
      { label: '3-6个月', value: '3' },
      { label: '6-12个月', value: '6' },
      { label: '12个月以上', value: '12' },
    ],
    // 全国主要城市（按省份分组）
    allCityGroups: [
      { province: '直辖市', cities: ['北京', '上海', '天津', '重庆'] },
      { province: '广东省', cities: ['广州', '深圳', '东莞', '佛山', '珠海', '惠州', '中山', '汕头', '江门', '湛江', '肇庆', '茂名', '揭阳', '清远'] },
      { province: '浙江省', cities: ['杭州', '宁波', '温州', '绍兴', '嘉兴', '金华', '台州', '湖州', '衢州', '丽水', '舟山'] },
      { province: '江苏省', cities: ['南京', '苏州', '无锡', '常州', '南通', '扬州', '徐州', '盐城', '镇江', '泰州', '淮安', '连云港'] },
      { province: '四川省', cities: ['成都', '绵阳', '德阳', '宜宾', '南充', '泸州', '达州', '乐山', '眉山', '自贡'] },
      { province: '湖北省', cities: ['武汉', '宜昌', '襄阳', '荆州', '黄冈', '十堰', '孝感', '荆门', '咸宁'] },
      { province: '湖南省', cities: ['长沙', '株洲', '湘潭', '衡阳', '岳阳', '常德', '郴州', '益阳', '邵阳'] },
      { province: '福建省', cities: ['福州', '厦门', '泉州', '漳州', '莆田', '龙岩', '三明', '宁德'] },
      { province: '山东省', cities: ['济南', '青岛', '烟台', '潍坊', '临沂', '济宁', '淄博', '威海', '德州', '泰安'] },
      { province: '河南省', cities: ['郑州', '洛阳', '开封', '新乡', '安阳', '许昌', '南阳', '信阳', '焦作'] },
      { province: '河北省', cities: ['石家庄', '保定', '唐山', '廊坊', '邯郸', '秦皇岛', '沧州', '张家口', '承德'] },
      { province: '陕西省', cities: ['西安', '咸阳', '宝鸡', '渭南', '汉中', '榆林', '延安', '安康'] },
      { province: '安徽省', cities: ['合肥', '芜湖', '蚌埠', '阜阳', '淮南', '安庆', '马鞍山', '滁州'] },
      { province: '辽宁省', cities: ['沈阳', '大连', '鞍山', '抚顺', '锦州', '营口', '丹东', '葫芦岛'] },
      { province: '吉林省', cities: ['长春', '吉林', '四平', '延边', '通化', '松原', '白城'] },
      { province: '黑龙江省', cities: ['哈尔滨', '大庆', '齐齐哈尔', '牡丹江', '佳木斯', '绥化'] },
      { province: '江西省', cities: ['南昌', '赣州', '九江', '上饶', '景德镇', '宜春', '萍乡', '吉安'] },
      { province: '山西省', cities: ['太原', '大同', '临汾', '运城', '晋中', '长治', '晋城'] },
      { province: '云南省', cities: ['昆明', '大理', '丽江', '曲靖', '玉溪', '红河', '楚雄'] },
      { province: '贵州省', cities: ['贵阳', '遵义', '六盘水', '毕节', '铜仁', '黔东南'] },
      { province: '广西壮族自治区', cities: ['南宁', '柳州', '桂林', '北海', '玉林', '钦州', '百色'] },
      { province: '海南省', cities: ['海口', '三亚', '儋州', '琼海', '文昌'] },
      { province: '甘肃省', cities: ['兰州', '天水', '酒泉', '庆阳', '平凉', '白银'] },
      { province: '内蒙古自治区', cities: ['呼和浩特', '包头', '鄂尔多斯', '赤峰', '通辽', '呼伦贝尔'] },
      { province: '新疆维吾尔自治区', cities: ['乌鲁木齐', '昌吉', '伊犁', '喀什', '阿克苏'] },
      { province: '宁夏回族自治区', cities: ['银川', '吴忠', '固原', '石嘴山'] },
      { province: '青海省', cities: ['西宁', '海东', '海西', '海南'] },
      { province: '西藏自治区', cities: ['拉萨', '日喀则', '林芝'] },
      { province: '香港特别行政区', cities: ['香港'] },
      { province: '澳门特别行政区', cities: ['澳门'] },
      { province: '台湾省', cities: ['台北', '高雄', '台中'] },
    ],
    houseTypeOptions: [
      { label: '不限', value: '' },
      { label: '小区房', value: 'community' },
      { label: '城中村', value: 'village' },
      { label: '独栋公寓', value: 'apartment' },
      { label: '豪宅别墅', value: 'villa' },
      { label: '其他', value: 'other' },
    ],
    houseTypeMiddleOptions: [
      { label: '小区房', value: 'community' },
      { label: '城中村', value: 'village' },
      { label: '独栋公寓', value: 'apartment' },
      { label: '豪宅别墅', value: 'villa' },
    ],
    // 房源列表
    houseList: [],
    page: 1,
    hasMore: true,
    loading: false,
    refreshing: false,
    // 筛选标签显示
    filterLabels: {
      location: '位置',
      roomType: '户型',
      price: '价格',
      lease: '剩余租期',
      houseType: '类型',
      sort: '排序',
    },
    // 当前登录用户信息（用于卡片头像显示）
    userAvatarUrl: '',
    userName: '',
    // 地图模式
    viewMode: 'list',         // 'list' | 'map'
    mapMarkers: [],
    mapLatitude: 31.2304,     // 默认上海
    mapLongitude: 121.4737,
    mapScale: 12,
    mapHeight: 0,             // 地图可用高度（px）
    markerIdMap: {},          // marker 数字 id 与房源 id 映射（真机兼容）
  },

  onLoad() {
    // 初始化定时器追踪数组
    this._timers = [];

    // 获取状态栏高度（用于自定义导航栏）
    try {
      const sysInfo = wx.getSystemInfoSync();
      this.setData({ statusBarHeight: sysInfo.statusBarHeight || 20 });
      this.computeMapHeight(sysInfo);
    } catch (e) {
      this.setData({ statusBarHeight: 20 });
      this.computeMapHeight();
    }

    // 加载艺术字体
    wx.loadFontFace({
      global: true,
      family: 'ArtTitle',
      source: 'url("https://cdn.jsdelivr.net/npm/@fontsource/noto-sans-sc@5.0.8/files/noto-sans-sc-chinese-simplified-700-normal.woff2")',
      desc: {
        style: 'normal',
        weight: 'normal',
      },
      success: () => {
        this.setData({ titleFontLoaded: true });
      },
      fail: (err) => {
        console.warn('⚠️ 艺术字体加载失败，使用默认字体', err);
      }
    });

    // 加载当前用户头像
    this.updateUserInfo();
    // 加载广告轮播
    this.loadAdBanners();
    
    // 使用setTimeout确保页面渲染完成后再加载数据，并追踪定时器ID
    const initTimer = setTimeout(() => {
      this.loadHouseList(true);
    }, 100);
    this._timers.push(initTimer);
  },

  onShow() {
    const app = getApp();

    // 更新自定义 tabBar 选中状态
    if (this.getTabBar()) {
      this.getTabBar().setData({ active: 0 });
    }

    // 每次显示时更新用户信息（登录后可能变化）
    this.updateUserInfo();
    // 延迟再读一次，确保登录回调写入缓存后能拿到最新头像
    const userInfoTimer = setTimeout(() => this.updateUserInfo(), 500);
    this._timers.push(userInfoTimer);

    // 检查并清理可能残留的超时错误状态
    if (this.data.loading) {
      const loadingTimer = setTimeout(() => {
        if (this.data.loading) {
          this.setData({ loading: false });
        }
      }, 1000);
      this._timers.push(loadingTimer);
    }

    // 检查全局刷新标记
    if (app.globalData.needRefreshHomePage) {
      app.globalData.needRefreshHomePage = false;
      const refreshTimer = setTimeout(() => {
        this.loadHouseList(true);
      }, 500);
      this._timers.push(refreshTimer);
      return;
    }

    // 检查是否从发布页返回，如果是则刷新数据
    const pages = getCurrentPages();
    if (pages.length > 1) {
      const prevPage = pages[pages.length - 2];
      if (prevPage && prevPage.route === 'pages/publish/publish') {
        const publishRefreshTimer = setTimeout(() => {
          this.loadHouseList(true);
        }, 500);
        this._timers.push(publishRefreshTimer);
      }
    }
  },

  onUnload() {
    // 清理所有未触发的定时器，防止内存泄漏和 setData 警告
    if (this._timers && this._timers.length > 0) {
      this._timers.forEach(timerId => clearTimeout(timerId));
      this._timers = [];
    }
    // 清理搜索防抖定时器
    if (this.data.searchTimer) {
      clearTimeout(this.data.searchTimer);
      this.setData({ searchTimer: null });
    }
  },

  onPullDownRefresh() {
    this.setData({ refreshing: true });
    this.loadHouseList(true, () => {
      wx.stopPullDownRefresh();
      this.setData({ refreshing: false });
    });
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) {
      this.loadHouseList(false);
    }
  },

  // 加载房源列表（终极版 - 完全自主控制超时）
  async loadHouseList(reset = false, cb) {
    if (this.data.loading) return;
    const page = reset ? 1 : this.data.page;
    this.setData({ loading: true });

    console.log('🚀 终极版：加载房源列表，page:', page);

    try {
      // ===== 云函数调用（含超时降级） =====
      let callRes = null;
      let timedOut = false;

      const cloudCallPromise = new Promise((resolve, reject) => {
        wx.cloud.callFunction({
          name: 'house',
          data: {
            action: 'list',
            page: page,
            limit: 5,
            optimized: true,
            keyword: this.data.keyword || undefined,
            // 排序参数
            sortBy: this.data.currentSort.split('_')[0],
            sortOrder: this.data.currentSort.split('_')[1] || 'desc',
            // filters.location 格式为 "深圳-南山区"，需拆分成 city + district
            ...(() => {
              const loc = this.data.filters.location;
              if (!loc) return {};
              if (loc.includes('-')) {
                const [cityPart, districtPart] = loc.split('-');
                return { city: cityPart, district: districtPart };
              }
              // 只有城市没有区
              return { city: loc };
            })(),
            roomType: this.data.filters.roomType || undefined,
            minPrice: this.data.filters.priceMin || undefined,
            maxPrice: this.data.filters.priceMax || undefined,
            remainingDays: this.data.filters.leaseMonths ? Number(this.data.filters.leaseMonths) * 30 : undefined,
            houseType: this.data.filters.houseType || undefined,
          },
          config: { timeout: 30000 }, // 对齐云函数 60s 超时，容忍冷启动
          success: (res) => {
            if (!timedOut) {
              console.log('✅ 云函数调用成功');
              resolve(res);
            } else {
              console.log('✅ 云函数调用成功（超时后返回）');
              resolve(res);
            }
          },
          fail: (err) => {
            console.error('❌ 云函数调用失败:', err);
            reject(err);
          }
        });
      });

      // 8秒超时：先给用户反馈，但继续等待云函数
      const timeoutPromise = new Promise((resolve) => {
        setTimeout(() => {
          timedOut = true;
          resolve(null); // 超时信号，仅用于提前给用户反馈
        }, 8000);
      });

      // Race：如果8秒内云函数返回则直接用，否则标记超时但继续等
      const raceResult = await Promise.race([cloudCallPromise, timeoutPromise]);
      
      if (raceResult === null) {
        console.log('⏱️ 8秒超时，继续等待云函数响应...');
        callRes = await cloudCallPromise;
      } else {
        callRes = raceResult;
      }
      
      const result = callRes.result;
      console.log('✅ 云函数返回:', result);
      
      if (result && result.code === 0) {
        // 直接处理数据
        const rawList = result.data.list || [];
        const newList = rawList.map(this.formatHouseItem);
        
        this.setData({
          houseList: reset ? newList : [...this.data.houseList, ...newList],
          page: page + 1,
          hasMore: result.data.hasMore || false,
          loading: false,
        });
        
        // 同步构建地图 markers
        this.buildMapMarkers(reset);
        
        console.log('✅ 首页加载成功，显示', newList.length, '条数据');

        // 异步将 cloud:// fileID 转为临时 http URL（不阻塞列表渲染）
        this.resolveListImages(newList, reset);

        // 空结果友好提示（只在首次加载且列表为空时提示）
        if (reset && newList.length === 0) {
          wx.showToast({ title: '暂无符合条件的房源', icon: 'none', duration: 1500 });
        }

        cb && cb();
        return;
      } else {
        throw new Error(result?.message || '云函数返回错误');
      }
    } catch (err) {
      // 特殊处理：忽略所有超时错误
      const errMsg = err?.message || err?.errMsg || '';
      if (errMsg.includes('timeout') || errMsg.includes('超时')) {
        console.log('⚠️ 检测到超时错误，但数据可能已加载，忽略此错误');
        // 检查是否已经有数据
        if (this.data.houseList.length > 0) {
          console.log('✅ 已有数据，直接继续');
          this.setData({ loading: false });
          cb && cb();
          return;
        }
      }
      
      console.error('❌ 加载失败:', err);
      
      // 加载失败显示空状态，不使用模拟数据
      this.setData({
        houseList: reset ? [] : this.data.houseList,
        loading: false,
      });
      
      // 不弹toast，空状态由WXML页面展示（避免跟"暂无相关房源"混淆）
      
      cb && cb();
    }
  },
  
  // 更新当前登录用户信息（头像+名字）
  // 直接从本地缓存读取，不依赖globalData（避免异步时序问题）
  updateUserInfo() {
    try {
      const auth = wx.getStorageSync('wx_auth');
      if (auth && auth.userInfo && auth.userInfo.avatarUrl) {
        this.setData({
          userAvatarUrl: auth.userInfo.avatarUrl,
          userName: auth.userInfo.nickName || '',
        });
      }
    } catch (e) {
      // 读取缓存失败，忽略
    }
  },

  // 格式化单个房源数据
  // 兼容云数据库驼峰字段（monthlyRent, roomType, createdAt...）和旧下划线字段
  formatHouseItem(item) {
    // 价格：优先 monthlyRent（云DB字段），fallback price
    const price = item.monthlyRent || item.price || 0;
    // 剩余租期：优先用 remainingDays（天数），fallback remaining_months（月数）
    const remainText = item.expiryDate
      ? formatExpiryDate(item.expiryDate)
      : item.remainingDays != null
        ? formatRemainingDays(item.remainingDays)
        : formatRemainingLease(item.remaining_months);
    // 发布时间
    const createdAt = item.createdAt || item.created_at || null;
    // 户型
    const roomType = item.roomType || item.room_type || '';
    // 图片：houseImages（云DB）或 images
    const images = item.houseImages || item.images || [];
    // 地区/小区显示
    const city = item.city || '';
    const district = item.district || item.area || '';
    // community优先；如果为空则从address中提取，截断具体门牌号（去掉数字开头的门牌部分）
    let community = item.community || '';
    if (!community && item.address) {
      // 去掉常见的门牌号格式：如"xx栋xx号"、"xx楼xx室"、"xx号"、"xx室"
      community = item.address.replace(/\s*(\d+[栋号楼层座单元室户号]|栋|楼|层|座|单元|室|户|号).*$/g, '').trim();
      if (!community) community = item.address; // fallback
    }

    // 处理图片URL，确保安全
    let safeImages = images.map(img => {
      if (!img || typeof img !== 'string') return '';
      // cloud:// fileID 保持原样，让 resolveCloudImages 处理
      if (img.startsWith('cloud://')) return img;
      // 如果是相对路径，确保以/开头
      if (img.startsWith('/')) return img;
      // 如果是http/https，直接使用
      if (img.startsWith('http://') || img.startsWith('https://')) return img;
      // 其他情况，视为相对路径
      return img.startsWith('/') ? img : '/' + img;
    }).filter(img => img !== '');
    
    // 如果没有图片，使用默认占位图
    if (safeImages.length === 0) {
      safeImages = [
        '/assets/icons/empty-house.png',
        '/assets/icons/empty-house.png',
        '/assets/icons/empty-house.png'
      ];
    }

    const result = {
      ...item,
      // 统一赋值，方便 WXML 直接用
      id: item._id || item.id || '',
      price,
      city,
      district,
      community,
      priceText: formatPrice(price),
      remainText,
      publishDateText: formatPublishDate(createdAt),
      roomTypeText: formatRoomType(roomType),
      houseTypeText: formatHouseType(item.houseType || ''),
      roomTypeTagClass: getRoomTypeTag(roomType),
      displayImages: safeImages.slice(0, 3),
      // 显示地址：和详情页保持一致，优先title > locationName > community > address
      displayAddress: item.locationName || item.title || community || (item.address || '').replace(/^(上海市?|北京市?|广州市?|深圳市?)[^区]*[区县]\s*/, ''),
      // 标签计算
      is_official: !!item.isOfficial,
      hasContractVerified: item.status === 'approved' && !!item.contractVerified,
      hasVideoVerified: item.status === 'approved' && !!item.videoVerified,
    };

    // 调试：记录图片处理结果 - 总是打印，即使是空数组
    console.log('📸 formatHouseItem: 处理房源', item.title || '未命名房源');
    console.log('📸 原始图片字段 houseImages:', item.houseImages);
    console.log('📸 备选图片字段 images:', item.images);
    console.log('📸 处理后 safeImages:', safeImages);
    console.log('📸 safeImages 长度:', safeImages.length);
    if (safeImages.length > 0) {
      safeImages.forEach((img, idx) => {
        console.log(`  [${idx}] ${img}`);
        console.log(`    类型: ${typeof img}`);
        console.log(`    cloud://: ${img ? img.startsWith('cloud://') : false}`);
        console.log(`    http://: ${img ? img.startsWith('http://') : false}`);
        console.log(`    https://: ${img ? img.startsWith('https://') : false}`);
      });
    }

    return result;
  },

  // 异步解析列表中所有 cloud:// 图片 URL，解析完后更新对应条目
  async resolveListImages(newItems, reset) {
    try {
      // 收集所有需要转换的 fileID（去重）
      const allFileIDs = [];
      newItems.forEach(item => {
        (item.displayImages || []).forEach(img => {
          if (img && img.startsWith('cloud://') && !allFileIDs.includes(img)) {
            allFileIDs.push(img);
          }
        });
      });

      console.log('📸 resolveListImages: 发现', allFileIDs.length, '个 cloud:// 图片需要转换');
      console.log('📸 示例图片 fileID:', allFileIDs[0]);

      if (allFileIDs.length === 0) return; // 没有需要转换的图片

      const resolvedURLs = await resolveCloudImages(allFileIDs);
      const urlMap = {};
      allFileIDs.forEach((id, i) => { urlMap[id] = resolvedURLs[i] || id; });

      console.log('📸 转换结果:', urlMap[allFileIDs[0]]);

      // 用转换后的 URL 更新列表
      const currentList = this.data.houseList;
      const startIdx = reset ? 0 : currentList.length - newItems.length;
      const updates = {};
      newItems.forEach((item, i) => {
        const newImages = (item.displayImages || []).map(img =>
          (img && img.startsWith('cloud://')) ? (urlMap[img] || img) : img
        );
        updates[`houseList[${startIdx + i}].displayImages`] = newImages;
      });

      this.setData(updates);
      console.log('✅ 图片 URL 更新完成');
    } catch (e) {
      console.warn('图片 URL 解析失败:', e);
    }
  },

  // ===== 广告轮播 =====
  onAdTap(e) {
    const index = e.currentTarget.dataset.index;
    const ad = this.data.adList[index];
    if (ad && ad.link) {
      // 小程序页面直接跳转；外部链接复制到剪贴板
      if (ad.link.startsWith('/pages/')) {
        wx.navigateTo({ url: ad.link });
      } else if (ad.link.startsWith('http')) {
        wx.setClipboardData({
          data: ad.link,
          success: () => wx.showToast({ title: '链接已复制', icon: 'none' }),
        });
      }
    }
  },

  onOpenAgent() {
    wx.navigateTo({ url: '/pages/agent/agent?surface=seeker' });
  },

  // 加载广告轮播数据（从云数据库）
  loadAdBanners() {
    const db = wx.cloud.database();
    db.collection('banners')
      .where({ status: 'active', position: 'home_top' })
      .orderBy('sortOrder', 'asc')
      .limit(4)
      .get()
      .then(res => {
        if (res.data && res.data.length > 0) {
          const adList = res.data.map(item => ({
            image: item.image || item.imageUrl,
            link: item.link || item.url || '',
            title: item.title || '',
          }));
          this.setData({ adList });
        }
        // 如果云数据库没有数据，adList 保持为空，不显示轮播
      })
      .catch(err => {
        console.log('加载广告失败，不显示轮播', err);
      });
  },

  // ===== 搜索 =====
  onSearchInput(e) {
    this.setData({ keyword: e.detail.value });
    // 防抖：500ms后触发搜索，避免频繁调用云函数
    if (this.data.searchTimer) {
      clearTimeout(this.data.searchTimer);
    }
    const timer = setTimeout(() => {
      this.loadHouseList(true);
      this.setData({ searchTimer: null });
    }, 500);
    this.setData({ searchTimer: timer });
  },

  onSearchConfirm() {
    this.closeFilter();
    this.loadHouseList(true);
  },

  onSearchClear() {
    this.setData({ keyword: '' });
    this.loadHouseList(true);
  },

  // ===== 筛选面板 =====
  toggleFilter(e) {
    const { type } = e.currentTarget.dataset;
    const current = this.data.activeFilter;
    if (current === type) {
      this.setData({ activeFilter: '' });
    } else {
      // 打开户型面板时恢复 picker 状态
      if (type === 'roomType') {
        this._restoreRoomPickerState();
      }
      this.setData({ activeFilter: type });
    }
  },

  // 从 filters.roomType 恢复 picker-view 选中索引和模式
  _restoreRoomPickerState() {
    const { filters, roomOptions, hallOptions, bathOptions } = this.data;
    const roomType = filters.roomType;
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
      'filters.roomType': '',
    });
  },

  // 选择合租户型（标记选中，切换模式）
  onSelectRoomType(e) {
    const { value } = e.currentTarget.dataset;
    const filters = { ...this.data.filters };
    // 再次点击取消选中
    if (filters.roomType === value && this.data.roomSelectMode === 'sub') {
      filters.roomType = '';
      this.setData({
        filters,
        roomSelectMode: 'none',
      });
      return;
    }
    filters.roomType = value;
    this.setData({
      filters,
      roomSelectMode: 'sub',
    });
  },

  closeFilter() {
    this.setData({ activeFilter: '', showAllCities: false });
  },

  // 选择位置（城市）
  selectLocation(e) {
    const { value } = e.currentTarget.dataset;

    // 如果是城市选择，展开区域选择面板
    if (value && this.data.cityDistricts[value]) {
      this.setData({
        selectedCity: value,
        showDistrictPanel: true
      });
      return;
    }
    
    // 直接选择（非城市选项）
    const filters = { ...this.data.filters };
    filters.location = filters.location === value ? '' : value;
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.location = filters.location || '位置';
    this.setData({ filters, filterLabels });
  },
  
  // 选择区域
  selectDistrict(e) {
    const { value } = e.currentTarget.dataset;
    const { selectedCity } = this.data;
    
    if (!selectedCity || !value) return;
    
    // 完整的地址格式：北京-大兴区
    const fullLocation = `${selectedCity}-${value}`;
    
    const filters = { ...this.data.filters };
    filters.location = filters.location === fullLocation ? '' : fullLocation;
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.location = filters.location || '位置';
    
    this.setData({ 
      filters, 
      filterLabels,
      showDistrictPanel: false,
      selectedCity: '',
      selectedDistrict: value,
      selectedCityHighlight: selectedCity,
    });
  },
  
  // 选择整个城市（区域面板的"不限"）
  selectWholeCity() {
    const { selectedCity } = this.data;
    if (!selectedCity) return;

    const filters = { ...this.data.filters, location: selectedCity };
    const filterLabels = { ...this.data.filterLabels, location: selectedCity };

    this.setData({
      filters,
      filterLabels,
      showDistrictPanel: false,
      selectedCity: '',
      selectedDistrict: '',
      selectedCityHighlight: selectedCity,
    });
  },

  // 关闭区域选择面板
  closeDistrictPanel() {
    this.setData({
      showDistrictPanel: false,
      selectedCity: ''
    });
  },

  // 打开更多城市（保存当前选择作为备份）
  openAllCities() {
    this.setData({ showAllCities: true, pendingLocation: this.data.filters.location });
  },

  // 关闭更多城市（返回，恢复之前的选择）
  closeAllCities() {
    const filters = { ...this.data.filters };
    filters.location = this.data.pendingLocation;
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.location = filters.location || '位置';
    this.setData({ showAllCities: false, pendingLocation: '', selectedCityHighlight: '', filters, filterLabels });
  },

  // 更多城市中选择城市（不直接关闭，等点确定）
  selectLocationFromAll(e) {
    const { value } = e.currentTarget.dataset;
    const filters = { ...this.data.filters };
    filters.location = filters.location === value ? '' : value;
    this.setData({ filters, pendingLocation: filters.location, selectedCityHighlight: '' });
  },

  // 更多城市中点击确定
  confirmFilterFromAll() {
    this.setData({ showAllCities: false });
    // 同步 filterLabels
    const { filters, filterLabels } = this.data;
    filterLabels.location = filters.location || '位置';
    this.setData({ filterLabels });
    this.loadHouseList(true);
  },
  
  // 选择价格区间
  selectPrice(e) {
    const { min, max, label } = e.currentTarget.dataset;
    const filters = { ...this.data.filters, priceMin: min, priceMax: max };
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.price = (min || max) ? label : '价格';
    this.setData({ filters, filterLabels });
  },

  // 选择剩余租期
  selectLease(e) {
    const { value, label } = e.currentTarget.dataset;
    const filters = { ...this.data.filters, leaseMonths: value };
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.lease = value ? label : '剩余租期';
    this.setData({ filters, filterLabels });
  },

  // 选择房源类型
  selectHouseType(e) {
    const { value, label } = e.currentTarget.dataset;
    const filters = { ...this.data.filters };
    filters.houseType = filters.houseType === value ? '' : value;
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.houseType = filters.houseType
      ? this.data.houseTypeOptions.find((o) => o.value === value)?.label || '类型'
      : '类型';
    this.setData({ filters, filterLabels });
  },

  // 确认筛选
  confirmFilter() {
    // 户型面板：整租模式需从 picker 生成 roomType 值
    if (this.data.activeFilter === 'roomType') {
      const { roomSelectMode, roomPickerValue, roomOptions, hallOptions, bathOptions, filters, filterLabels } = this.data;
      if (roomSelectMode === 'whole') {
        const room = roomOptions[roomPickerValue[0]];
        const hall = hallOptions[roomPickerValue[1]];
        const bath = bathOptions[roomPickerValue[2]];
        filters.roomType = `whole_${room}r${hall}l${bath}b`;
        filterLabels.roomType = `${room}室${hall}厅${bath}卫`;
      } else if (roomSelectMode === 'sub' && filters.roomType) {
        // 合租：从选项中查找显示名称
        let label = '户型';
        for (const group of this.data.roomTypeGroups) {
          const idx = group.values.indexOf(filters.roomType);
          if (idx >= 0) {
            label = group.items[idx];
            break;
          }
        }
        filterLabels.roomType = label;
      } else {
        // 未选择任何户型
        filters.roomType = '';
        filterLabels.roomType = '户型';
      }
      this.setData({ filters, filterLabels });
    }
    this.closeFilter();
    this.loadHouseList(true);
  },

  // 选择排序方式
  selectSort(e) {
    const { value } = e.currentTarget.dataset;
    const sortOption = this.data.sortOptions.find((o) => o.value === value);
    const filterLabels = { ...this.data.filterLabels };
    filterLabels.sort = sortOption ? sortOption.label : '排序';
    this.setData({ currentSort: value, filterLabels });
    this.closeFilter();
    this.loadHouseList(true);
  },

  // 重置当前筛选
  resetFilter() {
    const { activeFilter, filters, filterLabels } = this.data;
    const newFilters = { ...filters };
    const newLabels = { ...filterLabels };
    const extraReset = {};
    if (activeFilter === 'location') {
      newFilters.location = '';
      newLabels.location = '位置';
      extraReset.selectedCityHighlight = '';
    } else if (activeFilter === 'roomType') {
      newFilters.roomType = '';
      newLabels.roomType = '户型';
      extraReset.roomSelectMode = 'none';
      extraReset.roomPickerValue = [0, 0, 0];
    } else if (activeFilter === 'price') {
      newFilters.priceMin = '';
      newFilters.priceMax = '';
      newLabels.price = '价格';
    } else if (activeFilter === 'lease') {
      newFilters.leaseMonths = '';
      newLabels.lease = '剩余租期';
    } else if (activeFilter === 'houseType') {
      newFilters.houseType = '';
      newLabels.houseType = '类型';
    }
    this.setData({ filters: newFilters, filterLabels: newLabels, ...extraReset });
    this.closeFilter();
    this.loadHouseList(true);
  },



  // 计算地图可用高度（真机适配）
  computeMapHeight(sysInfo) {
    try {
      const info = sysInfo || wx.getSystemInfoSync();
      const windowHeight = info.windowHeight || 700;
      const statusBarHeight = info.statusBarHeight || 20;
      // 顶部占用：状态栏 + 自定义导航栏(88rpx≈44px) + 搜索栏(72rpx≈36px) + 筛选标签(88rpx≈44px)
      const topOffset = statusBarHeight + 44 + 36 + 44;
      // 底部占用：tabBar 约 50px + 列表/地图切换按钮(72rpx≈36px) + 安全区底部
      const safeAreaBottom = (info.safeArea && info.screenHeight && info.safeArea.bottom)
        ? Math.max(0, info.screenHeight - info.safeArea.bottom)
        : 0;
      const bottomOffset = 50 + 36 + safeAreaBottom;
      const mapHeight = Math.max(300, windowHeight - topOffset - bottomOffset);
      this.setData({ mapHeight });
    } catch (e) {
      this.setData({ mapHeight: 500 });
    }
  },

  // ===== 地图模式 =====
  toggleViewMode(e) {
    const mode = e.currentTarget.dataset.mode;
    if (mode === this.data.viewMode) return;
    this.setData({ viewMode: mode });
    if (mode === 'map' && this.data.mapMarkers.length === 0 && this.data.houseList.length > 0) {
      this.buildMapMarkers(true);
    }
  },

  buildMapMarkers(reset = false) {
    const list = (this.data.houseList || []).slice(0, 50); // 真机限制最多50个marker
    const markerIdMap = {};
    const markers = list.map((item, index) => {
      const latitude = item.latitude;
      const longitude = item.longitude;
      if (typeof latitude !== 'number' || typeof longitude !== 'number') return null;
      if (!latitude || !longitude) return null; // 未设置坐标的房源不上地图
      const price = item.priceText || ('¥' + (item.monthlyRent || 0));
      const room = item.roomTypeText || item.houseTypeText || '';
      const markerId = index + 1; // 真机 marker id 建议用数字
      markerIdMap[markerId] = item.id || item._id;
      return {
        id: markerId,
        latitude,
        longitude,
        title: item.title || item.displayAddress || '房源',
        iconPath: '/assets/icons/location.png',
        width: 40,
        height: 40,
        anchor: { x: 0.5, y: 1 },
        zIndex: index,
        callout: {
          content: `${price}${room ? ' · ' + room : ''}`,
          color: '#333333',
          fontSize: 12,
          borderRadius: 8,
          bgColor: '#ffffff',
          padding: 6,
          display: 'BYCLICK',
          borderWidth: 1,
          borderColor: '#5B5BF8',
          textAlign: 'center',
        },
      };
    }).filter(Boolean);

    const update = { mapMarkers: markers, markerIdMap };
    if (reset && markers.length > 0) {
      update.mapLatitude = markers[0].latitude;
      update.mapLongitude = markers[0].longitude;
    }
    this.setData(update);
  },

  onMarkerTap(e) {
    const markerId = e.markerId;
    const houseId = this.data.markerIdMap[markerId];
    const house = (this.data.houseList || []).find((h) => h.id === houseId || String(h.id) === String(houseId));
    if (!house) return;
    const id = house.id || house._id;
    if (!checkLogin()) {
      requireLogin(() => {
        wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
      });
      return;
    }
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // ===== 房源点击 =====
  onHouseItemTap(e) {
    const { id } = e.currentTarget.dataset;
    if (!checkLogin()) {
      requireLogin(() => {
        wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
      });
      return;
    }
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 点击图片 → 需登录才能查看，登录后跳转到详情页（不在主页预览大图）
  onPreviewImage(e) {
    const { id } = e.currentTarget.dataset;
    if (!checkLogin()) {
      requireLogin(() => {
        wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
      });
      return;
    }
    wx.navigateTo({ url: `/pages/detail/detail?id=${id}` });
  },

  // 图片加载错误处理
  onImageError(e) {
    console.log('🖼️ 图片加载失败，替换为占位图', e.detail);
    const { index, itemId } = e.currentTarget.dataset;
    const houseList = this.data.houseList || [];
    const houseIdx = houseList.findIndex(h => h && h.id === itemId);
    if (houseIdx < 0) return; // a late error from a list that has since been replaced
    const item = houseList[houseIdx];
    if (!item.displayImages || !item.displayImages[index]) return;
    // Write the whole item: a path update on a list that was just replaced would create an empty card
    const displayImages = item.displayImages.map((img, i) => (i === Number(index) ? '/assets/icons/empty-house.png' : img));
    this.setData({ [`houseList[${houseIdx}]`]: { ...item, displayImages } });
  },

  // 跳转发布（现由自定义 tabBar 弹出菜单处理，此方法保留兼容）
  onPublishTap() {
    if (!checkLogin()) {
      requireLogin(() => {
        wx.navigateTo({ url: '/pages/publish/publish' });
      });
      return;
    }
    wx.navigateTo({ url: '/pages/publish/publish' });
  },

  // 分享给好友 / 分享到朋友圈。标题不提任何奖励（微信禁止诱导分享）。
  onShareAppMessage() {
    return {
      title: '转租鸭：提前退租不白亏，转租房源一站找',
      path: withInviter('/pages/index/index'),
    };
  },

  onShareTimeline() {
    return {
      title: '转租鸭：提前退租不白亏，转租房源一站找',
      query: timelineQuery(),
    };
  },
});
