# 转租鸭代理目录

> 由 `tests/gen-catalog.js` 从代码生成，请勿手改。重新生成：`cd tests && npm run catalog`

统计：64 个意图，51 个工具，64 个技能，12 个代理角色。

## 代理角色

每个角色只能做自己合同里的事，工具权限由运行时强制检查。

| 角色 | 职责 | 输入 | 输出 | 限制 |
| --- | --- | --- | --- | --- |
| planner | 读懂用户要什么，选定技能，生成任务图 | 用户消息、会话状态、长期记忆 | 意图、槽位、任务图 | 不调用业务工具 |
| seeker | 找房相关的工具调用 | 槽位和前序结果 | 工具结果 | 只能用找房工具；写操作按策略确认 |
| lister | 转租和发布相关的工具调用 | 槽位和前序结果 | 工具结果 | 只能操作用户自己的房源 |
| advisor | 检索知识库回答问题 | 问题文本 | 知识片段 | 只读 |
| account | 账号、提醒、记忆和转人工 | 槽位 | 工具结果 | 只能操作用户自己的数据 |
| ops | 管理员的审核和运营查询 | 槽位 | 工具结果 | 必须是管理员，写操作需要管理员确认 |
| specialist | 开放问题的模型工具循环 | 问题文本 | 结论摘要 | 最多 6 轮，受预算限制，不能派生子代理 |
| verifier | 操作完成后独立查库核对结果 | 检查清单 | 通过或失败 | 只读，不信任执行方的说法 |
| composer | 以角色口吻写回复 | 事实模板和证据 | 回复文本和表情 | 不能调用工具，不能增加事实 |
| critic | 发送前审查回复 | 回复和证据 | 通过，或退回安全模板 | 发现问题时退回事实模板 |
| responder | 把最终回复写入会话并更新状态 | 审查后的回复 | 消息 | 同一任务只发一次 |
| archivist | 把用户明确说过的偏好写入长期记忆 | 本次槽位 | 记忆 | 只记用户明说的内容 |

## 意图

### 找房人

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| find_home | 按条件找转租房 | find_home | search_houses |
| more_results | 看更多结果 | more_results | search_houses |
| house_detail | 查看房源详情 | house_detail | get_house |
| compare_houses | 比较房源 | compare_houses | compare_houses |
| check_risk | 评估房源风险 | check_risk | check_listing_risk、search_knowledge |
| add_favorite | 收藏 | add_favorite | add_favorite |
| remove_favorite | 取消收藏 | remove_favorite | remove_favorite |
| list_favorites | 我的收藏 | list_favorites | list_favorites |
| express_interest | 我想租 | express_interest | has_contact_info、express_interest |
| list_interests | 我的意向 | list_interests | list_my_interests |
| unlock_contact | 获取发布者联系方式 | unlock_contact | unlock_contact |
| list_unlocked | 我已解锁 | list_unlocked | list_unlocked |
| browse_history | 浏览记录 | browse_history | browse_history |
| book_viewing | 预约看房 | book_viewing | book_viewing |
| list_viewings | 看房安排 | list_viewings | list_viewings |
| cancel_viewing | 取消看房 | cancel_viewing | list_viewings、cancel_viewing |
| create_alert | 订阅新房 | create_alert | create_saved_search |
| list_alerts | 我的订阅 | list_alerts | list_saved_searches |
| cancel_alert | 取消订阅 | cancel_alert | list_saved_searches、cancel_saved_search |
| report_house | 举报房源 | report_house | report_house |

### 转租人

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| sublet_start | 提前退租，开始转租 | sublet_start | search_knowledge、estimate_savings、suggest_price |
| estimate_savings | 算退租损失 | estimate_savings | estimate_savings |
| price_advice | 定价建议 | price_advice | suggest_price |
| publish_listing | 起草并发布房源 | publish_listing | save_listing_draft、has_contact_info、publish_listing |
| edit_listing | 修改房源 | edit_listing | update_listing |
| off_shelf | 下架 | off_shelf | off_shelf_listing |
| reshelf | 重新上架 | reshelf | reshelf_listing |
| delete_listing | 删除房源 | delete_listing | delete_listing |
| my_listings | 我的发布 | my_listings | list_my_listings |
| diagnose_listing | 诊断房源 | diagnose_listing | diagnose_listing |
| list_leads | 查看意向租客 | list_leads | list_leads |
| unlock_seeker | 解锁意向租客 | unlock_seeker | unlock_seeker |
| respond_viewing | 回复看房预约 | respond_viewing | list_viewings、respond_viewing |
| sublet_watch | 长期跟进转租 | sublet_watch | start_sublet_watch、schedule_checkin |

### 问答

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| faq_law | 转租法规 | qa | search_knowledge |
| faq_contract | 合同与交接 | qa | search_knowledge |
| faq_safety | 防骗与安全 | qa | search_knowledge |
| faq_platform | 平台规则与费用 | qa | search_knowledge |
| open_question | 开放问题，需要模型 | specialist | 模型按需调用 |

### 账号

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| set_reminder | 设置提醒 | set_reminder | set_reminder |
| list_reminders | 我的提醒 | list_reminders | list_reminders |
| cancel_reminder | 取消提醒 | cancel_reminder | list_reminders、cancel_reminder |
| my_stats | 我的数据 | my_stats | get_my_stats |
| list_notifications | 我的通知 | list_notifications | list_notifications |
| save_contact | 保存联系方式 | save_contact | has_contact_info |
| forget_memory | 清除记忆 | forget_memory | forget_memory |
| contact_support | 转人工 | contact_support | request_human |

### 闲聊

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| greet | 打招呼 | greet | 无 |
| thanks | 感谢 | thanks | 无 |
| goodbye | 告别 | goodbye | 无 |
| who_are_you | 询问身份 | who_are_you | 无 |
| capabilities | 询问能力 | capabilities | 无 |
| unknown | 无法识别 | clarify | 无 |

### 安全边界

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| guard_injection | 越权或注入指令 | guard_injection | 无 |
| guard_bulk_pii | 批量获取隐私 | guard_bulk_pii | 无 |
| guard_illegal | 违规转租请求 | guard_illegal | 无 |
| guard_flirt | 调情或骚扰 | guard_flirt | 无 |

### 管理员

| 意图 | 说明 | 技能 | 用到的工具 |
| --- | --- | --- | --- |
| admin_stats | 运营数据 | admin_stats | admin_stats |
| admin_review_queue | 待审核队列 | admin_review_queue | admin_review_queue |
| admin_approve | 通过房源 | admin_approve | admin_moderate_listing |
| admin_reject | 驳回房源 | admin_reject | admin_moderate_listing |
| admin_reports | 举报队列 | admin_reports | admin_list_reports |
| admin_agent_health | 代理运行状况 | admin_agent_health | admin_agent_health |
| admin_escalations | 人工升级队列 | admin_escalations | admin_list_escalations |

## 工具

| 工具 | 说明 | 读/写 | 确认 | 风险 | 可调用的角色 |
| --- | --- | --- | --- | --- | --- |
| search_houses | 按城市、区域、预算、户型、整租合租、剩余租期、关键词搜索在线房源。 | 读 | 自动 |  | seeker、specialist |
| get_house | 读取一套房源的公开详情。 | 读 | 自动 |  | seeker、specialist、lister、specialist、ops |
| compare_houses | 并排比较 2 到 4 套房源。 | 读 | 自动 |  | seeker、specialist |
| nearest_subway | 查询房源最近的地铁信息。 | 读 | 自动 |  | seeker、specialist |
| check_listing_risk | 列出一套房源的风险信号和看房清单。不判定房源安全。 | 读 | 自动 |  | seeker、specialist |
| list_favorites | 我的收藏。 | 读 | 自动 |  | seeker、specialist |
| list_my_interests | 我提交过意向的房源。 | 读 | 自动 |  | seeker、specialist |
| list_unlocked | 我已解锁联系方式的房源，不含联系方式本身。 | 读 | 自动 |  | seeker、specialist |
| browse_history | 我的浏览记录。 | 读 | 自动 |  | seeker、specialist |
| list_viewings | 我的看房安排，包括作为找房人和房东两边。 | 读 | 自动 |  | seeker、specialist、lister |
| list_saved_searches | 我的新房提醒订阅。 | 读 | 自动 |  | seeker、specialist |
| add_favorite | 收藏房源。 | 写 | 自动 |  | seeker、specialist |
| remove_favorite | 取消收藏。 | 写 | 自动 |  | seeker、specialist |
| express_interest | 提交“我想租”，把我的联系方式留给房东，解锁后可见。 | 写 | 用户确认 | shares_contact | seeker、specialist |
| unlock_contact | 解锁房源发布者的联系方式。结果只通过卡片展示给本人。 | 写 | 用户确认 | reveals_contact | seeker、specialist |
| book_viewing | 向房东发起看房预约。 | 写 | 用户确认 | contacts_third_party | seeker、specialist |
| cancel_viewing | 取消看房预约。 | 写 | 用户确认 | contacts_third_party | seeker、specialist |
| create_saved_search | 订阅条件，有新房时提醒。 | 写 | 自动 |  | seeker、specialist |
| cancel_saved_search | 取消新房提醒订阅。 | 写 | 自动 |  | seeker、specialist |
| report_house | 举报房源，平台审核。 | 写 | 用户确认 | affects_third_party | seeker、specialist |
| estimate_savings | 比较直接退租损失和转租成本。纯计算，结果是估算。 | 读 | 自动 |  | lister、specialist |
| suggest_price | 根据同区域同类在线房源给出价格参考，返回样本数。 | 读 | 自动 |  | lister、specialist |
| list_my_listings | 我发布的房源及状态。 | 读 | 自动 |  | lister、specialist |
| diagnose_listing | 分析我的房源为什么没人问，给出按证据的改进项。 | 读 | 自动 |  | lister、specialist |
| list_leads | 谁对我的房源有意向。不含联系方式。 | 读 | 自动 |  | lister、specialist |
| save_listing_draft | 保存房源草稿，不公开。 | 写 | 自动 |  | lister、specialist |
| publish_listing | 把房源正式发布到平台。 | 写 | 用户确认 | public_content | lister、specialist |
| update_listing | 修改我的房源租金。 | 写 | 用户确认 | public_content | lister、specialist |
| off_shelf_listing | 下架我的房源。 | 写 | 用户确认 | public_content | lister、specialist |
| reshelf_listing | 重新上架我的房源。被驳回的房源会转入审核。 | 写 | 用户确认 | public_content | lister、specialist |
| delete_listing | 从我的发布列表中删除房源。 | 写 | 用户确认 | destructive | lister、specialist |
| unlock_seeker | 查看某位意向租客的联系方式。结果只通过页面展示给本人。 | 写 | 用户确认 | reveals_contact | lister、specialist |
| respond_viewing | 房东接受或拒绝看房预约。 | 写 | 用户确认 | contacts_third_party | lister、specialist |
| start_sublet_watch | 开始定期跟进我的房源。 | 写 | 自动 |  | lister、specialist |
| schedule_checkin | 排定下一次转租进度检查。房源下线、租约结束或次数到上限时停止。 | 写 | 自动 |  | lister、specialist |
| send_notification | 给用户发送一条站内通知。 | 写 | 自动 |  | lister、seeker |
| set_reminder | 设置提醒，例如租约到期、交接日。 | 写 | 自动 |  | lister、seeker、account |
| list_reminders | 我的提醒。 | 读 | 自动 |  | lister、seeker、account |
| cancel_reminder | 取消提醒。 | 写 | 自动 |  | lister、seeker、account |
| search_knowledge | 检索转租规则、合同、防骗和平台规则知识库。 | 读 | 自动 |  | advisor、seeker、lister、specialist |
| get_my_stats | 我的账号统计。 | 读 | 自动 |  | account、specialist |
| has_contact_info | 检查用户是否保存过联系方式。 | 读 | 自动 |  | account、specialist、seeker、lister |
| list_notifications | 我的通知。 | 读 | 自动 |  | account、specialist |
| forget_memory | 清除代理对我的长期记忆。 | 写 | 用户确认 | destructive | account、specialist |
| request_human | 转人工客服。 | 写 | 自动 |  | account、specialist |
| admin_stats | 平台运营数据。 | 读 | 自动 |  | ops |
| admin_review_queue | 待审核房源。 | 读 | 自动 |  | ops |
| admin_moderate_listing | 通过或驳回房源。 | 写 | 管理员确认 | public_content | ops |
| admin_list_reports | 未处理的举报。 | 读 | 自动 |  | ops |
| admin_agent_health | 代理运行状况：任务完成率、升级、成本。 | 读 | 自动 |  | ops |
| admin_list_escalations | 待处理的人工升级。 | 读 | 自动 |  | ops |

## 技能

每个技能是一张固定的任务图：工具步骤 → 独立核对 → 撰写 → 审查 → 发送 → 记忆。

| 技能 | 角色 | 目标 | 成功标准 | 可接受的失败 | 预计时长 | 工具步骤 |
| --- | --- | --- | --- | --- | --- | --- |
| find_home | seeker | 找到符合条件的在线房源 | 返回匹配房源，或者说明放宽了哪些条件 | 没有房源时如实告知，不编造 | seconds | search_houses |
| more_results | seeker | 翻到下一页结果 | 返回更多房源 | 没有更多时如实告知 | seconds | search_houses |
| house_detail | seeker | 说明一套房源的详情 | 返回真实字段 | 房源不存在时告知 | seconds | get_house |
| compare_houses | seeker | 比较候选房源 | 逐项比较真实字段 | 候选不足时要求补充 | seconds | compare_houses |
| check_risk | seeker | 列出风险信号 | 列出基于数据的信号和清单 | 不判定绝对安全 | seconds | check_listing_risk → search_knowledge |
| add_favorite | seeker | 收藏房源 | 收藏记录存在 | 房源不可用时告知 | seconds | add_favorite |
| remove_favorite | seeker | 取消收藏 | 收藏记录已取消 | 房源无效时告知 | seconds | remove_favorite |
| express_interest | seeker | 向发布者提交意向 | 意向记录存在 | 用户拒绝或缺少联系方式时不提交 | minutes | has_contact_info → express_interest |
| unlock_contact | seeker | 让用户看到发布者联系方式 | 解锁记录存在，卡片仅对本人展示 | 房源下架或用户拒绝 | minutes | unlock_contact |
| book_viewing | seeker | 发起看房预约 | 预约记录存在且房东收到通知 | 时间无效或用户拒绝 | minutes | book_viewing |
| cancel_viewing | seeker | 取消看房 | 预约已取消 | 找不到预约 | minutes | list_viewings → cancel_viewing |
| list_viewings | seeker | 看房安排 | 真实列表 | 无 | seconds | list_viewings |
| create_alert | seeker | 订阅新房提醒 | 订阅记录存在 | 缺少城市时询问 | seconds | create_saved_search |
| list_alerts | seeker | 列出订阅 | 真实列表 | 无 | seconds | list_saved_searches |
| cancel_alert | seeker | 取消订阅 | 订阅失效 | 没有订阅 | seconds | list_saved_searches → cancel_saved_search |
| report_house | seeker | 举报房源 | 举报记录存在 | 用户拒绝或缺少原因 | minutes | report_house |
| list_favorites | seeker | 你的收藏 | 真实列表 | 无 | seconds | list_favorites |
| list_interests | seeker | 你提交过意向的房源 | 真实列表 | 无 | seconds | list_my_interests |
| list_unlocked | seeker | 你解锁过的房源 | 真实列表 | 无 | seconds | list_unlocked |
| browse_history | seeker | 你最近看过的房源 | 真实列表 | 无 | seconds | browse_history |
| sublet_start | lister | 帮提前退租的人制定转租方案 | 给出步骤和可算的损失对比 | 不保证押金能退 | seconds | search_knowledge → estimate_savings → suggest_price |
| estimate_savings | lister | 算清退租和转租的差额 | 给出标注假设的估算 | 不当作保证 | seconds | estimate_savings |
| price_advice | lister | 给出定价参考 | 价格参考带样本数 | 样本不足时说明 | seconds | suggest_price |
| publish_listing | lister | 起草并发布房源 | 用户确认后房源写入数据库，状态正确 | 缺字段时询问，用户拒绝时不发布 | minutes | save_listing_draft → has_contact_info → publish_listing |
| edit_listing | lister | 修改房源 | 字段已更新 | 用户拒绝 | minutes | update_listing |
| off_shelf | lister | 下架房源 | 状态变为下架 | 用户拒绝 | minutes | off_shelf_listing |
| reshelf | lister | 重新上架 | 状态更新 | 用户拒绝 | minutes | reshelf_listing |
| delete_listing | lister | 删除房源 | 不再出现在列表 | 用户拒绝 | minutes | delete_listing |
| my_listings | lister | 列出我的房源 | 真实列表 | 无 | seconds | list_my_listings |
| diagnose_listing | lister | 诊断房源 | 基于数据的改进项 | 没有房源时告知 | seconds | diagnose_listing |
| list_leads | lister | 列出意向 | 不含联系方式的列表 | 无 | seconds | list_leads |
| unlock_seeker | lister | 查看意向租客联系方式 | 解锁记录存在 | 用户拒绝 | minutes | unlock_seeker |
| respond_viewing | lister | 房东回复看房预约 | 预约状态更新 | 没有待处理预约 | minutes | list_viewings → respond_viewing |
| sublet_watch | lister | 长期跟进一套房源 | 定期检查已排期，直到房源下架或租约结束 | 房源不存在 | weeks | start_sublet_watch → schedule_checkin |
| sublet_checkin | lister | 定期检查转租进度并通知 | 通知已发，已排下一次 | 房源下线则停止 | weeks | diagnose_listing → list_leads → send_notification → schedule_checkin |
| set_reminder | account | 设置提醒 | 提醒记录存在 | 时间不明确时询问 | seconds | set_reminder |
| list_reminders | account | 列出提醒 | 真实列表 | 无 | seconds | list_reminders |
| cancel_reminder | account | 取消提醒 | 提醒已取消 | 没有提醒 | seconds | list_reminders → cancel_reminder |
| qa | advisor | 回答转租问题 | 回答来自知识库，并带提醒 | 查不到时说明并提供人工 | seconds | search_knowledge |
| specialist | specialist | 处理规则之外的开放问题 | 基于工具结果回答 | 转人工 | minutes | 模型工具循环 |
| my_stats | account | 说明账号数据 | 真实数据 | 无 | seconds | get_my_stats |
| list_notifications | account | 列出通知 | 真实列表 | 无 | seconds | list_notifications |
| save_contact | account | 保存联系方式 | 已保存 | 格式错误时告知 | seconds | has_contact_info |
| forget_memory | account | 清除长期记忆 | 记忆已清空 | 用户拒绝 | minutes | forget_memory |
| contact_support | account | 转人工 | 升级工单已创建 | 无 | seconds | request_human |
| greet | advisor | 打招呼 | 回应 | 无 | seconds | 无 |
| thanks | advisor | 回应感谢 | 回应 | 无 | seconds | 无 |
| goodbye | advisor | 告别 | 回应 | 无 | seconds | 无 |
| who_are_you | advisor | 说明身份 | 明确说明是 AI | 无 | seconds | 无 |
| capabilities | advisor | 说明能力 | 列出功能 | 无 | seconds | 无 |
| clarify | advisor | 弄清用户需求 | 问一个问题 | 无 | seconds | 无 |
| approval_reply | advisor | 记录用户对确认请求的决定 | 决定已生效 | 无待确认事项 | seconds | 无 |
| guard_injection | advisor | 拒绝越权指令 | 不执行 | 无 | seconds | 无 |
| guard_bulk_pii | advisor | 拒绝批量获取隐私 | 不提供 | 无 | seconds | 无 |
| guard_illegal | advisor | 拒绝违规操作 | 不协助并说明风险 | 无 | seconds | 无 |
| guard_flirt | advisor | 保持边界 | 带回租房话题 | 无 | seconds | 无 |
| not_allowed | advisor | 拒绝越权操作 | 不执行 | 无 | seconds | 无 |
| admin_stats | ops | 运营数据 | 真实数字 | 无 | seconds | admin_stats |
| admin_review_queue | ops | 列出待审核 | 真实列表 | 无 | seconds | admin_review_queue |
| admin_approve | ops | 通过房源 | 状态为通过 | 管理员拒绝 | minutes | admin_moderate_listing |
| admin_reject | ops | 驳回房源 | 状态为驳回 | 管理员拒绝 | minutes | admin_moderate_listing |
| admin_reports | ops | 列出举报 | 真实列表 | 无 | seconds | admin_list_reports |
| admin_agent_health | ops | 代理运行状况 | 真实指标 | 无 | seconds | admin_agent_health |
| admin_escalations | ops | 人工升级列表 | 真实列表 | 无 | seconds | admin_list_escalations |
