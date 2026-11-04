// The base URL a free leg is called at (groq-cf leg). Most legs have a fixed one in the registry; Cloudflare Workers AI
// puts the account ID in the path, so the URL is built here from the stored ID, and only if it is a real one: a stored
// value with other characters could change the host or the path the token is sent to, so it is refused before the token
// is read (src/ai/llm.js tryLeg), and again by the host check on the finished URL. A bad ID is a setup problem of that one
// leg (code leg_setup_invalid), not a privacy block: a compare marks only that leg as failed.
import { AppError, MissingRequirementError, invalid } from '../core/errors.js';

// A Cloudflare account ID: 32 characters, lowercase hex.
const ACCOUNT_ID = /^[a-f0-9]{32}$/;

const BAD_ID = 'The Cloudflare account ID must be 32 characters: only the letters a-f and the digits 0-9';
const BAD_ID_HINT = 'Setup → Secrets: paste the account ID again (Cloudflare dashboard → Workers AI → Use REST API).';

/** The leg's base URL, with its account ID filled in when the registry URL has {account_id}. */
export async function legBaseUrl(provider, secrets) {
  if (!provider.accountIdSecret) return provider.baseUrl;
  const raw = await secrets.get(provider.accountIdSecret);
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) {
    throw new MissingRequirementError(`${provider.name} needs its account ID too`, 'Setup → Secrets: paste the Cloudflare account ID next to the API token.');
  }
  if (!ACCOUNT_ID.test(id)) {
    throw new AppError('leg_setup_invalid', `${BAD_ID}, so nothing was sent to ${provider.name}`, { status: 412, hint: BAD_ID_HINT });
  }
  return provider.baseUrl.replace('{account_id}', id);
}

/**
 * Whether saving `value` for the Secrets slot `name` changes what is stored. Compared in memory only: nothing about the old value is kept.
 * A slot with nothing stored counts as changed; one that cannot be read counts as NOT changed (fail closed: no budget reset).
 */
export async function secretWillChange(secrets, name, value) {
  if (!secrets.has(name)) return true;
  try {
    return (await secrets.get(name)) !== value;
  } catch {
    return false;
  }
}

/** The account ID inside a finished base URL (to hide it in error text); null for a leg without one. */
export function legAccountId(provider, baseUrl) {
  if (!provider.accountIdSecret) return null;
  const [before, after] = provider.baseUrl.split('{account_id}');
  return baseUrl.startsWith(before) && baseUrl.endsWith(after) ? baseUrl.slice(before.length, baseUrl.length - after.length) : null;
}

/**
 * A value typed into Setup → Secrets, as it is stored: the Cloudflare account ID is checked here, with the same rule, so a
 * wrong paste is refused when saved (422, simple English) and a pasted space or newline is dropped. Other slots pass as typed.
 */
export function cleanLegSecret(name, value) {
  if (name !== 'cloudflare_account_id') return value;
  const id = String(value ?? '').trim();
  if (!ACCOUNT_ID.test(id)) throw invalid(`${BAD_ID} (copy it from the Cloudflare dashboard).`);
  return id;
}
