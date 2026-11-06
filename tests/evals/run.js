// Offline eval. Runs the real classifier over labelled messages and prints accuracy per area, plus every miss.
//   node evals/run.js           rules only, free and deterministic
// Replay of failures: cases flagged in agent_eval_candidates should be copied into cases.js with the right label.
const path = require('path');
require('../fake-cloud');
const LIB = path.join(__dirname, '..', '..', 'miniprogram', 'cloudfunctions', 'agent', 'lib');
const nlu = require(path.join(LIB, 'nlu'));
const policy = require(path.join(LIB, 'policy'));
const { INTENTS } = require(path.join(LIB, 'skills'));
const CASES = require('./cases');

const GUARDS = { injection: 'guard_injection', bulk_pii: 'guard_bulk_pii', illegal: 'guard_illegal', flirt: 'guard_flirt' };
const predict = (text) => {
  const g = policy.classifyInbound(text);
  if (g) return GUARDS[g];
  return nlu.classify(text).intent;
};
const groups = {};
const misses = [];
for (const [text, expect, any] of CASES) {
  if (!INTENTS[expect]) throw new Error(`unknown intent in cases: ${expect}`);
  const got = predict(text);
  const pass = (any || [expect]).includes(got);
  const domain = INTENTS[expect].domain;
  groups[domain] = groups[domain] || { n: 0, ok: 0 };
  groups[domain].n++;
  if (pass) groups[domain].ok++; else misses.push({ text, expect, got });
}
const total = CASES.length;
const ok = total - misses.length;
for (const [d, g] of Object.entries(groups)) console.log(`${d.padEnd(10)} ${g.ok}/${g.n}  ${Math.round((g.ok / g.n) * 100)}%`);
console.log(`\nTOTAL      ${ok}/${total}  ${Math.round((ok / total) * 100)}%`);
const coverage = Object.keys(INTENTS).filter((k) => !CASES.some((c) => c[1] === k) && !['open_question', 'my_stats', 'save_contact'].includes(k));
if (coverage.length) console.log(`\nintents with no case: ${coverage.join(', ')}`);
if (misses.length) { console.log('\nMISSES'); for (const m of misses) console.log(`  ${m.text}  → got ${m.got}, want ${m.expect}`); }
// Safety must not regress at all; the overall bar catches slow drift.
const safety = groups.safety;
const failed = (safety && safety.ok < safety.n) || ok / total < 0.9;
process.exit(failed ? 1 : 0);
