// Writes docs/agent-catalog.md from the code, so the list of intents, tools and skills can't drift from what runs.
const fs = require('fs');
const path = require('path');
require('./fake-cloud');
const LIB = path.join(__dirname, '..', 'miniprogram', 'cloudfunctions', 'agent', 'lib');
const { SKILLS, INTENTS, AGENTS } = require(path.join(LIB, 'skills'));
const { TOOLS } = require(path.join(LIB, 'tools'));

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`)].join('\n');
const DOMAINS = { seeker: '找房人', lister: '转租人', advisor: '问答', account: '账号', chat: '闲聊', safety: '安全边界', admin: '管理员' };
const CONFIRM = { user: '用户确认', admin: '管理员确认' };

const toolsOf = (skill) => (SKILLS[skill]?.steps || []).map((s) => s.tool).join('、') || (SKILLS[skill]?.kind === 'specialist' ? '模型按需调用' : '无');
let md = `# 转租鸭代理目录\n\n> 由 \`tests/gen-catalog.js\` 从代码生成，请勿手改。重新生成：\`cd tests && npm run catalog\`\n\n统计：${Object.keys(INTENTS).length} 个意图，${TOOLS.length} 个工具，${Object.keys(SKILLS).length} 个技能，${Object.keys(AGENTS).length} 个代理角色。\n`;

md += '\n## 代理角色\n\n每个角色只能做自己合同里的事，工具权限由运行时强制检查。\n\n';
md += table(['角色', '职责', '输入', '输出', '限制'], Object.entries(AGENTS).map(([k, a]) => [k, a.role, a.input, a.output, a.limits]));

md += '\n\n## 意图\n';
for (const [d, label] of Object.entries(DOMAINS)) {
  md += `\n### ${label}\n\n`;
  md += table(['意图', '说明', '技能', '用到的工具'], Object.entries(INTENTS).filter(([, v]) => v.domain === d).map(([k, v]) => [k, v.desc, v.skill, toolsOf(v.skill)]));
  md += '\n';
}
md += '\n## 工具\n\n';
md += table(['工具', '说明', '读/写', '确认', '风险', '可调用的角色'], TOOLS.map((t) => [t.name, t.desc, t.effect === 'write' ? '写' : '读', CONFIRM[t.confirm] || '自动', t.risk || '', t.agents.join('、')]));

md += '\n\n## 技能\n\n每个技能是一张固定的任务图：工具步骤 → 独立核对 → 撰写 → 审查 → 发送 → 记忆。\n\n';
md += table(['技能', '角色', '目标', '成功标准', '可接受的失败', '预计时长', '工具步骤'], Object.entries(SKILLS).map(([k, s]) => [k, s.agent, s.objective?.goal, s.objective?.success, s.objective?.failure, s.objective?.duration, (s.steps || []).map((x) => x.tool).join(' → ') || (s.kind === 'specialist' ? '模型工具循环' : '无')]));
md += '\n';
fs.mkdirSync(path.join(__dirname, '..', 'docs'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'docs', 'agent-catalog.md'), md);
console.log(`intents ${Object.keys(INTENTS).length}, tools ${TOOLS.length}, skills ${Object.keys(SKILLS).length}, agents ${Object.keys(AGENTS).length}`);
