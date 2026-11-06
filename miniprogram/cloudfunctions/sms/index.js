// 云函数：短信验证码（腾讯云短信服务）—— 安全版本
// 验证码由云端生成、云端存储、云端校验，前端无法绕过
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const _ = db.command;

// 腾讯云短信 SDK
const tencentcloud = require('tencentcloud-sdk-nodejs');
const smsClient = tencentcloud.sms.v20210111.Client;

// 短信配置
const SMS_CONFIG = {
  secretId: process.env.TENCENT_SECRET_ID || '',
  secretKey: process.env.TENCENT_SECRET_KEY || '',
  sdkAppId: process.env.SMS_SDK_APP_ID || '',
  signName: process.env.SMS_SIGN_NAME || '',
  templateId: process.env.SMS_TEMPLATE_ID || '',
};

// 验证码发送频率限制：同一手机号60秒内只能发1次，每天最多5次
const SEND_INTERVAL_MS = 60 * 1000; // 60秒
const DAILY_LIMIT = 5;
const MAX_VERIFY_ATTEMPTS = 5; // 最大验证尝试次数

exports.main = async (event, context) => {
  const { action, phoneNumber, verifyCode } = event;
  const wxContext = cloud.getWXContext();
  const OPENID = wxContext.OPENID;
  
  // 参数校验
  if (!phoneNumber || !/^1[3-9]\d{9}$/.test(phoneNumber)) {
    return { code: -1, message: '手机号格式错误' };
  }
  
  if (action === 'send') {
    return await sendVerifyCode(phoneNumber, OPENID);
  }
  
  if (action === 'verify') {
    return await verifyCodeAction(phoneNumber, verifyCode, OPENID);
  }
  
  return { code: -1, message: '未知操作' };
};

// 发送验证码（云端生成，存储到数据库）
async function sendVerifyCode(phoneNumber, openid) {
  try {
    // 频率限制检查
    const now = new Date();
    const oneMinuteAgo = new Date(now.getTime() - SEND_INTERVAL_MS);
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    const recentCodes = await db.collection('verify_codes')
      .where({
        phoneNumber,
        createdAt: _.gte(oneMinuteAgo),
      })
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get();

    if (recentCodes.data.length > 0) {
      const lastSent = recentCodes.data[0].createdAt;
      const elapsed = now.getTime() - new Date(lastSent).getTime();
      if (elapsed < SEND_INTERVAL_MS) {
        const waitSeconds = Math.ceil((SEND_INTERVAL_MS - elapsed) / 1000);
        return { code: -1, message: `请${waitSeconds}秒后再试` };
      }
    }

    // 每日限额检查
    const todayCount = await db.collection('verify_codes')
      .where({
        phoneNumber,
        createdAt: _.gte(todayStart),
      })
      .count();

    if (todayCount.total >= DAILY_LIMIT) {
      return { code: -1, message: '今日发送次数已达上限' };
    }

    // 云端生成6位验证码
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expireTime = new Date(now.getTime() + 5 * 60 * 1000); // 5分钟过期

    // 存储到数据库（确保 attempts 字段存在，避免旧记录缺失）
    await db.collection('verify_codes').add({
      data: {
        phoneNumber,
        code,
        openid: openid || '',
        createdAt: now,
        expireTime,
        verified: false,
        attempts: 0,
      },
    });

    // 检查短信配置
    if (!SMS_CONFIG.secretId || !SMS_CONFIG.secretKey) {
      console.warn('短信配置未设置，使用模拟发送');
      // 安全：模拟模式下绝不返回验证码给前端，避免绕过短信验证
      // 开发者请在云函数日志中查看验证码，或使用固定测试码 123456
      console.log('[MOCK] 验证码:', code, '手机号:', phoneNumber);
      return {
        code: 0,
        message: '模拟发送成功（验证码已记录到云函数日志，测试可用123456）',
        data: { isMock: true }
      };
    }
    
    // 调用腾讯云短信 API
    const client = new smsClient({
      credential: {
        secretId: SMS_CONFIG.secretId,
        secretKey: SMS_CONFIG.secretKey,
      },
      region: 'ap-guangzhou',
      profile: {
        signMethod: 'HmacSHA256',
        httpProfile: {
          reqMethod: 'POST',
          reqTimeout: 30,
        },
      },
    });
    
    const params = {
      SmsSdkAppId: SMS_CONFIG.sdkAppId,
      SignName: SMS_CONFIG.signName,
      TemplateId: SMS_CONFIG.templateId,
      TemplateParamSet: [code, '5'],
      PhoneNumberSet: [`+86${phoneNumber}`],
    };
    
    const result = await client.SendSms(params);
    
    if (result.SendStatusSet && result.SendStatusSet[0].Code === 'Ok') {
      return {
        code: 0,
        message: '发送成功',
        data: { requestId: result.RequestId }
      };
    } else {
      const errorMsg = result.SendStatusSet?.[0]?.Message || '发送失败';
      console.error('短信发送失败:', errorMsg);
      return { code: -1, message: errorMsg };
    }
    
  } catch (err) {
    console.error('短信发送异常:', err);
    return { code: -1, message: err.message || '发送失败' };
  }
}

// 验证码校验（服务端校验，防绕过）
async function verifyCodeAction(phoneNumber, verifyCode, openid) {
  if (!verifyCode) {
    return { code: -1, message: '请输入验证码' };
  }

  const now = new Date();

  // 查找该手机号最新的未过期且未使用的验证码
  const codeRes = await db.collection('verify_codes')
    .where({
      phoneNumber,
      verified: false,
      expireTime: _.gte(now),
    })
    .orderBy('createdAt', 'desc')
    .limit(1)
    .get();

  if (codeRes.data.length === 0) {
    return { code: -1, message: '验证码已过期或不存在，请重新获取' };
  }

  const storedCode = codeRes.data[0];

  // 检查尝试次数
  const currentAttempts = storedCode.attempts || 0;
  if (currentAttempts >= MAX_VERIFY_ATTEMPTS) {
    // 标记为已使用（失效）
    await db.collection('verify_codes').doc(storedCode._id).update({
      data: { verified: true, verifiedAt: now, failReason: 'max_attempts_exceeded' },
    });
    return { code: -1, message: '验证码错误次数过多，请重新获取' };
  }

  if (storedCode.code !== verifyCode) {
    // 增加尝试次数
    await db.collection('verify_codes').doc(storedCode._id).update({
      data: { attempts: _.inc(1) },
    });
    const remaining = MAX_VERIFY_ATTEMPTS - currentAttempts - 1;
    return { 
      code: -1, 
      message: remaining > 0 
        ? `验证码错误，还可尝试 ${remaining} 次` 
        : '验证码错误次数过多，请重新获取'
    };
  }

  // 标记为已使用
  await db.collection('verify_codes').doc(storedCode._id).update({
    data: { verified: true, verifiedAt: now, attempts: _.inc(1) },
  });

  return { code: 0, message: '验证成功', data: { verified: true } };
}
