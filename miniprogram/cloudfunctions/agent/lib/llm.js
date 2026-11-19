// Model access. Optional by design: with no key the agent runs on rules and templates and every feature still works.
// Callers treat a null result as "use the deterministic path", so a model outage never becomes a user-facing failure.
//
// Providers, chosen in this order:
//   hunyuan    HUNYUAN_API_KEY: Tencent Hunyuan (hy4) on TokenHub, OpenAI-compatible. Default for the China copy.
//   forge      FORGE_LLM_API_KEY: OpenAI-compatible chat completions on Alibaba Cloud Model Studio (Beijing).
//   anthropic  ANTHROPIC_API_KEY: Claude through the official SDK.
//   rules      no key: no model calls at all.
// Every provider returns the same normalized shape, so the planner, composer and specialist don't care which one runs.
const https = require('https');
const http = require('http');

const FORGE_BASE = () => (process.env.FORGE_LLM_BASE_URL || 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1').replace(/\/$/, '');
const HUNYUAN_BASE = () => (process.env.HUNYUAN_BASE_URL || 'https://tokenhub.tencentmaas.com/v1').replace(/\/$/, '');
let clientFactory = null; // anthropic test hook
let forgeTransport = null; // OpenAI-compatible test hook (hunyuan and forge): (url, body, headers) => parsed JSON
let cached = null;

function provider() {
  if (process.env.LLM_PROVIDER === 'rules') return 'rules';
  if (clientFactory) return 'anthropic';
  if (process.env.HUNYUAN_API_KEY) return 'hunyuan';
  if (forgeTransport || process.env.FORGE_LLM_API_KEY) return 'forge';
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  return 'rules';
}
const DEFAULT_MODEL = { hunyuan: 'hy4', forge: 'qwen3.7-plus' };
const MODEL = () => process.env.LLM_MODEL || DEFAULT_MODEL[provider()] || 'claude-opus-5-5';
// Both OpenAI-compatible providers share one request path.
const isChatApi = () => provider() === 'hunyuan' || provider() === 'forge';
const enabled = () => provider() !== 'rules';
function setClientFactory(fn) { clientFactory = fn; cached = null; }
function setForgeTransport(fn) { forgeTransport = fn; }

// Price per million tokens, for the budget. Forge plans vary, so they come from env; unknown means 0.
function priceOf(model) {
  const known = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
  if (process.env.LLM_PRICE_IN || process.env.LLM_PRICE_OUT) return [Number(process.env.LLM_PRICE_IN) || 0, Number(process.env.LLM_PRICE_OUT) || 0];
  return known[model] || [0, 0];
}

// ---------- forge: OpenAI-compatible ----------
function postJson(url, body, headers) {
  if (forgeTransport) return forgeTransport(url, body, headers);
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? http : https;
    const data = JSON.stringify(body);
    const req = lib.request(u, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, timeout: 40000 }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        if (res.statusCode >= 400) { const e = new Error(`forge HTTP ${res.statusCode}: ${raw.slice(0, 200)}`); e.status = res.statusCode; return reject(e); }
        try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('forge returned invalid JSON')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('forge request timed out')));
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}
// The agent stores conversations as content blocks (text, tool_use, tool_result). Translate to chat messages here.
function toChatMessages(system, messages) {
  const out = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (typeof m.content === 'string') { out.push({ role: m.role, content: m.content }); continue; }
    if (m.role === 'assistant') {
      const text = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const calls = m.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: typeof b.content === 'string' ? b.content : JSON.stringify(b.content) });
        else if (b.type === 'text') out.push({ role: 'user', content: b.text });
      }
    }
  }
  return out;
}
const STOP = { stop: 'end_turn', tool_calls: 'tool_use', length: 'max_tokens', content_filter: 'refusal' };
function fromChatResponse(j) {
  const choice = (j.choices || [])[0] || {};
  const msg = choice.message || {};
  const content = [];
  if (msg.content) content.push({ type: 'text', text: msg.content });
  for (const c of msg.tool_calls || []) {
    let input = {};
    try { input = JSON.parse(c.function.arguments || '{}'); } catch { input = { __invalid: true }; }
    content.push({ type: 'tool_use', id: c.id, name: c.function.name, input });
  }
  const u = j.usage || {};
  return { content, stop_reason: STOP[choice.finish_reason] || (content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'), usage: { input_tokens: u.prompt_tokens || 0, output_tokens: u.completion_tokens || 0 } };
}
async function forgeCall({ system, messages, tools, json, maxTokens }) {
  const hunyuan = provider() === 'hunyuan';
  const body = { model: MODEL(), max_tokens: maxTokens, messages: toChatMessages(system, messages) };
  // No thinking: these are short rewrites and routing calls. hy4 ignores enable_thinking and only honours
  // reasoning_effort, and with thinking on it spends most of max_tokens reasoning and can return no text.
  if (hunyuan) body.reasoning_effort = 'none'; else body.enable_thinking = false;
  if (json) body.response_format = { type: 'json_object' };
  if (tools?.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
  const base = hunyuan ? HUNYUAN_BASE() : FORGE_BASE();
  const key = hunyuan ? process.env.HUNYUAN_API_KEY : process.env.FORGE_LLM_API_KEY;
  const j = await postJson(`${base}/chat/completions`, body, { Authorization: `Bearer ${key}` });
  return fromChatResponse(j);
}

// ---------- anthropic ----------
function anthropicClient() {
  if (cached) return cached;
  if (clientFactory) { cached = clientFactory(); return cached; }
  const Anthropic = require('@anthropic-ai/sdk').default || require('@anthropic-ai/sdk');
  cached = new Anthropic({ timeout: 25000, maxRetries: 1 });
  return cached;
}
async function anthropicCall({ system, messages, tools, schema, effort, maxTokens }) {
  const body = { model: MODEL(), max_tokens: maxTokens, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages, output_config: { effort } };
  if (schema) body.output_config.format = { type: 'json_schema', schema };
  if (tools?.length) body.tools = tools;
  const fallbacks = (process.env.LLM_FALLBACKS || 'on') === 'on';
  if (fallbacks) { body.fallbacks = 'default'; body.betas = ['server-side-fallback-2026-07-01']; }
  return fallbacks ? anthropicClient().beta.messages.create(body) : anthropicClient().messages.create(body);
}

async function call(params, record) {
  const started = Date.now();
  const res = isChatApi() ? await forgeCall(params) : await anthropicCall(params);
  const u = res.usage || {};
  const [pi, po] = priceOf(MODEL());
  if (record) await record({ provider: provider(), model: MODEL(), inputTokens: u.input_tokens || 0, outputTokens: u.output_tokens || 0, cacheReadTokens: u.cache_read_input_tokens || 0, costUsd: ((u.input_tokens || 0) * pi + (u.output_tokens || 0) * po) / 1e6, latencyMs: Date.now() - started, stopReason: res.stop_reason });
  return res;
}
const textOf = (res) => (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
// Some models wrap JSON in a code fence; take the outermost object.
function parseJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  try { return JSON.parse(t); } catch { /* fall through */ }
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; } }
  return null;
}
function fitsSchema(obj, schema) {
  if (!obj || typeof obj !== 'object') return false;
  for (const k of schema.required || []) if (obj[k] === undefined) return false;
  for (const [k, p] of Object.entries(schema.properties || {})) if (obj[k] !== undefined && p.enum && !p.enum.includes(obj[k])) return false;
  return true;
}

// Structured reply. Returns null on a refusal, a truncated answer, or anything that doesn't fit the schema.
async function structured({ system, user, schema, effort = 'low', maxTokens = 1500 }, record) {
  const isForge = isChatApi();
  const sys = isForge ? `${system}\n\n只输出一个 JSON 对象，符合这个 JSON Schema，不要输出其他内容：\n${JSON.stringify(schema)}` : system;
  const res = await call({ system: sys, messages: [{ role: 'user', content: user }], schema: isForge ? undefined : schema, json: isForge, effort, maxTokens }, record);
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const out = parseJson(textOf(res));
  return fitsSchema(out, schema) ? out : null;
}
// One turn of the specialist's tool loop. The caller keeps the full content array, so history stays append-only.
async function toolTurn({ system, messages, tools }, record) {
  return call({ system, messages, tools, effort: 'medium', maxTokens: 3000 }, record);
}
module.exports = { enabled, provider, structured, toolTurn, textOf, setClientFactory, setForgeTransport, MODEL, toChatMessages, fromChatResponse };
