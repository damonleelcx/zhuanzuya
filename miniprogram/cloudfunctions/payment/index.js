// cloudfunctions/payment/index.js - 支付相关云函数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// doc().get() throws on a missing id instead of returning empty data
const docOrNull = (e) => {
  if (/not exist|cannot find/i.test(`${e.message || ''} ${e.errMsg || ''}`)) return { data: null };
  throw e;
};

// 支付模式：'mock' = 模拟支付（开发测试），'real' = 真实微信支付（生产环境）
// 通过云函数环境变量 PAYMENT_MODE 配置。mock 必须显式打开：以前默认 mock，任何人都能免费领解锁次数
const PAYMENT_MODE = process.env.PAYMENT_MODE || 'real';

// 商户号（子商户号）— 在云开发控制台 → 设置 → 微信支付配置 中获取
const SUB_MCH_ID = process.env.SUB_MCH_ID || '';

// 云环境 ID（用于支付回调）。必须是字符串：cloud.DYNAMIC_CURRENT_ENV 是 Symbol，不能传给 unifiedOrder
const getEnvId = () => process.env.CLOUD_ENV_ID || cloud.getWXContext().ENV || '';

// 解锁卡套餐配置
const UNLOCK_PACKAGES = {
  'basic': {
    name: '基础解锁卡',
    description: '5次解锁机会',
    price: 9.9,
    unlocks: 5,
    days: 30,
    icon: 'basic',
  },
  'standard': {
    name: '标准解锁卡',
    description: '15次解锁机会',
    price: 24.9,
    unlocks: 15,
    days: 60,
    icon: 'standard',
  },
  'premium': {
    name: '高级解锁卡',
    description: '30次解锁机会',
    price: 39.9,
    unlocks: 30,
    days: 90,
    icon: 'premium',
  },
};

// 单次解锁价格（分）
const SINGLE_UNLOCK_PRICE_FEN = 300; // ¥3.00

// 生成随机字符串
const generateNonceStr = () => {
  return Math.random().toString(36).substring(2, 18) + Date.now().toString(36);
};

// 元转分
const yuanToFen = (yuan) => Math.round(yuan * 100);

/**
 * 调用 cloud.cloudPay.unifiedOrder 统一下单
 * @param {object} params { body, outTradeNo, totalFee, attach }
 * @returns {Promise<object>} paymentParams for wx.requestPayment
 */
const createUnifiedOrder = async (params) => {
  const { body, outTradeNo, totalFee, attach } = params;

  if (!SUB_MCH_ID) {
    throw new Error('SUB_MCH_ID 未配置，请在云函数环境变量中设置商户号');
  }

  const unifiedOrderRes = await cloud.cloudPay.unifiedOrder({
    body,
    outTradeNo,
    spbillCreateIp: '127.0.0.1',
    subMchId: SUB_MCH_ID,
    totalFee,
    envId: getEnvId(),
    functionName: 'payCallback',
    nonceStr: generateNonceStr(),
    tradeType: 'JSAPI',
    attach: attach || '',
  });

  if (unifiedOrderRes && (unifiedOrderRes.returnCode !== undefined || unifiedOrderRes.resultCode !== undefined)
    && (unifiedOrderRes.returnCode !== 'SUCCESS' || unifiedOrderRes.resultCode !== 'SUCCESS')) {
    const reason = unifiedOrderRes.errCodeDes || unifiedOrderRes.returnMsg || unifiedOrderRes.errCode || 'unknown';
    throw new Error(`统一下单失败：${reason}`);
  }

  // The SDK returns the wx.requestPayment arguments under `payment`.
  const payment = unifiedOrderRes && (unifiedOrderRes.payment || unifiedOrderRes.paymentParams);
  if (!payment || !payment.package || !payment.paySign) {
    throw new Error('统一下单失败：未返回支付参数');
  }

  return payment;
};

/**
 * 模拟支付参数（开发测试用）
 */
const createMockPaymentParams = (orderId) => {
  return {
    timeStamp: Math.floor(Date.now() / 1000).toString(),
    nonceStr: generateNonceStr(),
    package: `prepay_id=mock_${Date.now()}`,
    signType: 'MD5',
    paySign: 'mock_sign_' + generateNonceStr(),
  };
};

exports.main = async (event, context) => {
  const { action } = event;
  const wxContext = cloud.getWXContext();
  const OPENID = wxContext.OPENID;

  if (!OPENID) {
    return { code: 401, message: '请先登录' };
  }

  try {
    switch (action) {
      // ==================== 获取套餐列表 ====================
      case 'getPackages': {
        return {
          code: 0,
          message: '获取成功',
          data: {
            packages: UNLOCK_PACKAGES,
            paymentMode: PAYMENT_MODE,
          },
        };
      }

      // ==================== 购买解锁卡套餐 ====================
      case 'purchase': {
        const { packageId } = event;

        if (!packageId) {
          return { code: 400, message: '请选择解锁卡套餐' };
        }

        const packageInfo = UNLOCK_PACKAGES[packageId];
        if (!packageInfo) {
          return { code: 400, message: '套餐不存在' };
        }

        const now = new Date();
        const orderId = `pay_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

        // 创建支付订单记录
        const orderData = {
          orderId,
          openid: OPENID,
          packageId,
          packageName: packageInfo.name,
          packageDescription: packageInfo.description,
          price: packageInfo.price,
          priceFen: yuanToFen(packageInfo.price),
          unlocks: packageInfo.unlocks,
          days: packageInfo.days,
          status: 'pending',
          createTime: now,
          expireTime: new Date(now.getTime() + packageInfo.days * 24 * 60 * 60 * 1000),
          transactionId: '',
          paymentMode: PAYMENT_MODE,
        };

        const orderRes = await db.collection('payments').add({ data: orderData });

        // 生成支付参数
        let paymentParams;
        try {
          if (PAYMENT_MODE === 'mock') {
            paymentParams = createMockPaymentParams(orderRes._id);
          } else {
            paymentParams = await createUnifiedOrder({
              body: `转租鸭 - ${packageInfo.name}`,
              outTradeNo: orderId,
              totalFee: yuanToFen(packageInfo.price),
              attach: JSON.stringify({ dbOrderId: orderRes._id }), // WeChat caps attach at 127 bytes
            });
          }
        } catch (payErr) {
          // 真实支付下单失败，标记订单并返回友好错误
          await db.collection('payments').doc(orderRes._id).update({
            data: { status: 'failed', failReason: payErr.message, updatedAt: new Date() },
          });
          console.error('[purchase] 统一下单失败:', payErr.message);

          if (PAYMENT_MODE === 'mock') {
            // mock 模式不应该失败，但以防万一
            return { code: 500, message: '创建订单失败，请重试' };
          }

          // 真实支付模式下，可能是商户号未配置
          return {
            code: 500,
            message: '支付服务暂时不可用，请稍后重试或联系客服',
            data: { needPaymentConfig: !SUB_MCH_ID },
          };
        }

        return {
          code: 0,
          message: '订单创建成功',
          data: {
            orderId: orderRes._id,
            outTradeNo: orderId,
            packageInfo,
            paymentParams,
            isMock: PAYMENT_MODE === 'mock',
          },
        };
      }

      // ==================== 单次付费解锁（¥3/次） ====================
      case 'singlePurchase': {
        const { houseId } = event;
        if (!houseId) return { code: 400, message: '缺少房源ID' };

        // 检查是否已解锁过此房源
        const existingUnlock = await db.collection('unlocks')
          .where({ openid: OPENID, houseId, unlockScene: 'contact' })
          .limit(1)
          .get();
        if (existingUnlock.data.length > 0) {
          return { code: 409, message: '您已解锁过此房源，无需重复支付' };
        }

        const now = new Date();
        const orderId = `pay_single_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

        const orderRes = await db.collection('payments').add({
          data: {
            orderId,
            openid: OPENID,
            packageId: 'single',
            packageName: '单次解锁',
            packageDescription: '1次解锁机会',
            price: 3.0,
            priceFen: SINGLE_UNLOCK_PRICE_FEN,
            unlocks: 1,
            days: 365,
            houseId,
            status: 'pending',
            createTime: now,
            transactionId: '',
            paymentMode: PAYMENT_MODE,
          },
        });

        let paymentParams;
        try {
          if (PAYMENT_MODE === 'mock') {
            paymentParams = createMockPaymentParams(orderRes._id);
          } else {
            paymentParams = await createUnifiedOrder({
              body: '转租鸭 - 单次解锁房源联系方式',
              outTradeNo: orderId,
              totalFee: SINGLE_UNLOCK_PRICE_FEN,
              attach: JSON.stringify({ dbOrderId: orderRes._id }), // WeChat caps attach at 127 bytes
            });
          }
        } catch (payErr) {
          await db.collection('payments').doc(orderRes._id).update({
            data: { status: 'failed', failReason: payErr.message, updatedAt: new Date() },
          });
          console.error('[singlePurchase] 统一下单失败:', payErr.message);

          return {
            code: 500,
            message: '支付服务暂时不可用，请稍后重试或联系客服',
            data: { needPaymentConfig: !SUB_MCH_ID },
          };
        }

        return {
          code: 0,
          message: '订单创建成功',
          data: {
            orderId: orderRes._id,
            outTradeNo: orderId,
            paymentParams,
            isMock: PAYMENT_MODE === 'mock',
          },
        };
      }

      // ==================== 确认支付（前端主动确认） ====================
      case 'confirmPayment': {
        const { orderId, transactionId } = event;

        if (!orderId) {
          return { code: 400, message: '缺少订单ID' };
        }

        // A client-supplied transaction id proves nothing. Only mock mode confirms here;
        // real payments are credited by payCallback, or by queryOrder after WeChat Pay confirms.
        if (PAYMENT_MODE === 'mock') {
          return await confirmOrderInternal(orderId, 'mock_transaction_' + Date.now(), OPENID);
        }
        return { code: 0, message: '等待微信支付确认', data: { orderId, status: 'pending', needQuery: true } };
      }

      case 'queryOrder': {
        const { orderId, outTradeNo } = event;

        let dbOrderId = orderId;
        let queryTradeNo = outTradeNo;

        if (!dbOrderId && !queryTradeNo) {
          return { code: 400, message: '缺少订单参数' };
        }

        // 如果只传了 outTradeNo，先查库找 dbOrderId
        if (!dbOrderId && queryTradeNo) {
          const findRes = await db.collection('payments')
            .where({ orderId: queryTradeNo })
            .limit(1)
            .get();
          if (findRes.data.length > 0) {
            dbOrderId = findRes.data[0]._id;
          }
        }

        if (!dbOrderId) {
          return { code: 404, message: '订单不存在' };
        }

        const orderRes = await db.collection('payments').doc(dbOrderId).get().catch(docOrNull);
        if (!orderRes.data) {
          return { code: 404, message: '订单不存在' };
        }

        const order = orderRes.data;

        // 权限校验
        if (order.openid !== OPENID) {
          return { code: 403, message: '无权查看此订单' };
        }

        // 如果已经是 paid/completed 状态，直接返回
        if (order.status === 'paid' || order.status === 'completed') {
          return {
            code: 0,
            message: '订单已支付',
            data: {
              orderId: dbOrderId,
              status: order.status,
              transactionId: order.transactionId,
              unlocks: order.unlocks,
              packageId: order.packageId,
            },
          };
        }

        // 真实支付模式：调用 cloud.cloudPay.queryOrder 查询微信支付状态
        if (PAYMENT_MODE === 'real' && order.orderId && SUB_MCH_ID) {
          try {
            const queryRes = await cloud.cloudPay.queryOrder({
              outTradeNo: order.orderId,
              subMchId: SUB_MCH_ID,
              nonceStr: generateNonceStr(),
            });

            if (queryRes && queryRes.tradeState === 'SUCCESS' && order.priceFen && queryRes.totalFee && Number(queryRes.totalFee) !== order.priceFen) {
              console.error('[queryOrder] 金额不匹配:', order.priceFen, 'vs', queryRes.totalFee);
            } else if (queryRes && queryRes.tradeState === 'SUCCESS') {
              // 支付成功但回调未处理，主动确认
              const txId = queryRes.transactionId || '';
              await confirmOrderInternal(dbOrderId, txId, OPENID);
              return {
                code: 0,
                message: '订单已支付（主动查询确认）',
                data: {
                  orderId: dbOrderId,
                  status: 'paid',
                  transactionId: txId,
                  unlocks: order.unlocks,
                  packageId: order.packageId,
                },
              };
            } else if (queryRes && queryRes.tradeState === 'NOTPAY') {
              return {
                code: 0,
                message: '订单未支付',
                data: { orderId: dbOrderId, status: 'pending' },
              };
            } else if (queryRes && queryRes.tradeState === 'CLOSED') {
              await db.collection('payments').doc(dbOrderId).update({
                data: { status: 'closed', updatedAt: new Date() },
              });
              return {
                code: 0,
                message: '订单已关闭',
                data: { orderId: dbOrderId, status: 'closed' },
              };
            }
          } catch (queryErr) {
            console.warn('[queryOrder] 查询微信支付状态失败:', queryErr.message);
          }
        }

        return {
          code: 0,
          message: '订单状态',
          data: {
            orderId: dbOrderId,
            status: order.status,
            unlocks: order.unlocks,
            packageId: order.packageId,
          },
        };
      }

      // ==================== 获取订单历史 ====================
      case 'getOrderHistory': {
        const { page = 1, limit = 10 } = event;
        const skip = (page - 1) * limit;

        const [listRes, countRes] = await Promise.all([
          db.collection('payments')
            .where({ openid: OPENID })
            .orderBy('createTime', 'desc')
            .skip(skip)
            .limit(limit)
            .get(),
          db.collection('payments')
            .where({ openid: OPENID })
            .count(),
        ]);

        return {
          code: 0,
          message: '获取成功',
          data: {
            list: listRes.data,
            total: countRes.total,
            page,
            limit,
          },
        };
      }

      // ==================== 获取支付统计 ====================
      case 'getPaymentStats': {
        const userRes = await db.collection('users')
          .where({ openid: OPENID })
          .get();

        const userInfo = userRes.data[0] || {};

        const paidOrders = await db.collection('payments')
          .where({ openid: OPENID, status: 'paid' })
          .get();

        const totalSpent = paidOrders.data.reduce((sum, order) => sum + (order.price || 0), 0);

        const recentOrders = await db.collection('payments')
          .where({ openid: OPENID })
          .orderBy('createTime', 'desc')
          .limit(3)
          .get();

        return {
          code: 0,
          message: '获取成功',
          data: {
            remainingUnlocks: userInfo.remainingUnlocks || 0,
            hasUnlimitedCard: userInfo.hasUnlimitedCard || false,
            unlimitedCardExpire: userInfo.unlimitedCardExpire || null,
            totalPurchasedUnlocks: userInfo.totalPurchasedUnlocks || 0,
            totalSpent: totalSpent.toFixed(2),
            totalOrders: paidOrders.data.length,
            recentOrders: recentOrders.data,
            lastPurchaseTime: userInfo.lastPurchaseTime || null,
            paymentMode: PAYMENT_MODE,
          },
        };
      }

      // ==================== 获取订单详情 ====================
      case 'getOrderDetail': {
        const { orderId } = event;
        if (!orderId) return { code: 400, message: '缺少订单ID' };

        const orderRes = await db.collection('payments').doc(orderId).get().catch(docOrNull);
        if (!orderRes.data) return { code: 404, message: '订单不存在' };

        if (orderRes.data.openid !== OPENID) {
          let isAdmin = false;
          try {
            const adminRes = await db.collection('admins')
              .where({ openid: OPENID, status: 'active' })
              .limit(1)
              .get();
            isAdmin = adminRes.data.length > 0;
          } catch (e) { /* */ }
          if (!isAdmin) return { code: 403, message: '无权查看此订单' };
        }

        return { code: 0, message: '获取成功', data: orderRes.data };
      }

      // ==================== 退款（管理员） ====================
      case 'refund': {
        const { orderId, reason, adminPassword } = event;

        if (!orderId || !reason) return { code: 400, message: '参数不完整' };

        let isAdmin = false;
        try {
          const adminRes = await db.collection('admins')
            .where({ openid: OPENID, status: 'active' })
            .limit(1)
            .get();
          isAdmin = adminRes.data.length > 0;
        } catch (e) {
          const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
          isAdmin = ADMIN_PASSWORD && adminPassword === ADMIN_PASSWORD;
        }

        if (!isAdmin) return { code: 403, message: '无权执行退款操作' };

        const orderRes = await db.collection('payments').doc(orderId).get().catch(docOrNull);
        if (!orderRes.data) return { code: 404, message: '订单不存在' };

        const order = orderRes.data;
        if (order.status !== 'paid') return { code: 409, message: '只有已支付订单可以退款' };

        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        if (order.createTime < sevenDaysAgo) {
          return { code: 400, message: '订单已超过7天退款期限' };
        }

        // 真实退款
        const now = new Date();
        if (PAYMENT_MODE === 'real' && order.transactionId && SUB_MCH_ID) {
          try {
            await cloud.cloudPay.refund({
              subMchId: SUB_MCH_ID,
              nonceStr: generateNonceStr(),
              transactionId: order.transactionId,
              outTradeNo: order.orderId,
              outRefundNo: `refund_${Date.now()}`,
              totalFee: order.priceFen || yuanToFen(order.price),
              refundFee: order.priceFen || yuanToFen(order.price),
            });
          } catch (refundErr) {
            console.error('[refund] 微信退款失败:', refundErr.message);
            return { code: 500, message: '退款失败：' + refundErr.message };
          }
        }

        await db.collection('payments').doc(orderId).update({
          data: { status: 'refunded', refundTime: now, refundReason: reason },
        });

        // 扣回解锁次数
        const refundUnlocks = order.unlocks || 1;
        const userRes = await db.collection('users').where({ openid: order.openid }).get();
        if (userRes.data.length > 0) {
          const currentUnlocks = userRes.data[0].remainingUnlocks || 0;
          const deductAmount = Math.min(refundUnlocks, currentUnlocks);
          await db.collection('users').where({ openid: order.openid }).update({
            data: {
              remainingUnlocks: _.inc(-deductAmount),
              totalPurchasedUnlocks: _.inc(-deductAmount),
              updatedAt: now,
            },
          });
        }

        await db.collection('logs').add({
          data: { type: 'refund', openid: OPENID, orderId, reason, timestamp: now },
        });

        return { code: 0, message: '退款成功', data: { orderId } };
      }

      default:
        return { code: 400, message: '未知操作' };
    }
  } catch (error) {
    console.error('payment云函数错误:', error);
    return { code: 500, message: '服务器错误', detail: error.message };
  }
};

/**
 * 内部方法：确认订单（幂等，可被前端确认或回调确认调用）
 */
async function confirmOrderInternal(dbOrderId, transactionId, openid) {
  // Transactions only work on documents by id, so the user's _id is looked up first.
  const userRes = await db.collection('users').where({ openid }).limit(1).get();
  const userDocId = userRes.data[0] && userRes.data[0]._id;
  if (!userDocId) return { code: 404, message: '用户不存在' };
  const transaction = await db.startTransaction();
  try {
    const orderRes = await transaction.collection('payments').doc(dbOrderId).get();

    if (!orderRes.data) {
      await transaction.rollback();
      return { code: 404, message: '订单不存在' };
    }

    const order = orderRes.data;

    // 幂等：已支付直接返回成功
    if (order.status === 'paid' || order.status === 'completed') {
      await transaction.rollback();
      return {
        code: 0,
        message: '订单已确认（重复确认已忽略）',
        data: {
          orderId: dbOrderId,
          unlocksAdded: order.unlocks || 0,
          alreadyConfirmed: true,
        },
      };
    }

    if (order.status !== 'pending') {
      await transaction.rollback();
      return { code: 409, message: `订单状态为 ${order.status}，无法确认` };
    }

    if (order.openid !== openid) {
      await transaction.rollback();
      return { code: 403, message: '无权操作此订单' };
    }

    const now = new Date();

    // 更新订单状态
    await transaction.collection('payments').doc(dbOrderId).update({
      data: { status: 'paid', transactionId, paidTime: now },
    });

    // 增加用户解锁次数
    const unlocksToAdd = order.unlocks || 1;
    await transaction.collection('users').doc(userDocId).update({
      data: {
        lastPurchaseTime: now,
        remainingUnlocks: _.inc(unlocksToAdd),
        totalPurchasedUnlocks: _.inc(unlocksToAdd),
      },
    });

    await transaction.commit();

    // 日志在事务外
    await db.collection('logs').add({
      data: {
        type: 'confirmPayment',
        openid: order.openid,
        orderId: dbOrderId,
        packageId: order.packageId,
        transactionId,
        unlocks: unlocksToAdd,
        timestamp: now,
      },
    });

    return {
      code: 0,
      message: '支付确认成功',
      data: {
        orderId: dbOrderId,
        unlocksAdded: unlocksToAdd,
        alreadyConfirmed: false,
      },
    };
  } catch (txError) {
    await transaction.rollback();
    console.error('[confirmOrderInternal] 事务失败:', txError);
    return { code: 500, message: '支付确认失败，请重试' };
  }
}
