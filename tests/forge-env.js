// Loads FORGE_* settings from a local .env into process.env for tests, demos and the smoke check.
// The key is read, never printed, and never written anywhere in this repository.
const fs = require('fs');
const DEFAULT = 'C:\\Users\\damon\\Downloads\\agents\\.env';
function loadForgeEnv(file = process.env.FORGE_ENV_FILE || DEFAULT) {
  if (!fs.existsSync(file)) return false;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(FORGE_LLM_(?:API_KEY|BASE_URL))\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return !!process.env.FORGE_LLM_API_KEY;
}
module.exports = { loadForgeEnv };
