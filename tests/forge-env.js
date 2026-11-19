// Loads model keys from a local .env into process.env for tests, demos and the smoke check.
// Keys are read, never printed, and never written anywhere in this repository.
const fs = require('fs');
const DEFAULT = 'C:\\Users\\damon\\Downloads\\agents\\.env';
function read(file) { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''; }

function loadForgeEnv(file = process.env.FORGE_ENV_FILE || DEFAULT) {
  for (const line of read(file).split(/\r?\n/)) {
    const m = line.match(/^\s*(FORGE_LLM_(?:API_KEY|BASE_URL))\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return !!process.env.FORGE_LLM_API_KEY;
}

// HUNYUAN_API_KEY=... if present; otherwise the TokenHub key (sk-...) written after a "hunyuan" heading.
function loadHunyuanEnv(file = process.env.FORGE_ENV_FILE || DEFAULT) {
  if (process.env.HUNYUAN_API_KEY) return true;
  const text = read(file);
  const line = text.match(/^\s*HUNYUAN_API_KEY\s*=\s*["']?([^"'\s]+)/m);
  const loose = text.slice(Math.max(0, text.search(/hunyuan/i))).match(/\bsk-[A-Za-z0-9]{20,}/);
  const key = line?.[1] || (text.search(/hunyuan/i) >= 0 ? loose?.[0] : null);
  if (key) process.env.HUNYUAN_API_KEY = key;
  return !!key;
}
module.exports = { loadForgeEnv, loadHunyuanEnv };
