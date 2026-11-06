// utils/format.js - 数据格式化工具

/**
 * 格式化价格
 */
const formatPrice = (price) => {
  if (!price) return '面议';
  return `${price} 元/月`;
};

/**
 * 格式化剩余租期
 * @param {number} months 剩余月数（可以是小数）
 */
const formatRemainingLease = (months) => {
  if (months == null || months === '' || isNaN(months)) return '租期面议';
  if (months <= 0) return '即将到期';
  if (months < 1) return '不足1个月';
  const m = Math.round(months);
  if (m <= 0) return '即将到期';
  if (m >= 12) {
    const years = Math.floor(m / 12);
    const remainMonths = m % 12;
    return remainMonths > 0 ? `剩余约${years}年${remainMonths}个月` : `剩余约${years}年`;
  }
  return `剩余${m}个月`;
};

/**
 * 根据到期日期格式化剩余时间
 * @param {string} expiryDate 到期日期（YYYY-MM-DD）
 */
const formatExpiryDate = (expiryDate) => {
  if (!expiryDate) return '租期面议';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(expiryDate);
  if (isNaN(expiry.getTime())) return '租期面议';
  const diffMs = expiry - today;
  if (diffMs <= 0) return '即将到期';
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays < 30) return `剩余${diffDays}天`;
  const diffMonths = Math.round(diffDays / 30);
  if (diffMonths >= 12) {
    const years = Math.floor(diffMonths / 12);
    const remainMonths = diffMonths % 12;
    return remainMonths > 0 ? `剩余约${years}年${remainMonths}个月` : `剩余约${years}年`;
  }
  return `剩余${diffMonths}个月`;
};

/**
 * 格式化剩余天数（直接传天数）
 * @param {number} days 剩余天数
 */
const formatRemainingDays = (days) => {
  if (days == null || isNaN(days)) return '租期面议';
  if (days <= 0) return '即将到期';
  if (days < 30) return `剩余${days}天`;
  const months = Math.round(days / 30);
  return formatRemainingLease(months);
};

/**
 * 格式化发布时间
 */
const formatPublishDate = (dateStr) => {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * 手机号脱敏
 */
const maskPhone = (phone) => {
  if (!phone) return '';
  const str = String(phone);
  if (str.length === 11) {
    return `${str.slice(0, 3)}****${str.slice(7)}`;
  }
  return str.replace(/(\d{3})\d+(\d{2})/, '$1****$2');
};

/**
 * 格式化户型标签
 */
const formatRoomType = (type) => {
  if (!type) return '未知户型';
  // 新格式：whole_XrYlZb（整租X室Y厅Z卫），支持 10+ 表示超过10
  const match = type.match(/whole_(\d+\+?)r(\d+\+?)l(\d+\+?)b/);
  if (match) {
    const room = match[1];
    const hall = match[2] === 'null' || match[2] === 'undefined' ? '0' : match[2];
    const bath = match[3] === 'null' || match[3] === 'undefined' ? '0' : match[3];
    return `整租·${room}室${hall}厅${bath}卫`;
  }
  // 处理旧格式可能包含null的情况
  if (type.includes('null') || type.includes('undefined')) {
    const parts = type.match(/whole_(\d+\+?)r(\w+)l(\w+)b/);
    if (parts) {
      const room = parts[1];
      const hall = parts[2] === 'null' || parts[2] === 'undefined' ? '0' : parts[2];
      const bath = parts[3] === 'null' || parts[3] === 'undefined' ? '0' : parts[3];
      return `整租·${room}室${hall}厅${bath}卫`;
    }
  }
  // 兼容旧格式
  const map = {
    // 整租类
    'whole_single':  '整租·单间',
    'whole_studio':  '整租·一居室',
    'whole_one':     '整租·一室一厅',
    'whole_two':     '整租·两室一厅',
    'whole_other':   '整租·其他',
    // 合租类
    'sub_master':    '合租·主卧',
    'sub_second':    '合租·次卧',
    'sub_other':     '合租·其他',
    // 其他
    'other':         '其他',
    // 旧映射，保持兼容性
    'whole_three':   '整租·三居室',
    'sub_living':    '合租·客厅',
    'studio':        '整租·Studio',
  };
  return map[type] || type || '未知户型';
};

/**
 * 格式化房源类型标签
 */
const formatHouseType = (type) => {
  const map = {
    'community': '小区房',
    'village':   '城中村',
    'apartment': '独栋公寓',
    'villa':     '豪宅别墅',
    'other':     '其他',
  };
  return map[type] || '';
};

/**
 * 获取户型标签样式
 */
const getRoomTypeTag = (type) => {
  if (!type || type === 'other') return 'tag-green';
  if (type.startsWith('whole')) return 'tag-blue';
  if (type.startsWith('sub')) return 'tag-orange';
  return 'tag-green';
};

/**
 * 格式化时间为相对时间
 */
const formatRelativeTime = (dateStr) => {
  if (!dateStr) return '';
  const now = new Date();
  const date = new Date(dateStr);
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes}分钟前`;
  if (hours < 24) return `${hours}小时前`;
  if (days < 7) return `${days}天前`;
  return formatPublishDate(dateStr);
};

/**
 * 统一格式化房源信息，兼容驼峰和下划线字段
 * @param {object} item 原始房源数据
 * @returns {object} 格式化后的房源数据
 */
const formatHouseItem = (item) => {
  if (!item) return {};
  
  // 价格：优先 monthlyRent（云DB字段），fallback price
  const price = item.monthlyRent || item.price || 0;
  
  // 剩余租期：优先用 remainingDays（天数），fallback remaining_months（月数）
  const remainingDays = item.remainingDays || 0;
  const remainingMonths = remainingDays ? Math.floor(remainingDays / 30) : (item.remaining_months || 0);
  
  // 其他字段兼容
  const images = item.houseImages || item.images || [];
  const createdAt = item.createdAt || item.created_at || new Date();
  const roomType = item.roomType || item.room_type || '';
  const city = item.city || '';
  const district = item.district || item.area || '';
  const community = item.community || item.address || '';
  
  // 状态标签映射
  const statusLabel =
    item.status === 'pending'  ? '审核中' :
    item.status === 'approved' ? '已上线' :
    item.status === 'rejected' ? '已驳回' :
    item.status === 'deleted'  ? '已下架' : '未知';

  return {
    ...item,
    // 统一字段名
    price,
    remainingMonths,
    images,
    createdAt,
    roomType,
    city,
    district,
    community,
    // 格式化显示文本
    priceText: formatPrice(price),
    remainText: formatRemainingLease(remainingMonths),
    publishDateText: formatPublishDate(createdAt),
    roomTypeText: formatRoomType(roomType),
    roomTypeTagClass: getRoomTypeTag(roomType),
    statusLabel,
    // 封面图
    coverImage: images && images[0] ? images[0] : '',
    // 是否可修改重发（审核中、已驳回、已下架、已上线 均可修改重发）
    canModify: item.status === 'pending' || item.status === 'rejected' || item.status === 'deleted' || item.status === 'approved',
  };
};

module.exports = {
  formatPrice,
  formatRemainingLease,
  formatRemainingDays,
  formatExpiryDate,
  formatPublishDate,
  maskPhone,
  formatRoomType,
  formatHouseType,
  getRoomTypeTag,
  formatRelativeTime,
  formatHouseItem,
};
