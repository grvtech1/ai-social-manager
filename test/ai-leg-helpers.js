// Shared fakes for the free-leg tests: a routed fetch that records every request, and a secrets stub.
// No network: an unexpected URL throws.
export const KEYS = Object.freeze({
  openai_api_key: 'sk-primary-0000000000000000',
  gemini_api_key: 'AIzaGEMINI000000000000000000000',
  openrouter_api_key: 'sk-or-v1-openrouter00000000000000000000',
  agentrouter_api_key: 'sk-agentrouter0000000000000000000000',
  groq_api_key: 'gsk_GROQtestkey0000000000000000000000000000',
  cloudflare_api_token: 'cfT0kenTEST0000000000000000000000000000',
  cloudflare_account_id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
});

export const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export const ok = (model = 'answered-model', content = '{"title":"ok"}') => () =>
  json(200, { model, choices: [{ message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 3 } });
export const busy = () => json(503, { error: { message: 'model overloaded' } });
export const noCredit = () => json(429, { error: { message: 'quota exceeded', type: 'insufficient_quota', code: 'insufficient_quota' } });

/** routes: [[urlSubstring, responder]]; every request is kept as { url, host, auth, body }. */
export function routedFetch(routes) {
  const requests = [];
  const fn = async (url, opts = {}) => {
    const u = String(url);
    requests.push({ url: u, host: new URL(u).hostname, auth: opts.headers?.Authorization ?? null, body: opts.body ? JSON.parse(opts.body) : null });
    for (const [pattern, respond] of routes) if (u.includes(pattern)) return respond();
    throw new Error(`Unexpected fetch URL: ${u}`);
  };
  fn.requests = requests;
  return fn;
}

export function fakeSecrets(names) {
  const read = [];
  return {
    read,
    has: (name) => names.includes(name),
    async get(name) { read.push(name); return names.includes(name) ? KEYS[name] : null; },
  };
}
