const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ENV_PATH = path.join(__dirname, '..', '.env');

/**
 * Lightweight .env loader so `node server.js` reads configuration automatically.
 */
function loadEnvFile(envPath = DEFAULT_ENV_PATH) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

/**
 * Updates or appends key=value pairs in `.env` and updates `process.env`.
 */
function saveEnvUpdates(updates, envPath = DEFAULT_ENV_PATH) {
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const handled = new Set();

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      handled.add(key);
      const val = String(updates[key] ?? '').replace(/[\r\n]/g, '');
      process.env[key] = val;
      return `${key}=${val}`;
    }
    return line;
  });

  for (const [key, rawVal] of Object.entries(updates)) {
    if (!handled.has(key)) {
      const val = String(rawVal ?? '').replace(/[\r\n]/g, '');
      process.env[key] = val;
      updatedLines.push(`${key}=${val}`);
    }
  }

  fs.writeFileSync(envPath, updatedLines.join('\n'), 'utf8');
}

module.exports = { loadEnvFile, saveEnvUpdates };
