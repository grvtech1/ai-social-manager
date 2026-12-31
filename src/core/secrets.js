// Secret store. On Windows, values are encrypted with DPAPI (CurrentUser scope) through
// PowerShell, so only this Windows account can decrypt them. Values are never logged,
// never returned by the API, and never included in exports.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './util.js';
import { invalid, AppError } from './errors.js';
import { runPowerShell } from './powershell.js';

export const SECRET_DEFS = Object.freeze({
  anthropic_api_key: { label: 'Anthropic API key', group: 'AI' },
  openai_api_key: { label: 'OpenAI-compatible API key', group: 'AI' },
  gemini_api_key: { label: 'Free Gemini key (Google AI Studio)', hint: 'Free Gemini key from aistudio.google.com — no card needed', group: 'AI' },
  github_models_token: { label: 'Old GitHub Models token', hint: 'GitHub closed GitHub Models. The app does not use this token. You can remove a saved one.', group: 'AI', removeOnly: true },
  openrouter_api_key: { label: 'OpenRouter key (free models only)', hint: 'openrouter.ai → Keys → Create key, no card needed. This app only uses ":free" models ($0); paid model IDs are rejected.', group: 'AI' },
  agentrouter_api_key: { label: 'AgentRouter key (third-party relay)', hint: 'AgentRouter is a third-party relay: data goes through their server. Only for public work: news/idea summary, hooks, title, description, public facts for script draft, B-roll words. Never your feedback, DMs/comments, face/voice or account data.', group: 'AI' },
  // groq-cf leg: two more free AIs, off until he adds them to the order in Setup → AI. Public work only.
  groq_api_key: { label: 'Groq key (Free plan only)', hint: 'console.groq.com → API Keys → Create. Use a Groq account on the Free plan, no card: the app cannot check this for you, and a paid account (Developer plan with a card) can still be billed. It uses only 3 listed models, public work only.', group: 'AI' },
  cloudflare_api_token: { label: 'Cloudflare API token (Workers AI)', hint: 'Cloudflare dashboard → Workers AI → Use REST API → Create a Workers AI API token. Use a Free-plan account without a card: 10,000 Neurons a day, and the app stops at 8,000. A paid account (Workers Paid) can still be billed by Cloudflare. Public work only. Also save the account ID below.', group: 'AI' },
  cloudflare_account_id: { label: 'Cloudflare account ID', hint: 'The 32-character account ID next to the token (only the letters a-f and digits). It is not secret, but it is kept here with the token.', group: 'AI' },
  elevenlabs_api_key: { label: 'ElevenLabs API key', group: 'Voice' },
  deepgram_api_key: { label: 'Deepgram API key (Hinglish captions test)', hint: 'console.deepgram.com → API Keys. $200 free credit, no card. Requests opt out of model training.', group: 'Captions' },
  google_client_id: { label: 'Google OAuth client ID (Desktop app)', group: 'YouTube' },
  google_client_secret: { label: 'Google OAuth client secret', group: 'YouTube' },
  youtube_tokens: { label: 'YouTube OAuth tokens', group: 'YouTube', internal: true },
  meta_app_id: { label: 'Instagram app ID', group: 'Instagram' },
  meta_app_secret: { label: 'Instagram app secret', group: 'Instagram' },
  instagram_tokens: { label: 'Instagram access token', group: 'Instagram', internal: true },
  facebook_app_id: { label: 'Facebook app ID', hint: 'Meta App Dashboard → your app → App settings → Basic → App ID (the number in the dashboard address, not the Instagram app ID)', group: 'Facebook' },
  facebook_app_secret: { label: 'Facebook app secret', hint: 'Same page → App secret → Show. Used only to turn your pasted token into a Page token that does not expire.', group: 'Facebook' },
  facebook_tokens: { label: 'Facebook Page token', group: 'Facebook', internal: true },
  telegram_bot_token: { label: 'Telegram bot token (from @BotFather)', group: 'Phone review' },
  pexels_api_key: { label: 'Pexels API key (free stock video for the clip half)', group: 'Stock clips' },
  youtube_api_key: { label: 'YouTube Data API key (public search & competitor watch)', group: 'Research' },
  openai_images_api_key: { label: 'OpenAI API key for image generation (optional, paid)', group: 'Images' },
  kaggle_api_token: { label: 'Kaggle API token (Kaggle → Settings → API Tokens → Generate New Token)', group: 'Cloud rendering' },
  kaggle_api_token_2: { label: 'Kaggle API token, account 2 (optional)', hint: 'Another Kaggle account whose owner allowed you. Choose its jobs in Operations → Costs → Kaggle accounts.', group: 'Cloud rendering' },
  kaggle_api_token_3: { label: 'Kaggle API token, account 3 (optional)', hint: 'Another Kaggle account whose owner allowed you. Choose its jobs in Operations → Costs → Kaggle accounts.', group: 'Cloud rendering' },
});

/** The secret names for all Kaggle accounts (primary + two optionals). */
export const KAGGLE_SECRET_NAMES = Object.freeze(['kaggle_api_token', 'kaggle_api_token_2', 'kaggle_api_token_3']);

const ENTROPY = 'ai-social-manager/v1';

// The value travels as stdin data to a fixed script: never on the command line, and never
// inside the script text, which Windows may write to the PowerShell event log. PowerShell's own
// error text is replaced with a generic message as well.
async function dpapi(run, op, base64) {
  try {
    return await run(dpapiScript(op), { timeoutMs: 20000, input: base64 });
  } catch (err) {
    // A value this Windows account cannot unlock (another account's, or damaged) or no PowerShell stays that way:
    // saving the key again helps, retrying never does. PowerShell slow or stopped (Windows locking, sleeping or
    // waking) is worth another try. PowerShell's own words still never leave this function.
    const permanent = err?.code === 'powershell_unavailable' || DPAPI_PERMANENT.test(String(err?.message ?? ''));
    throw new AppError('secret_store_failed', 'The Windows secret store (DPAPI) could not process the value', {
      retryable: !permanent,
      hint: permanent ? 'Save this key again in Setup → Secrets.' : 'Windows was busy; the job tries again by itself.',
    });
  }
}

const DPAPI_PERMANENT = /CryptographicException|Key not valid for use|data is invalid/i;

function dpapiScript(op) {
  return [
    'Add-Type -AssemblyName System.Security',
    `$e = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')`,
    '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    `$r = [System.Security.Cryptography.ProtectedData]::${op}($b, $e, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    '[Console]::Out.Write([Convert]::ToBase64String($r))',
  ].join('\n');
}

function keyFileCipher(dir) {
  const keyPath = path.join(dir, '.keyfile');
  if (!fs.existsSync(keyPath)) fs.writeFileSync(keyPath, crypto.randomBytes(32), { mode: 0o600 });
  const key = fs.readFileSync(keyPath);
  return {
    encrypt(plain) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
    },
    decrypt(b64) {
      const buf = Buffer.from(b64, 'base64');
      const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
    },
  };
}

export function createSecretStore({ dir, log, platform = process.platform, run = runPowerShell }) {
  fs.mkdirSync(dir, { recursive: true });
  const cache = new Map();
  const useDpapi = platform === 'win32';
  const fallback = useDpapi ? null : keyFileCipher(dir);
  if (!useDpapi) log?.warn('DPAPI unavailable: secrets use an AES key file in the data folder (less protected).');

  const fileFor = (name) => {
    if (!Object.hasOwn(SECRET_DEFS, String(name))) throw invalid(`Unknown secret "${name}"`);
    return path.join(dir, `${name}.secret.json`);
  };

  async function set(name, value) {
    const file = fileFor(name);
    const text = String(value ?? '');
    if (!text.trim()) throw invalid('Secret value is empty');
    if (text.length > 20000) throw invalid('Secret value is too long');
    let data;
    let scheme;
    if (useDpapi) {
      data = await dpapi(run, 'Protect', Buffer.from(text, 'utf8').toString('base64'));
      scheme = 'dpapi-currentuser';
    } else {
      data = fallback.encrypt(text);
      scheme = 'aes-gcm-keyfile';
    }
    fs.writeFileSync(file, JSON.stringify({ v: 1, scheme, data, updatedAt: nowIso() }), { mode: 0o600 });
    cache.set(name, text);
    log?.info('secret stored', { name });
  }

  async function get(name) {
    if (cache.has(name)) return cache.get(name);
    const file = fileFor(name);
    if (!fs.existsSync(file)) return null;
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    let text;
    if (record.scheme === 'dpapi-currentuser') {
      const b64 = await dpapi(run, 'Unprotect', record.data);
      text = Buffer.from(b64, 'base64').toString('utf8');
    } else {
      text = keyFileCipher(dir).decrypt(record.data);
    }
    cache.set(name, text);
    return text;
  }

  async function getJson(name) {
    const text = await get(name);
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function remove(name) {
    const file = fileFor(name);
    cache.delete(name);
    if (fs.existsSync(file)) fs.rmSync(file);
    log?.info('secret removed', { name });
  }

  function has(name) {
    return fs.existsSync(fileFor(name));
  }

  function list() {
    return Object.entries(SECRET_DEFS).map(([name, def]) => {
      const file = path.join(dir, `${name}.secret.json`);
      let updatedAt = null;
      let scheme = null;
      if (fs.existsSync(file)) {
        try {
          const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
          updatedAt = rec.updatedAt;
          scheme = rec.scheme;
        } catch {
          scheme = 'unreadable';
        }
      }
      return { name, label: def.label, group: def.group, hint: def.hint ?? null, internal: Boolean(def.internal), ...(def.removeOnly ? { removeOnly: true } : {}), configured: Boolean(updatedAt), updatedAt, scheme };
    });
  }

  return { set, get, getJson, setJson: (name, obj) => set(name, JSON.stringify(obj)), remove, has, list };
}
