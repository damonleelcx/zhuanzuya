// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 文本内容安全检测
// 返回值:
//   { pass: true, code: 0 } - 内容正常
//   { pass: false, code: 87014, isViolation: true } - 确认违规
//   { pass: true, code: errCode, isApiError: true } - API异常，不阻止发布
async function checkText(content) {
  try {
    const result = await cloud.openapi.security.msgSecCheck({
      content: content
    })
    return {
      pass: result.errCode === 0,
      code: result.errCode,
      isViolation: result.errCode === 87014,
      message: result.errMsg
    }
  } catch (err) {
    // errCode 87014 = 内容违规，其他 errCode = API异常（权限不足、配额超限等）
    const isViolation = err.errCode === 87014
    if (!isViolation) {
      // API异常不阻止发布，仅记录日志
      console.warn('文本审核API异常（不阻止发布）:', err.errCode, err.errMsg)
    } else {
      console.error('文本审核发现违规:', err)
    }
    return {
      pass: !isViolation,  // API异常时 pass=true，不阻止发布
      code: err.errCode,
      isViolation,
      isApiError: !isViolation,
      message: err.errMsg
    }
  }
}

// 图片/视频内容安全检测（异步）
async function checkMedia(mediaUrl, mediaType = 2, openid = '') {
  // mediaType: 1-音频, 2-图片, 3-视频
  try {
    const result = await cloud.openapi.security.mediaCheckAsync({
      media_url: mediaUrl,
      media_type: mediaType,
      version: 2, // 使用异步回调模式
      scene: 1,   // 场景：资料
      openid: openid || 'anonymous' // 传入调用者 openid，合规要求
    })
    return {
      pass: true, // 异步检测，立即返回表示已提交
      traceId: result.trace_id,
      message: '已提交审核'
    }
  } catch (err) {
    console.error('媒体审核失败:', err)
    return { pass: false, code: err.errCode, message: err.errMsg }
  }
}

// 主入口
exports.main = async (event, context) => {
  const { action, text, images = [], video = '' } = event
  const wxContext = cloud.getWXContext()
  
  try {
    // 文本审核
    if (action === 'checkText' && text) {
      const result = await checkText(text)
      return {
        code: result.pass ? 0 : 1,
        message: result.pass ? '文本审核通过' : '文本包含违规内容',
        data: result
      }
    }
    
    // 图片审核
    if (action === 'checkImages' && images.length > 0) {
      const results = []
      for (const img of images) {
        // 转换cloud://链接为https://
        let mediaUrl = img
        if (img.startsWith('cloud://')) {
          const { fileList } = await cloud.getTempFileURL({
            fileList: [img]
          })
          mediaUrl = fileList[0].tempFileURL
        }
        const result = await checkMedia(mediaUrl, 2, wxContext.OPENID)
        results.push(result)
      }
      return {
        code: 0,
        message: '图片审核已提交',
        data: results
      }
    }
    
    // 视频审核
    if (action === 'checkVideo' && video) {
      let mediaUrl = video
      if (video.startsWith('cloud://')) {
        const { fileList } = await cloud.getTempFileURL({
          fileList: [video]
        })
        mediaUrl = fileList[0].tempFileURL
      }
      const result = await checkMedia(mediaUrl, 3, wxContext.OPENID)
      return {
        code: 0,
        message: '视频审核已提交',
        data: result
      }
    }
    
    // 综合审核（发布房源时使用）
    if (action === 'checkAll') {
      const results = {
        text: { pass: true, results: [] },
        images: { pass: true, results: [] },
        video: { pass: true }
      }
      
      // 审核文字内容（带字段名，方便定位违规位置）
      const textFields = [
        { name: '小区名称', content: event.title },
        { name: '房源描述', content: event.description },
        { name: '补充说明', content: event.notes },
        { name: '设施配套', content: event.features },
        { name: '位置名称', content: event.locationName }
      ].filter(item => item.content)
      
      const violatingFields = []
      
      for (const field of textFields) {
        const checkResult = await checkText(field.content)
        results.text.results.push({ field: field.name, content: field.content.substring(0, 20), ...checkResult })
        if (!checkResult.pass) {
          results.text.pass = false
          violatingFields.push(field.name)
        }
      }
      
      // 如果有文本违规，返回具体违规字段
      if (!results.text.pass) {
        return {
          code: 87014,
          message: violatingFields.length > 0
            ? `以下内容包含违规信息：${violatingFields.join('、')}`
            : '发布内容包含违规信息，请修改后重试',
          data: { ...results, violatingFields }
        }
      }
      
      // 审核图片（仅当传入了 images 参数时才检查）
      if (event.images && event.images.length > 0) {
        for (const img of event.images) {
          let mediaUrl = img
          if (img.startsWith('cloud://')) {
            const { fileList } = await cloud.getTempFileURL({
              fileList: [img]
            })
            mediaUrl = fileList[0].tempFileURL
          }
          const checkResult = await checkMedia(mediaUrl, 2, wxContext.OPENID)
          results.images.results.push({ ...checkResult })
        }
      }
      
      // 审核视频（仅当传入了 video 参数时才检查）
      if (event.video) {
        let mediaUrl = event.video
        if (event.video.startsWith('cloud://')) {
          const { fileList } = await cloud.getTempFileURL({
            fileList: [event.video]
          })
          mediaUrl = fileList[0].tempFileURL
        }
        const checkResult = await checkMedia(mediaUrl, 3, wxContext.OPENID)
        results.video = { pass: true, ...checkResult }
      }
      
      return {
        code: 0,
        message: '内容审核通过',
        data: results
      }
    }
    
    return {
      code: -1,
      message: '未知操作类型'
    }
    
  } catch (err) {
    console.error('审核服务错误:', err)
    return {
      code: -1,
      message: err.message || '审核服务异常'
    }
  }
}
