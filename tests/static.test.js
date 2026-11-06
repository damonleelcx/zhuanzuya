// Static checks that stand in for the WeChat compiler where it isn't available: every page exists, tags balance,
// every event handler is defined, every asset resolves, every backend action called from a page exists.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'miniprogram');
const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const pages = [...app.pages, 'custom-tab-bar/index'];
const stripComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

function checkBalance(file, xml) {
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g;
  let m;
  const body = stripComments(xml).replace(/\{\{[\s\S]*?\}\}/g, 'X');
  while ((m = re.exec(body))) {
    const [, close, tag, , self] = m;
    if (['import', 'include', 'wxs'].includes(tag) && !close && self) continue;
    if (self) continue;
    if (close) {
      const top = stack.pop();
      assert.equal(top, tag, `${file}: </${tag}> closes <${top}>`);
    } else stack.push(tag);
  }
  assert.deepEqual(stack, [], `${file}: unclosed ${stack.join(',')}`);
}

test('app.json pages all exist with their four files', () => {
  for (const p of app.pages) for (const ext of ['.js', '.json', '.wxml', '.wxss']) assert.ok(fs.existsSync(path.join(ROOT, p + ext)), p + ext);
});
test('every .json page config parses', () => {
  for (const p of pages) JSON.parse(read(`${p}.json`));
});
for (const p of pages) {
  test(`${p}: wxml is balanced, handlers exist, assets exist`, () => {
    const wxml = read(`${p}.wxml`);
    const js = read(`${p}.js`);
    checkBalance(p, wxml);
    const clean = stripComments(wxml);
    const handlers = [...clean.matchAll(/\b(?:bind|catch)[:]?[a-z]+="([a-zA-Z_][\w]*)"/g)].map((m) => m[1]);
    for (const h of new Set(handlers)) assert.match(js, new RegExp(`(^|[\\s,{])${h}\\s*(\\(|:|=)|async ${h}\\s*\\(`, 'm'), `${p}: handler ${h} not found`);
    const assets = [...clean.matchAll(/src="(\/assets\/[^"{}]+)"/g)].map((m) => m[1]);
    const dynamic = [...clean.matchAll(/'(\/assets\/[^']+)'/g)].map((m) => m[1]);
    for (const a of [...assets, ...dynamic]) assert.ok(fs.existsSync(path.join(ROOT, a)), `${p}: missing ${a}`);
  });
}
test('every cloud function action called from the mini program is implemented', () => {
  const FN = path.join(ROOT, 'cloudfunctions');
  const actions = {};
  for (const d of fs.readdirSync(FN)) {
    const f = path.join(FN, d, 'index.js');
    if (!fs.existsSync(f)) continue;
    const s = fs.readFileSync(f, 'utf8');
    actions[d] = new Set([...s.matchAll(/case '([\w-]+)'/g), ...s.matchAll(/action === '([\w-]+)'/g), ...s.matchAll(/^\s+(?:async )?([a-zA-Z]+)(?:\(\{|\(e|: async|\(\s*\{)/gm)].map((m) => m[1]));
  }
  const files = [];
  const walk = (dir) => { for (const n of fs.readdirSync(path.join(ROOT, dir))) { const p = path.join(dir, n); if (fs.statSync(path.join(ROOT, p)).isDirectory()) { if (n !== 'cloudfunctions' && n !== 'assets') walk(p); } else if (n.endsWith('.js')) files.push(p); } };
  walk('.');
  const problems = [];
  for (const f of files) {
    if (f.endsWith('payment.js') && f.includes('utils')) continue; // unused legacy module
    const s = read(f);
    for (const m of s.matchAll(/callCloudFunction\(\s*'([\w-]+)'\s*,\s*\{\s*action:\s*'([\w-]+)'/g)) {
      if (m[1] !== 'login' && actions[m[1]] && !actions[m[1]].has(m[2])) problems.push(`${f}: ${m[1]}.${m[2]}`);
      if (!actions[m[1]]) problems.push(`${f}: no function ${m[1]}`);
    }
  }
  assert.deepEqual(problems, []);
});
