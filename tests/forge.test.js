// Forge (OpenAI-compatible) provider, tested offline with a fake endpoint.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { store, user, listing, chat } = require('./helpers');
const llm = require('../miniprogram/cloudfunctions/agent/lib/llm');

const saved = { FORGE_LLM_API_KEY: process.env.FORGE_LLM_API_KEY, HUNYUAN_API_KEY: process.env.HUNYUAN_API_KEY };
beforeEach(async () => { store.reset(); process.env.FORGE_LLM_API_KEY = 'test-key'; delete process.env.HUNYUAN_API_KEY; llm.setClientFactory(null); await user('lister'); await user('seeker'); await listing('lister'); });
after(() => { llm.setForgeTransport(null); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
const reply = (content, extra = {}) => ({ choices: [{ message: { content, ...extra }, finish_reason: extra.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 30 } });

test('content blocks translate to chat messages and back, including tool calls', () => {
  const msgs = llm.toChatMessages('sys', [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: [{ type: 'text', text: '查一下' }, { type: 'tool_use', id: 't1', name: 'search_houses', input: { city: '上海' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"total":1}' }] },
  ]);
  assert.deepEqual(msgs.map((m) => m.role), ['system', 'user', 'assistant', 'tool']);
  assert.equal(msgs[2].tool_calls[0].function.arguments, '{"city":"上海"}');
  assert.equal(msgs[3].tool_call_id, 't1');
  const back = llm.fromChatResponse(reply(null, { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_house', arguments: '{"houseId":"x"}' } }] }));
  assert.equal(back.stop_reason, 'tool_use');
  assert.deepEqual(back.content[0], { type: 'tool_use', id: 'c1', name: 'get_house', input: { houseId: 'x' } });
});
test('the agent uses Forge for wording, sends JSON mode and the key, and records usage', async () => {
  const seen = [];
  llm.setForgeTransport(async (url, body, headers) => { seen.push({ url, body, headers }); return reply('```json\n{"text":"找到1套，看看合不合适鸭。","expression":"happy"}\n```'); });
  const c = await chat('seeker');
  const r = await c.say('上海的房');
  assert.equal(r.text, '找到1套，看看合不合适鸭。');
  assert.match(seen[0].url, /\/chat\/completions$/);
  assert.equal(seen[0].headers.Authorization, 'Bearer test-key');
  assert.equal(seen[0].body.model, 'qwen3.7-plus');
  assert.deepEqual(seen[0].body.response_format, { type: 'json_object' });
  assert.equal(store.rows('agent_llm_calls')[0].provider, 'forge');
});
test('a Forge reply that breaks the rules still falls back to the verified template', async () => {
  llm.setForgeTransport(async () => reply('{"text":"联系13900000011，保证退押金","expression":"happy"}'));
  const c = await chat('seeker');
  const r = await c.say('上海的房');
  assert.match(r.text, /找到1套/);
});
test('an off-schema or failing Forge response never reaches the user', async () => {
  for (const t of [async () => reply('not json at all'), async () => reply('{"text":"ok","expression":"furious"}'), async () => { throw new Error('forge HTTP 503'); }]) {
    store.reset(); await user('lister'); await user('seeker'); await listing('lister');
    llm.setForgeTransport(t);
    const c = await chat('seeker');
    const r = await c.say('上海的房');
    assert.match(r.text, /找到1套/);
    assert.equal(r.status, 'completed');
  }
});
test('the specialist tool loop works over Forge tool calls', async () => {
  let n = 0;
  llm.setForgeTransport(async (url, body) => {
    if (body.response_format && body.messages[0].content.includes('意图分类器')) return reply('{"intent":"open_question","confidence":0.9}');
    if (body.tools) {
      n++;
      if (n === 1) return reply(null, { tool_calls: [{ id: 'k1', type: 'function', function: { name: 'search_houses', arguments: '{"city":"上海"}' } }] });
      assert.equal(body.messages.at(-1).role, 'tool');
      return reply('上海有1套张江两室，可以先看看。');
    }
    return reply('{"text":"上海有1套张江两室，可以先看看。","expression":"happy"}');
  });
  const c = await chat('seeker');
  const r = await c.say('给我一些建议吧');
  assert.equal(n, 2);
  assert.match(r.text, /张江两室/);
});

// Hunyuan (the China copy's model): same request path, TokenHub host, its own key, thinking off.
test('with a Hunyuan key the agent calls hy4 on TokenHub with that key, thinking off', async () => {
  process.env.HUNYUAN_API_KEY = 'hy-key';
  try {
    const seen = [];
    llm.setForgeTransport(async (url, body, headers) => { seen.push({ url, body, headers }); return reply('{"text":"找到1套，看看合不合适鸭。","expression":"happy"}'); });
    assert.equal(llm.provider(), 'hunyuan');
    const c = await chat('seeker');
    const r = await c.say('上海的房');
    assert.equal(r.text, '找到1套，看看合不合适鸭。');
    assert.equal(seen[0].url, 'https://tokenhub.tencentmaas.com/v1/chat/completions');
    assert.equal(seen[0].headers.Authorization, 'Bearer hy-key');
    assert.equal(seen[0].body.model, 'hy4');
    assert.equal(seen[0].body.reasoning_effort, 'none');
    assert.equal(seen[0].body.enable_thinking, undefined);
    assert.deepEqual(seen[0].body.response_format, { type: 'json_object' });
    assert.equal(store.rows('agent_llm_calls')[0].provider, 'hunyuan');
    assert.equal(store.rows('agent_llm_calls')[0].model, 'hy4');
  } finally { delete process.env.HUNYUAN_API_KEY; }
});
test('Hunyuan wins over Forge, and rules mode still wins over both', () => {
  process.env.HUNYUAN_API_KEY = 'hy-key';
  try {
    assert.equal(llm.provider(), 'hunyuan');
    process.env.LLM_PROVIDER = 'rules';
    assert.equal(llm.provider(), 'rules');
  } finally { delete process.env.HUNYUAN_API_KEY; delete process.env.LLM_PROVIDER; }
});
