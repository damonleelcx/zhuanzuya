// cloudfunctions/init-db/index.js - 数据库初始化云函数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

// Mini program callers carry an OPENID and must be admins. Console and DevTools test runs carry none.
const callerAllowed = async () => {
  const { OPENID } = cloud.getWXContext();
  if (!OPENID) return true;
  const res = await db.collection('admins').where({ openid: OPENID, status: 'active' }).limit(1).get().catch(() => ({ data: [] }));
  return res.data.length > 0;
};

// 测试房源数据
const SEED_HOUSES = [
  {
    title: '浦东新区 陆家嘴 精装两室一厅 急转',
    description: '房子位于陆家嘴核心地段，精装修，家具家电齐全，采光好，楼层高，视野开阔。因本人工作调动，急需转租，价格可以小刀。',
    city: '上海',
    district: '浦东新区',
    address: '陆家嘴环路800号附近',
    latitude: 31.2357,
    longitude: 121.5054,
    roomType: 'whole_two',
    area: 78,
    monthlyRent: 8500,
    rentType: 'whole',
    remainingDays: 180,
    houseImages: [],
    facilities: ['wifi', 'ac', 'washing', 'fridge', 'tv'],
    tags: ['近地铁', '精装修', '急转'],
    contactPhone: '13800138001',
    contactWechat: 'test_wxid_001',
    contactName: '张先生',
    publisherOpenid: 'test_openid_seed',
    publisherName: '张先生',
    publisherAvatar: '',
    status: 'approved',
    rejectReason: '',
    isFeatured: true,
    isTop: false,
    isOfficial: false,
    viewCount: 128,
    favoriteCount: 23,
    interestCount: 5,
    unlockCount: 3,
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
    approvedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    expiredAt: new Date(Date.now() + 27 * 24 * 60 * 60 * 1000),
  },
  {
    title: '闵行区 七宝 合租主卧 独卫 近地铁',
    description: '七宝商业区附近，合租主卧，独立卫生间，采光好。小区环境好，有物业，附近有七宝老街，生活便利。',
    city: '上海',
    district: '闵行区',
    address: '七宝镇新镇路附近',
    latitude: 31.1537,
    longitude: 121.3624,
    roomType: 'sub_master',
    area: 22,
    monthlyRent: 2200,
    rentType: 'sub',
    remainingDays: 90,
    houseImages: [],
    facilities: ['wifi', 'ac', 'washing'],
    tags: ['近地铁', '独卫', '合租'],
    contactPhone: '13900139001',
    contactWechat: 'test_wxid_002',
    contactName: '李小姐',
    publisherOpenid: 'test_openid_seed',
    publisherName: '李小姐',
    publisherAvatar: '',
    status: 'approved',
    rejectReason: '',
    isFeatured: false,
    isTop: false,
    isOfficial: false,
    viewCount: 67,
    favoriteCount: 8,
    interestCount: 2,
    unlockCount: 1,
    createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
    approvedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
    expiredAt: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000),
  },
  {
    title: '徐汇区 漕河泾 整租单间 拎包入住',
    description: '漕河泾开发区附近，整租单间，15平米，装修简洁，家具齐全。适合单身白领，楼下就是地铁站。',
    city: '上海',
    district: '徐汇区',
    address: '漕宝路附近',
    latitude: 31.1834,
    longitude: 121.4109,
    roomType: 'whole_single',
    area: 15,
    monthlyRent: 3500,
    rentType: 'whole',
    remainingDays: 120,
    houseImages: [],
    facilities: ['wifi', 'ac', 'fridge'],
    tags: ['拎包入住', '近地铁', '整租'],
    contactPhone: '15000150001',
    contactWechat: 'test_wxid_003',
    contactName: '王先生',
    publisherOpenid: 'test_openid_seed',
    publisherName: '王先生',
    publisherAvatar: '',
    status: 'approved',
    rejectReason: '',
    isFeatured: false,
    isTop: false,
    isOfficial: false,
    viewCount: 89,
    favoriteCount: 14,
    interestCount: 3,
    unlockCount: 2,
    createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
    approvedAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
    expiredAt: new Date(Date.now() + 23 * 24 * 60 * 60 * 1000),
  },
  {
    title: '杨浦区 五角场 两室合租次卧 靠窗',
    description: '五角场商圈旁，整套两室，合租次卧出租，阳光好，室友一位女生，干净整洁。楼下就是万达，购物吃饭超方便。',
    city: '上海',
    district: '杨浦区',
    address: '邯郸路附近',
    latitude: 31.2981,
    longitude: 121.5131,
    roomType: 'sub_second',
    area: 18,
    monthlyRent: 1800,
    rentType: 'sub',
    remainingDays: 60,
    houseImages: [],
    facilities: ['wifi', 'ac', 'washing', 'fridge'],
    tags: ['近商圈', '靠窗', '合租'],
    contactPhone: '17600176001',
    contactWechat: 'test_wxid_004',
    contactName: '赵小姐',
    publisherOpenid: 'test_openid_seed',
    publisherName: '赵小姐',
    publisherAvatar: '',
    status: 'approved',
    rejectReason: '',
    isFeatured: false,
    isTop: false,
    isOfficial: false,
    viewCount: 45,
    favoriteCount: 6,
    interestCount: 1,
    unlockCount: 0,
    createdAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    approvedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    expiredAt: new Date(Date.now() + 28 * 24 * 60 * 60 * 1000),
  },
  {
    title: '长宁区 中山公园 一室一厅 精装',
    description: '中山公园旁，一室一厅，60平米，精装修，家具家电全配。小区绿化好，出门就是中山公园，适合喜欢安静的人。',
    city: '上海',
    district: '长宁区',
    address: '中山西路附近',
    latitude: 31.2213,
    longitude: 121.4186,
    roomType: 'whole_one',
    area: 60,
    monthlyRent: 6800,
    rentType: 'whole',
    remainingDays: 150,
    houseImages: [],
    facilities: ['wifi', 'ac', 'washing', 'fridge', 'tv', 'microwave'],
    tags: ['精装修', '近公园', '整租'],
    contactPhone: '13600136001',
    contactWechat: 'test_wxid_005',
    contactName: '陈先生',
    publisherOpenid: 'test_openid_seed',
    publisherName: '陈先生',
    publisherAvatar: '',
    status: 'approved',
    rejectReason: '',
    isFeatured: true,
    isTop: true,
    isOfficial: false,
    viewCount: 203,
    favoriteCount: 41,
    interestCount: 8,
    unlockCount: 5,
    createdAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
    approvedAt: new Date(Date.now() - 12 * 60 * 60 * 1000),
    expiredAt: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000),
  },
];

exports.main = async (event, context) => {
  const { action = 'init' } = event;
  if (!(await callerAllowed())) return { code: 403, message: '无权操作' };

  // ============ 插入种子数据 ============
  if (action === 'seed') {
    try {
      const housesColl = db.collection('houses');

      // 检查是否已有种子数据
      const existingCheck = await housesColl.where({ publisherOpenid: 'test_openid_seed' }).count();
      if (existingCheck.total > 0) {
        return {
          code: 0,
          message: `种子数据已存在（${existingCheck.total} 条），跳过插入`,
          data: { skipped: true, total: existingCheck.total },
        };
      }

      // 批量插入
      const results = [];
      for (const house of SEED_HOUSES) {
        const res = await housesColl.add({ data: house });
        results.push({ _id: res._id, title: house.title });
      }

      return {
        code: 0,
        message: `成功插入 ${results.length} 条测试房源`,
        data: { inserted: results },
      };
    } catch (err) {
      console.error('插入种子数据失败:', err);
      return {
        code: -1,
        message: '插入失败: ' + err.message,
        data: null,
      };
    }
  }

  // ============ 清除种子数据 ============
  if (action === 'clearSeed') {
    try {
      const housesColl = db.collection('houses');
      const res = await housesColl.where({ publisherOpenid: 'test_openid_seed' }).remove();
      return {
        code: 0,
        message: `已删除 ${res.stats.removed} 条种子数据`,
        data: { removed: res.stats.removed },
      };
    } catch (err) {
      return { code: -1, message: '删除失败: ' + err.message, data: null };
    }
  }

  // ============ 初始化集合（原有逻辑）============
  try {
    const collections = [
      {
        name: 'users',
        description: '用户表',
      },
      {
        name: 'houses',
        description: '房源表',
      },
      {
        name: 'favorites',
        description: '收藏表',
      },
      {
        name: 'interests',
        description: '意向表',
      },
      {
        name: 'unlocks',
        description: '解锁记录表',
      },
      {
        name: 'payments',
        description: '支付记录表',
      },
      {
        name: 'logs',
        description: '日志表',
      },
      {
        name: 'verify_codes',
        description: '短信验证码表',
      },
      { name: 'admins', description: '管理员表' },
      { name: 'reports', description: '举报表' },
      { name: 'banners', description: '广告轮播表' },
      { name: 'viewings', description: '看房预约表' },
      { name: 'reminders', description: '提醒表' },
      { name: 'saved_searches', description: '新房订阅表' },
      { name: 'notifications', description: '站内通知表' },
      { name: 'house_drafts', description: '房源草稿表' },
      { name: 'agent_conversations', description: '代理会话' },
      { name: 'agent_messages', description: '代理消息' },
      { name: 'agent_missions', description: '代理任务（持久状态）' },
      { name: 'agent_tasks', description: '代理任务图与队列' },
      { name: 'agent_tool_calls', description: '工具调用账本（幂等）' },
      { name: 'agent_events', description: '代理执行时间线' },
      { name: 'agent_approvals', description: '人工确认' },
      { name: 'agent_memory', description: '代理长期记忆' },
      { name: 'agent_wakeups', description: '定时唤醒' },
      { name: 'agent_escalations', description: '人工升级' },
      { name: 'agent_llm_calls', description: '模型调用记录' },
      { name: 'agent_eval_candidates', description: '失败案例，用于补充评测' },
      { name: 'invites', description: '邀请记录（每个新用户最多一条）' },
      { name: 'checkins', description: '每日签到' },
      { name: 'points_log', description: '积分流水' },
    ];

    const results = [];

    for (const coll of collections) {
      try {
        const checkRes = await db.collection(coll.name).limit(1).get();
        results.push({
          collection: coll.name,
          status: 'exists',
          count: checkRes.data.length,
          description: coll.description,
        });
      } catch (err) {
        // add() does not create a missing collection on the server SDK; createCollection does
        await db.createCollection(coll.name);

        results.push({
          collection: coll.name,
          status: 'created',
          description: coll.description,
        });
      }
    }

    return {
      code: 0,
      message: '数据库初始化完成',
      data: {
        collections: results,
        total: results.length,
        timestamp: new Date(),
      },
    };
  } catch (err) {
    console.error('数据库初始化错误:', err);
    return {
      code: -1,
      message: '初始化失败: ' + err.message,
      data: null,
    };
  }
};
