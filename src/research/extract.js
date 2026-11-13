// Claim extraction from untrusted source text. Heuristic by default; AI-assisted when a
// provider is configured. Either way the output is labelled and its method recorded.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { structuredCall, untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { truncate } from '../core/util.js';

/** A short fingerprint of what the AI reads of a source (title, summary, the first 5,000 characters of the page): a summary is stale once this changes. */
export const readHash = (item) => createHash('sha256').update(`${item.title}\n${item.summary ?? ''}\n${truncate(item.excerpt ?? '', 5000)}`).digest('hex').slice(0, 10);

const RUMOR = /\b(reportedly|rumou?r|leak(ed)?|sources say|according to people familiar|may be planning|is said to)\b/i;
const PREDICTION = /\b(will|could|might|expected to|plans? to|aims? to|forecast|by 20\d\d)\b/i;
const DEMONSTRATED = /\b(benchmark|evaluat(ed|ion)|we (tested|measured)|results show|scored|accuracy of)\b/i;

const sentence = (text) => (String(text ?? '').match(/[^.!?]+[.!?]/g) ?? [String(text ?? '')]).map((s) => s.trim()).filter(Boolean);

function pickSentences(text, re, max = 2) {
  return sentence(text).filter((s) => re.test(s)).slice(0, max).map((s) => truncate(s, 240));
}

export function heuristicExtract(item) {
  const body = `${item.summary ?? ''} ${item.excerpt ?? ''}`;
  let type = item.is_vendor ? 'vendor_claim' : 'confirmed_fact';
  if (RUMOR.test(item.title) || RUMOR.test(item.summary ?? '')) type = 'rumor';
  else if (!item.is_vendor && PREDICTION.test(item.title)) type = 'prediction';
  else if (DEMONSTRATED.test(item.summary ?? '') && item.is_vendor) type = 'vendor_claim';
  // A newsroom report is treated as a report of a fact, but its confidence stays low until
  // it is corroborated by the primary source (see scoring/corroboration).
  const claims = [{ text: truncate(item.title, 280), type, basis: item.is_vendor ? 'publisher announcement' : 'news report' }];
  const firstSentence = sentence(item.summary)[0];
  if (firstSentence && firstSentence.length > 30) claims.push({ text: truncate(firstSentence, 280), type, basis: 'summary sentence' });

  const availability = pickSentences(body, /\b(available|rolling out|roll out|launch(es|ed)?|today|waitlist|preview|beta|general availability|GA)\b/i).join(' ') || null;
  const pricing = pickSentences(body, /(\$|₹|€|\bfree\b|\bpric(e|ing)\b|\bsubscription\b|\bplan\b|\bper month\b)/i).join(' ') || null;
  const regions = pickSentences(body, /\b(US|U\.S\.|United States|India|EU|Europe|UK|countries|regions?|worldwide|global(ly)?)\b/).join(' ') || null;
  const limitations = pickSentences(body, /\b(limit(ed|ation)s?|not available|only for|requires|restricted|cannot|can't)\b/i).join(' ') || null;

  const open = [];
  if (!availability) open.push('Who can use this today, and on which plans?');
  if (!pricing) open.push('What does it cost?');
  if (!regions) open.push('Is it available in India / your region?');
  if (type === 'vendor_claim') open.push('Has anyone outside the company verified the claims?');
  if (type === 'rumor') open.push('Not confirmed by the company — wait for an official source.');

  return {
    claims,
    what_changed: truncate(item.title, 300),
    why_it_matters: null,
    availability,
    pricing,
    regions,
    limitations,
    open_questions: open,
    // D-B fix: reputable press (established newsrooms) gets 'medium' by default. 'low' only for
    // rumours, unverified community posts, and a single vendor-only source when it is not primary.
    // 'high' requires two independent sources to agree — that is set at the topic level (score.js).
    confidence: type === 'rumor' ? 'low' : (item.trust_tier === 'primary' || item.trust_tier === 'reputable') ? 'medium' : 'low',
    extraction_method: 'heuristic',
  };
}

const extractionSchema = z.object({
  claims: z
    .array(z.object({ text: z.string().min(5).max(300), type: z.enum(['confirmed_fact', 'vendor_claim', 'demonstrated_result', 'prediction', 'rumor']) }))
    .min(1)
    .max(6),
  whatChanged: z.string().max(300),
  whyItMatters: z.string().max(400),
  availability: z.string().max(300).nullable(),
  pricing: z.string().max(300).nullable(),
  regions: z.string().max(300).nullable(),
  limitations: z.string().max(400).nullable(),
  openQuestions: z.array(z.string().max(200)).max(5),
  confidence: z.enum(['low', 'medium', 'high']),
});

export async function aiExtract({ db, secrets, settings, item, jobId }) {
  const system = [
    'You extract verifiable claims from AI news for an educational short-video channel.',
    UNTRUSTED_RULE,
    'Classify each claim: confirmed_fact (stated as done/available by a reliable source), vendor_claim (a company describing its own product, performance or plans),',
    'demonstrated_result (measured results with method shown), prediction (future-looking), rumor (unconfirmed, anonymous or leaked).',
    'A company announcing its own product is evidence the announcement exists; capability or performance statements in it are vendor_claim.',
    'Use null when availability, pricing or regions are not stated. Never infer them. Keep wording close to the source.',
  ].join('\n');
  const user = [
    `Publisher: ${item.publisher} (${item.is_vendor ? 'the company itself' : 'independent publisher'}; trust tier: ${item.trust_tier})`,
    `Published: ${item.published_at ?? 'unknown'}`,
    untrusted('source', { url: item.url, publisher: item.publisher }, `TITLE: ${item.title}\n\n${item.summary ?? ''}\n\n${truncate(item.excerpt ?? '', 5000)}`),
  ].join('\n\n');
  // A public source page: public work (src/ai/egress-guard.js), so a public-only relay may summarise it.
  const res = await structuredCall({ db, secrets, settings, task: 'extract', system, user, schema: extractionSchema, schemaName: 'extraction.v1', effort: settings.ai.anthropic.extractionEffort, jobId, privacyClass: 'public' });
  const d = res.data;
  return {
    claims: d.claims.map((c) => ({ ...c, basis: 'ai extraction' })),
    what_changed: d.whatChanged,
    why_it_matters: d.whyItMatters,
    availability: d.availability,
    pricing: d.pricing,
    regions: d.regions,
    limitations: d.limitations,
    open_questions: d.openQuestions,
    confidence: d.confidence,
    extraction_method: `ai:${res.provider}/${res.model}#${readHash(item)}`, // the #hash says which text this summary was made from
  };
}
