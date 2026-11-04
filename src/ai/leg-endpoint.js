// The base URL a free leg is called at (groq-cf leg). Most legs have a fixed one in the registry; Cloudflare Workers AI
// puts the account ID in the path, so the URL is built here from the stored ID, and only if it is a real one: a stored
// value with other characters could change the host or the path the token is sent to, so it is refused before the token
// is read (src/ai/llm.js tryLeg), and again by the host check on the finished URL.
import { AppError, MissingRequirementError } from '../core/errors.js';

// A Cloudflare account ID: 32 characters, lowercase hex.
const ACCOUNT_ID = /^[a-f0-9]{32}$/;

/** The leg's base URL, with its account ID filled in when the registry URL has {account_id}. */
export async function legBaseUrl(provider, secrets) {
  if (!provider.accountIdSecret) return provider.baseUrl;
  const raw = await secrets.get(provider.accountIdSecret);
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) {
    throw new MissingRequirementError(`${provider.name} needs its account ID too`, 'Setup → Secrets: paste the Cloudflare account ID next to the API token.');
  }
  if (!ACCOUNT_ID.test(id)) {
    throw new AppError('egress_blocked', `The ${provider.name} account ID is not valid (it is 32 characters, only the letters a-f and digits), so nothing was sent`,
      { status: 412, hint: 'Setup → Secrets: paste the account ID again (Cloudflare dashboard → Workers AI → Use REST API).' });
  }
  return provider.baseUrl.replace('{account_id}', id);
}
