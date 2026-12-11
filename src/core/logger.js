// Structured JSON-lines logger with secret redaction. Logs never contain token values.
import fs from 'node:fs';
import path from 'node:path';

const SECRET_KEY = /(token|secret|password|authorization|api[-_]?key|code_verifier|refresh|cookie|client_secret|access_key)/i;
const SECRET_VALUE_PATTERNS = [
  /sk-(ant-)?[A-Za-z0-9_-]{16,}/g, // Anthropic / OpenAI style keys
  /\bya29\.[A-Za-z0-9._-]{20,}/g, // Google OAuth access tokens
  /\b1\/\/[A-Za-z0-9._-]{20,}/g, // Google refresh tokens
  /\b(EAA|IGQV|IGAA)[A-Za-z0-9_-]{20,}/g, // Meta / Instagram tokens
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\d{6,12}:[A-Za-z0-9_-]{30,}/g, // Telegram bot tokens (also inside …/bot<token>/ URLs)
  /AIza[0-9A-Za-z_-]{35}(?![\w-])/g, // Google API keys
  /\bKGAT_[A-Za-z0-9_-]{8,}/g, // Kaggle API tokens
  /(?<=\/share\/|%2Fshare%2F)[A-Za-z0-9_-]+/gi, // temporary share link tokens (/share/<token>, also percent-encoded)
  // A value named like a secret (password=..., KEY: ..., api_key = ...). The value needs a digit and 6+ characters: a sentence such
  // as "No API key: add one in Setup" is not a secret.
  /\b[A-Za-z_]*(?:key|token|secret|password|pass)\s*[=:]\s*(?=[^\s)\]}"',;]*\d)[^\s)\]}"',;]{6,}/gi,
  /\bgithub_pat_\w{20,}/g, // GitHub fine-grained tokens
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, // a raw JWT
  /\b[a-f0-9]{32}\b/g, // a 32-character hex key (the legacy Kaggle key)
];

export function redactString(text) {
  let out = String(text);
  for (const re of SECRET_VALUE_PATTERNS) out = out.replace(re, '[REDACTED]');
  return out;
}

export function redact(value, depth = 0) {
  if (depth > 6) return '[depth]';
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value instanceof Error) return { name: value.name, message: redactString(value.message), code: value.code };
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger({ dir, level = 'info', console: toConsole = true } = {}) {
  const min = LEVELS[level] ?? 20;
  if (dir) fs.mkdirSync(dir, { recursive: true });

  function write(lvl, msg, data) {
    if (LEVELS[lvl] < min) return;
    const entry = { ts: new Date().toISOString(), level: lvl, msg: redactString(msg), ...(data ? { data: redact(data) } : {}) };
    const line = JSON.stringify(entry);
    if (dir) {
      const file = path.join(dir, `app-${entry.ts.slice(0, 10)}.jsonl`);
      try {
        fs.appendFileSync(file, `${line}\n`);
      } catch {
        // Logging must never crash the app; console still receives the entry.
      }
    }
    if (toConsole) {
      const extra = data ? ` ${JSON.stringify(entry.data).slice(0, 300)}` : '';
      const out = `${entry.ts} ${lvl.toUpperCase().padEnd(5)} ${entry.msg}${extra}`;
      if (LEVELS[lvl] >= LEVELS.warn) process.stderr.write(`${out}\n`);
      else process.stdout.write(`${out}\n`);
    }
  }

  return {
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    child(scope) {
      return {
        debug: (m, d) => write('debug', `[${scope}] ${m}`, d),
        info: (m, d) => write('info', `[${scope}] ${m}`, d),
        warn: (m, d) => write('warn', `[${scope}] ${m}`, d),
        error: (m, d) => write('error', `[${scope}] ${m}`, d),
      };
    },
  };
}

export const silentLogger = createLogger({ console: false });
