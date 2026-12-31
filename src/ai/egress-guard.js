// What may leave this PC for which AI: a privacy class per call, and each provider's own host.
//
// Privacy classes (his rule, 25 Oct): AgentRouter is a third-party relay, so it may only get PUBLIC work — news and
// idea research summaries, hooks / titles / descriptions, script drafts from public facts, B-roll terms. Never his
// feedback text, secrets, face/voice data, private DMs/comments, or account data.
//   - A call is 'public' only when all three hold: its call site passes privacyClass 'public', its task is in
//     PUBLIC_TASKS, and its prompt carries no private marker. Anything else is 'private' (fail closed): a new call
//     site that says nothing can never reach a public-only provider.
//   - Feedback text never goes to any AI at all (src/learning/ledger.js); a prompt wrapped as feedback is refused.
// Hosts: each provider's key goes only to that provider's own https host (src/ai/provider-registry.js).
import { AppError } from '../core/errors.js';
import { PROVIDERS, isClosedAiUrl } from './provider-registry.js';

export const PRIVACY = Object.freeze({ PUBLIC: 'public', PRIVATE: 'private' });

/** Tasks whose prompts are built from public facts only (the task names structuredCall callers pass). */
export const PUBLIC_TASKS = Object.freeze(['extract', 'ideas', 'script', 'imagepost']);

// Private data the app wraps with llm.untrusted(): viewers' comments/DMs, his chat requests, his takes, feedback.
const PRIVATE_TAG = /<untrusted_(comment|request|attempt|feedback|dm|message|reply|transcript)[\s>]/i;
// His own typed requests, which prompts carry as plain text.
const OWNER_TEXT = /\b(EDITOR REQUEST|OWNER REQUEST)\b/;
const FEEDBACK_TAG = /<untrusted_feedback[\s>]/i;
// groq-cf leg: a topic made from a viewer's comment (src/community/comments.js topicFromComment, origin audience_question) carries that
// comment in its title and problem, and src/scripting/generate.js wraps it as <untrusted_topic origin="audience_question">: private work.
const AUDIENCE_TOPIC = /<untrusted_topic\b[^>]*\borigin="audience_question"/i;

const blocked = (message, hint = null) => new AppError('egress_blocked', message, { status: 412, hint });

function hasPrivateMarker(...texts) {
  return texts.some((t) => typeof t === 'string' && (PRIVATE_TAG.test(t) || OWNER_TEXT.test(t) || AUDIENCE_TOPIC.test(t)));
}

/** 'public' or 'private' for one AI call. */
export function resolvePrivacyClass({ task, privacyClass, system, user }) {
  if (privacyClass !== PRIVACY.PUBLIC) return PRIVACY.PRIVATE;
  if (!PUBLIC_TASKS.includes(task)) return PRIVACY.PRIVATE;
  if (hasPrivateMarker(system, user)) return PRIVACY.PRIVATE;
  return PRIVACY.PUBLIC;
}

export function providerAllows(provider, privacyClass) {
  if (!provider) return false;
  if (provider.privacy === 'any') return privacyClass === PRIVACY.PUBLIC || privacyClass === PRIVACY.PRIVATE;
  return provider.privacy === 'public_only' && privacyClass === PRIVACY.PUBLIC;
}

export function assertProviderAllowed(provider, privacyClass) {
  if (providerAllows(provider, privacyClass)) return;
  throw blocked(
    `${provider?.label ?? 'This provider'} only gets public work, and this AI call is ${privacyClass === PRIVACY.PUBLIC ? 'public' : 'private'}: it was not sent there`,
    // groq-cf leg: the hint names the provider that was refused (it said "AgentRouter" for every one)
    `${provider?.name ?? 'This provider'}: public tasks only (news/idea summary, hooks, title, description, script from public facts, B-roll words).`,
  );
}

function hostOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The request goes to this provider's own host, over https; anything else is refused before the key is read. */
export function assertProviderHost(provider, url) {
  const host = hostOf(url);
  if (provider?.host && host === provider.host) return;
  throw blocked(`The ${provider?.label ?? 'AI'} key is sent only to ${provider?.host ?? 'its own host'} over https; this request was not sent`);
}

// AgentRouter's own announcements (agentrouter.org/api/status, 25 Oct) name a second domain with the same API.
// groq-cf leg: only relays are listed. Groq and Cloudflare are public-only as free LEGS, but api.groq.com is already on the
// dashboard's main-AI allow-list (src/core/local-tools.js): a main AI he set to Groq himself keeps working as before.
const PUBLIC_ONLY_HOSTS = Object.freeze([...PROVIDERS.filter((p) => p.privacy !== 'any' && p.relay).map((p) => p.host), 'ps.air-outer.com']);

/** An address of an AI that is closed (GitHub Models): nothing is sent there. */
export function assertAiNotClosed(baseUrl) {
  if (isClosedAiUrl(baseUrl)) throw blocked('GitHub closed GitHub Models, so nothing was sent to it', 'Settings → AI: choose another main AI.');
}

/** The main AI gets every task, private ones too: it may never be a closed AI or a public-only relay. */
export function assertMainAiHost(baseUrl) {
  assertAiNotClosed(baseUrl);
  let host = null;
  try { host = new URL(baseUrl).hostname.toLowerCase(); } catch { return; }
  if (PUBLIC_ONLY_HOSTS.includes(host)) {
    throw blocked(`${host} is a public-only relay, so it cannot be the main AI (the main AI also gets private work)`,
      'Settings → AI: pick it per task for public work instead.');
  }
}

export function assertNoFeedbackText(system, user) {
  if ([system, user].some((t) => typeof t === 'string' && FEEDBACK_TAG.test(t))) {
    throw blocked('Feedback text never goes to an AI, so this call was not made');
  }
}
