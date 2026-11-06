// Shared knowledge: curated markdown, retrieved with character-bigram overlap (works for Chinese without a tokenizer).
const TEXT = require('./knowledge-text');
const bigrams = (s) => {
  const t = String(s).toLowerCase().replace(/[\s，。！？、,.!?：:；;（）()《》“”"']/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
};
function load() {
  const docs = [];
  for (const block of TEXT.split(/^# /m).filter((b) => b.trim())) {
    const [title, ...rest] = block.split(/\r?\n/);
    const kwLine = rest.find((l) => l.startsWith('keywords:')) || '';
    const body = rest.filter((l) => !l.startsWith('keywords:')).join('\n').trim();
    const keywords = kwLine.replace('keywords:', '').trim().split(/\s+/).filter(Boolean);
    docs.push({ id: title.trim(), title: title.trim(), keywords, body, grams: bigrams(`${title} ${keywords.join(' ')}`) });
  }
  return docs;
}
const DOCS = load();
const STOP = bigrams('怎么办什么吗呢可以应该要注意一下请问帮我告诉');
/** Returns the best matching passages, or nothing, so a reply can say "I don't know" rather than guess. */
function search(query, limit = 3) {
  const q = bigrams(query);
  const scored = DOCS.map((d) => {
    let score = 0;
    for (const g of q) if (d.grams.has(g) && !STOP.has(g)) score += 1;
    for (const k of d.keywords) if (String(query).includes(k)) score += k.length >= 2 ? 2 : 1;
    return { d, score };
  }).filter((x) => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, limit);
  return scored.map(({ d, score }) => ({ id: d.id, title: d.title, body: d.body, score }));
}
module.exports = { search, DOCS };
