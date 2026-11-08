// cloudfunctions/payCallback/index.js - 微信支付异步回调
// 接收微信支付服务器通知，自动确认订单并增加用户解锁次数
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  console.log('[payCallback] 收到回调:', JSON.stringify(event));

  try {
    // 微信云开发的支付回调，event 中包含支付结果信息
    const {
      outTradeNo,      // 商户订单号
      transactionId,   // 微信支付交易号
      returnCode,      // 通信标识 SUCCESS/FAIL
      resultCode,      // 业务结果 SUCCESS/FAIL
      tradeState,      // 仅查单接口返回；兼容旧格式
      attach,          // 附加数据（创建订单时传入的 JSON）
      totalFee,        // 订单金额（分）
    } = event;

    // 云开发支付回调用 returnCode + resultCode 表示结果（不含 tradeState）
    const paid = returnCode !== undefined || resultCode !== undefined
      ? returnCode === 'SUCCESS' && resultCode === 'SUCCESS'
      : tradeState === 'SUCCESS';
    if (!paid) {
      console.log('[payCallback] 非 SUCCESS 状态，忽略:', returnCode, resultCode, tradeState);
      return { errcode: 0, errmsg: 'OK' };
    }

    // 解析 attach 获取数据库订单ID
    let attachData = {};
    try {
      attachData = attach ? JSON.parse(attach) : {};
    } catch (e) {
      console.warn('[payCallback] attach 解析失败:', e);
    }

    const dbOrderId = attachData.dbOrderId;
    let attachOrder = null;
    if (dbOrderId) {
      try {
        attachOrder = (await db.collection('payments').doc(dbOrderId).get()).data || null;
      } catch (e) {
        attachOrder = null;
      }
      // attach 不可单独信任：订单号必须一致
      if (attachOrder && outTradeNo && attachOrder.orderId !== outTradeNo) attachOrder = null;
    }

    if (!attachOrder) {
      // 如果 attach 里没有，用 outTradeNo 查库
      const findRes = await db.collection('payments')
        .where({ orderId: outTradeNo })
        .limit(1)
        .get();
      if (findRes.data.length === 0) {
        console.error('[payCallback] 订单不存在:', outTradeNo);
        return { errcode: 0, errmsg: 'OK' };
      }
      const order = findRes.data[0];

      // 如果已经处理过，直接返回成功（幂等）
      if (order.status === 'paid' || order.status === 'completed') {
        console.log('[payCallback] 订单已确认，跳过:', outTradeNo);
        return { errcode: 0, errmsg: 'OK' };
      }

      if (order.priceFen && totalFee && order.priceFen !== Number(totalFee)) {
        console.error('[payCallback] 金额不匹配:', order.priceFen, 'vs', totalFee);
        return { errcode: 0, errmsg: 'OK' };
      }

      await confirmOrder(order._id, transactionId, order.openid, order.unlocks || 1);
    } else {
      // 用 attach 里的 dbOrderId 直接处理
      const order = attachOrder;

      // 幂等检查
      if (order.status === 'paid' || order.status === 'completed') {
        console.log('[payCallback] 订单已确认，跳过:', dbOrderId);
        return { errcode: 0, errmsg: 'OK' };
      }

      // 金额校验
      if (order.priceFen && totalFee && order.priceFen !== Number(totalFee)) {
        console.error('[payCallback] 金额不匹配:', order.priceFen, 'vs', totalFee);
        return { errcode: 0, errmsg: 'OK' };
      }

      await confirmOrder(dbOrderId, transactionId, order.openid, order.unlocks || 1);
    }

    console.log('[payCallback] 处理成功:', outTradeNo, transactionId);
    return { errcode: 0, errmsg: 'OK' };
  } catch (error) {
    console.error('[payCallback] 处理失败:', error);
    // 返回非 0 errcode 会让微信重试
    return { errcode: -1, errmsg: error.message || '处理失败' };
  }
};

/**
 * 确认订单（事务保证原子性）
 */
async function confirmOrder(dbOrderId, transactionId, openid, unlocksToAdd) {
  // Transactions only work on documents by id, so the user's _id is looked up first.
  const userRes = await db.collection('users').where({ openid }).limit(1).get();
  if (!userRes.data[0]) throw new Error('用户不存在');
  const transaction = await db.startTransaction();
  try {
    const orderRes = await transaction.collection('payments').doc(dbOrderId).get();
    if (!orderRes.data) {
      await transaction.rollback();
      return;
    }

    // 再次幂等检查（事务内加锁）
    if (orderRes.data.status === 'paid' || orderRes.data.status === 'completed') {
      await transaction.rollback();
      return;
    }

    const now = new Date();

    // 更新订单
    await transaction.collection('payments').doc(dbOrderId).update({
      data: { status: 'paid', transactionId, paidTime: now, confirmedByCallback: true },
    });

    // 增加解锁次数
    await transaction.collection('users')
      .doc(userRes.data[0]._id)
      .update({
        data: {
          remainingUnlocks: _.inc(unlocksToAdd),
          totalPurchasedUnlocks: _.inc(unlocksToAdd),
          lastPurchaseTime: now,
        },
      });

    await transaction.commit();
    console.log('[payCallback] 订单确认成功:', dbOrderId, '解锁次数+', unlocksToAdd);
  } catch (txError) {
    await transaction.rollback();
    console.error('[payCallback] 事务失败:', txError);
    throw txError;
  }
}
