// Model access. Optional by design: with no API key the agent runs on rules and templates and every feature still works.
// Callers treat a null result as "use the deterministic path", so a model outage never becomes a user-facing failure.
const MODEL = () => process.env.LLM_MODEL || 'claude-opus-5-5';
const PRICES = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
let clientFactory = null;
let cached = null;

function setClientFactory(fn) { clientFactory = fn; cached = null; }
function enabled() {
  if (clientFactory) return true;
  return (process.env.LLM_PROVIDER || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'rules')) === 'anthropic' && !!process.env.ANTHROPIC_API_KEY;
}
function client() {
  if (cached) return cached;
  if (clientFactory) { cached = clientFactory(); return cached; }
  const Anthropic = require('@anthropic-ai/sdk').default || require('@anthropic-ai/sdk');
  cached = new Anthropic({ timeout: 25000, maxRetries: 1 });
  return cached;
}
async function call(params, record) {
  const started = Date.now();
  const model = MODEL();
  const body = { model, ...params };
  const fallbacks = (process.env.LLM_FALLBACKS || 'on') === 'on';
  if (fallbacks) { body.fallbacks = 'default'; body.betas = ['server-side-fallback-2026-07-01']; }
  const res = await (fallbacks ? client().beta.messages.create(body) : client().messages.create(body));
  const u = res.usage || {};
  const [pi, po] = PRICES[model] || PRICES['claude-opus-5-5'];
  const cost = ((u.input_tokens || 0) * pi + (u.output_tokens || 0) * po) / 1e6;
  if (record) await record({ model, inputTokens: u.input_tokens || 0, outputTokens: u.output_tokens || 0, cacheReadTokens: u.cache_read_input_tokens || 0, costUsd: cost, latencyMs: Date.now() - started, stopReason: res.stop_reason });
  return res;
}
const textOf = (res) => (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
const json = (schema) => ({ format: { type: 'json_schema', schema } });

// Structured reply. Returns null on a refusal or an unparseable answer.
async function structured({ system, user, schema, effort = 'low', maxTokens = 2000 }, record) {
  const res = await call({
    max_tokens: maxTokens,
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: user }],
    output_config: { effort, ...json(schema) },
  }, record);
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  try { return JSON.parse(textOf(res)); } catch { return null; }
}
// One turn of the specialist's tool loop. The whole content array is kept by the caller, so history stays append-only.
async function toolTurn({ system, messages, tools }, record) {
  return call({ max_tokens: 4000, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages, tools, output_config: { effort: 'medium' } }, record);
}
module.exports = { enabled, structured, toolTurn, textOf, setClientFactory, MODEL };
