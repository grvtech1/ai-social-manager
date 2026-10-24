// H1: ElevenLabs account credits — cached for 10 minutes, never throws to the caller.
// The API key is read from the secret store; it is never logged, returned by the API, or
// included in exports. The result is cached only for real (production) fetch calls;
// injected fetchImpl calls (tests) always hit the mock directly.

let creditsCache = null;
let creditsCacheAt = 0;
const CREDITS_CACHE_MS = 10 * 60_000;

/**
 * Fetch the creator's ElevenLabs character usage and limit.
 * Returns { used, limit, left, resetsAt } or null when there is no key or the call fails.
 * resetsAt is an ISO string (from next_character_count_reset_unix) or null.
 * Cached 10 minutes for production calls (fetchImpl = null uses globalThis.fetch + cache).
 */
export async function elevenlabsCredits(secrets, { fetchImpl = null } = {}) {
  const fn = fetchImpl ?? fetch;
  // Only cache real production calls so injected test implementations always get fresh results.
  const useCache = fetchImpl == null;

  if (useCache && creditsCache !== null && Date.now() - creditsCacheAt < CREDITS_CACHE_MS) {
    return creditsCache;
  }

  let key;
  try {
    key = await secrets.get('elevenlabs_api_key');
  } catch {
    return null;
  }
  if (!key) return null;

  try {
    const res = await fn('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': key },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const result = {
      used: data.character_count,
      limit: data.character_limit,
      left: data.character_limit - data.character_count,
      resetsAt: data.next_character_count_reset_unix != null
        ? new Date(data.next_character_count_reset_unix * 1000).toISOString()
        : null,
    };
    if (useCache) {
      creditsCache = result;
      creditsCacheAt = Date.now();
    }
    return result;
  } catch {
    return null;
  }
}
