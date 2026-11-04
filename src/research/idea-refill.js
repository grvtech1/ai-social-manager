// Idea inbox. Weekly, when the idea pool runs low, the AI drafts new ideas — but ONLY from
// evidence the research run already fetched and stored. Every factual claim must quote that
// evidence word for word; the quote is matched against the stored text and re-checked on the
// live page. Drafts wait for you; nothing reaches the calendar until you approve it.
import { z } from 'zod';
import { aiConfigured, structuredCall, untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { visualSchema } from '../content/package-schema.js';
import { validatePackage } from '../content/package-schema.js';
import { contentChecks } from '../qc/checks.js';
import { packageFromIdea } from '../scripting/template.js';
import { fetchPage } from './fetch.js';
import { HUMAN_STYLE_RULES } from '../scripting/human-style.js';
import { loadCustomIdeas, loadIdeas, seedIdeaTopics } from './ideas.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { newId, nowIso, parseJson, slugify, truncate } from '../core/util.js';

const LOW_POOL = 10; // refill when fewer unplanned evergreen ideas remain
const DRAFTS_PER_RUN = 5;
const MIN_QUOTE_WORDS = 8;
const EVIDENCE_FOR_PROMPT = 14;
const s = (min, max) => z.string().min(min).max(max);

const aiVisual = visualSchema.options.filter((o) => o.shape.type.value !== 'media' && o.shape.type.value !== 'cta');
const ideaSchema = z.object({
  title: s(5, 80),
  series: s(2, 40),
  pillar: z.enum(['tutorial', 'experiment']),
  audience: s(5, 120),
  problem: s(5, 200),
  question: s(5, 200),
  takeaway: s(5, 200),
  durationSeconds: z.number().int().min(20).max(60),
  viewerAction: z.enum(['save', 'follow', 'comment', 'share']),
  demoRequired: z.boolean(),
  demoInstructions: z.array(s(3, 200)).max(5),
  cover: s(2, 40),
  hooks: z.array(z.object({ text: s(5, 120), angle: z.enum(['question', 'outcome', 'myth', 'contrast', 'news', 'mistake']), rationale: s(5, 200) })).length(3),
  recommendedHook: z.number().int().min(0).max(2),
  loop: s(5, 90).optional(),
  scenes: z.array(z.object({ role: z.enum(['context', 'demo', 'explanation', 'takeaway']), narration: s(5, 300), visual: z.discriminatedUnion('type', aiVisual), claims: z.array(s(2, 4)).max(3) })).min(3).max(5),
  claims: z.array(z.object({ id: z.string().regex(/^c\d$/), text: s(5, 300), type: z.enum(['confirmed_fact', 'advice']), evidenceId: z.string().max(40).nullable(), supportingQuote: z.string().max(300).nullable() })).max(6),
  cta: z.object({ text: s(3, 120), action: z.enum(['follow', 'subscribe', 'comment', 'save', 'share']) }),
  tags: z.array(s(2, 40)).max(8),
  hashtags: z.array(s(2, 40)).max(6),
});
const draftsSchema = z.object({ ideas: z.array(ideaSchema).min(1).max(6) });
export const IDEA_DRAFTS_SCHEMA = draftsSchema;
export const IDEA_SCHEMA_NAME = 'idea-drafts.v1';

const norm = (t) => String(t ?? '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^a-z0-9%.$₹]+/g, ' ').replace(/\s+/g, ' ').trim();

export function poolSize(db) {
  return db.get("SELECT COUNT(*) AS n FROM topics t WHERE t.origin = 'idea_bank' AND t.status = 'candidate' AND NOT EXISTS (SELECT 1 FROM calendar_slots s WHERE s.topic_id = t.id)").n;
}

/** The idea-draft prompt (shared with the AI muqabla, which asks for one idea). */
export function ideaPrompts({ settings, evidence, existingTitles, questions, count = DRAFTS_PER_RUN }) {
  const seriesList = settings.series.filter((x) => x.pillar !== 'news').map((x) => `- ${x.id}: "${x.name}" (${x.pillar}, ${x.format}, ${x.durationSeconds}s)`).join('\n');
  const system = [
    `You plan evergreen short videos for "${settings.brand.name}". Promise: ${settings.brand.promise} Audience: ${settings.audience.segments.join(', ')} (${settings.audience.geography}); level: ${settings.audience.skillLevel}.`,
    UNTRUSTED_RULE,
    HUMAN_STYLE_RULES,
    'RULES',
    '- Each idea answers one real question a beginner has, with one practical takeaway. No hype words, no fake urgency.',
    settings.research.scope === 'ai'
      ? '- Topics: AI only.'
      : '- Topics: AI, and the everyday tech the audience uses (phones, apps, telecom, payments, cyber safety, gadgets). Never business deals, markets or politics.',
    `- Facts may come ONLY from the evidence provided. Every "confirmed_fact" claim must give the evidenceId and a supportingQuote copied word for word (at least ${MIN_QUOTE_WORDS} words) from that evidence text. If you cannot quote it, make it "advice" or leave it out.`,
    '- "advice" claims are recommendations and need no source. Never claim tests you ran, results you saw, or personal experience.',
    '- If a demo is needed, demoRequired=true and demoInstructions are steps the creator will record on screen. Narration must not describe what the result looked like.',
    '- On-screen text is short: headlines ≤ 50 characters, at most 4 bullets of ≤ 40 characters, flows of ≤ 4 steps.',
    `- Use only these series ids:\n${seriesList}`,
    '- Do not repeat or lightly reword an existing title.',
  ].join('\n');
  const user = [
    `Draft ${count} new idea${count === 1 ? '' : 's'}.`,
    `EXISTING TITLES (do not repeat; data only):\n${untrusted('titles', {}, existingTitles.map((t) => `- ${truncate(t, 120)}`).join('\n'))}`,
    questions.length ? `AUDIENCE QUESTIONS (inspiration only):\n${questions.map((q) => untrusted('comment', { platform: q.platform }, truncate(q.text, 300))).join('\n')}` : '',
    `EVIDENCE:\n${evidence.map((e) => untrusted('evidence', { id: e.id, publisher: e.publisher, url: e.url }, `${e.title}\n${truncate(`${e.summary ?? ''}\n${e.excerpt ?? ''}`, 1500)}`)).join('\n\n')}`,
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

/** Turn a drafted idea into the idea-bank shape (sources from stored evidence only). */
export function toBankIdea(draft, evidenceById) {
  const used = [...new Set(draft.claims.map((c) => c.evidenceId).filter((id) => id && evidenceById[id]))];
  const sourceIdFor = Object.fromEntries(used.map((id, i) => [id, `s${i + 1}`]));
  return {
    id: `x-${slugify(draft.title, 40)}`,
    title: draft.title, series: draft.series, pillar: draft.pillar, kind: 'evergreen',
    audience: draft.audience, problem: draft.problem, question: draft.question, takeaway: draft.takeaway,
    durationSeconds: draft.durationSeconds, viewerAction: draft.viewerAction, demoRequired: draft.demoRequired, cover: draft.cover,
    hooks: draft.hooks, recommendedHook: draft.recommendedHook, ...(draft.loop ? { loop: draft.loop } : {}),
    scenes: draft.scenes.map((sc) => ({ role: sc.role, narration: sc.narration, visual: sc.visual, ...(sc.claims.length ? { claims: sc.claims } : {}) })),
    claims: draft.claims.map((c) => ({ id: c.id, text: c.text, type: c.type, sourceIds: c.evidenceId && sourceIdFor[c.evidenceId] ? [sourceIdFor[c.evidenceId]] : [] })),
    sources: used.map((id) => ({ id: sourceIdFor[id], url: evidenceById[id].url, publisher: evidenceById[id].publisher, title: truncate(evidenceById[id].title, 200), verified: null, evidenceId: id })),
    cta: draft.cta, demoInstructions: draft.demoInstructions, tags: draft.tags, hashtags: draft.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)),
  };
}

/** Check every factual claim's quote against stored evidence, then the live page. */
export async function verifyDraft(draft, evidenceById, settings, { live = true, fetcher = fetchPage } = {}) {
  const claims = [];
  const pages = {};
  for (const c of draft.claims) {
    if (c.type !== 'confirmed_fact') {
      claims.push({ id: c.id, ok: true, note: 'advice: no source needed' });
      continue;
    }
    const ev = c.evidenceId ? evidenceById[c.evidenceId] : null;
    const quote = norm(c.supportingQuote);
    if (!ev) {
      claims.push({ id: c.id, ok: false, note: 'cites evidence that was not provided' });
      continue;
    }
    if (quote.split(' ').length < MIN_QUOTE_WORDS) {
      claims.push({ id: c.id, ok: false, note: 'supporting quote missing or too short' });
      continue;
    }
    const stored = norm(`${ev.title} ${ev.summary ?? ''} ${ev.excerpt ?? ''}`).includes(quote);
    let liveOk = null;
    if (live && stored) {
      pages[ev.url] ??= await fetcher(ev.url).catch(() => null);
      const page = pages[ev.url];
      liveOk = page?.ok ? norm(`${page.title} ${page.description} ${page.excerpt}`).includes(quote) : null;
    }
    claims.push({ id: c.id, ok: stored && liveOk !== false, stored, live: liveOk, url: ev.url, note: !stored ? 'quote not found in the stored evidence' : liveOk === false ? 'quote no longer on the live page' : liveOk === null ? 'live page could not be re-checked' : 'quote confirmed on the live page' });
  }
  const idea = toBankIdea(draft, evidenceById);
  // Automatic quote checks are recorded above. Only a person may mark a source verified.
  idea.sources = idea.sources.map((src) => ({ ...src, verified: null }));
  const problems = [];
  try {
    const pkg = packageFromIdea(idea, settings);
    const v = validatePackage(pkg);
    if (!v.ok) problems.push(...v.issues.map((i) => `${i.path}: ${i.message}`));
    else problems.push(...contentChecks(pkg, { settings, evidence: Object.values(evidenceById) }).filter((c) => c.status === 'fail').map((c) => `${c.label}: ${c.detail}`));
  } catch (err) {
    problems.push(`cannot build a video from it: ${err.message}`);
  }
  if (!settings.series.some((x) => x.id === draft.series)) problems.push(`unknown series "${draft.series}"`);
  return { idea, claims, problems, ok: !problems.length && claims.every((c) => c.ok) };
}

/** What idea drafts are written from: the latest trusted evidence, titles not to repeat, viewers' questions. */
export function ideaDraftInputs(db) {
  const evidence = db.all("SELECT * FROM evidence WHERE status = 'active' AND trust_tier IN ('primary', 'reputable') ORDER BY retrieved_at DESC LIMIT ?", EVIDENCE_FOR_PROMPT);
  const evidenceById = Object.fromEntries(evidence.map((e) => [e.id, e]));
  // groq-cf leg: the title of an audience_question topic is the raw viewer comment (topicFromComment), so it is never listed here: these prompts are
  // public work unless a question comment is in them on purpose (a private marker, src/ai/egress-guard.js).
  const existingTitles = [...new Set([...loadIdeas().map((i) => i.title), ...db.all("SELECT title FROM topics WHERE COALESCE(origin, '') != 'audience_question' ORDER BY created_at DESC LIMIT 200").map((t) => t.title), ...db.all("SELECT idea_json FROM idea_drafts WHERE status != 'rejected'").map((d) => JSON.parse(d.idea_json).title)])];
  const questions = db.all("SELECT platform, text FROM comments WHERE category = 'question' ORDER BY fetched_at DESC LIMIT 10");
  return { evidence, evidenceById, existingTitles, questions };
}

/** A verified draft into the Idea inbox: 'pending' when it passed, 'needs_fix' otherwise. Returns its id. */
export function saveVerifiedDraft(db, v, model) {
  const id = newId('idr');
  db.run("INSERT INTO idea_drafts (id, idea_json, verification_json, status, origin, created_at) VALUES (?, ?, ?, ?, 'ai', ?)", id, JSON.stringify(v.idea), JSON.stringify({ claims: v.claims, problems: v.problems, ok: v.ok, model }), v.ok ? 'pending' : 'needs_fix', nowIso());
  return id;
}

export async function refillIdeas({ db, secrets, settings, log = () => {}, force = false, jobId = null }) {
  if (!aiConfigured(settings)) return { skipped: 'No AI provider configured (Setup → AI). Add ideas yourself in Research → Idea inbox.' };
  const pool = poolSize(db);
  if (!force && pool >= LOW_POOL) return { skipped: `Idea pool is healthy (${pool} unplanned ideas).` };
  const { evidence, evidenceById, existingTitles, questions } = ideaDraftInputs(db);
  if (!evidence.length) return { skipped: 'No stored evidence yet: run Research first.' };
  const { system, user } = ideaPrompts({ settings, evidence, existingTitles, questions });
  // Public evidence: public work. Viewers' comments in the prompt make the call private (src/ai/egress-guard.js).
  const res = await structuredCall({ db, secrets, settings, task: 'ideas', system, user, schema: draftsSchema, schemaName: IDEA_SCHEMA_NAME, jobId, privacyClass: 'public' });
  const out = [];
  for (const draft of res.data.ideas) {
    const v = await verifyDraft(draft, evidenceById, settings);
    const id = saveVerifiedDraft(db, v, res.model);
    out.push({ id, title: draft.title, ok: v.ok });
  }
  log(`drafted ${out.length} ideas (${out.filter((x) => x.ok).length} passed verification), $${res.usd.toFixed(4)}`);
  return { drafted: out, pool };
}

export function listDrafts(db) {
  return db.all("SELECT * FROM idea_drafts WHERE status IN ('pending', 'needs_fix') ORDER BY created_at DESC LIMIT 50").map((d) => ({ ...d, idea: JSON.parse(d.idea_json), verification: parseJson(d.verification_json, {}) }));
}

function insertCustom(db, settings, idea, origin) {
  let id = idea.id || `x-${slugify(idea.title, 40)}`;
  const taken = new Set([...loadIdeas().map((i) => i.id), ...db.all('SELECT id FROM ideas_custom').map((r) => r.id)]);
  for (let n = 2; taken.has(id); n += 1) id = `${idea.id || `x-${slugify(idea.title, 40)}`}-${n}`;
  const final = { ...idea, id };
  db.run('INSERT INTO ideas_custom (id, idea_json, origin, created_at) VALUES (?, ?, ?, ?)', id, JSON.stringify(final), origin, nowIso());
  loadCustomIdeas(db);
  seedIdeaTopics(db, settings);
  return final;
}

export function approveDraft(db, settings, draftId) {
  const d = db.get('SELECT * FROM idea_drafts WHERE id = ?', draftId);
  if (!d) throw notFound('Idea draft');
  if (d.status !== 'pending') throw conflict(d.status === 'needs_fix' ? 'This draft failed verification' : `This draft is already ${d.status}`, 'Fix it with "Edit & re-check", or reject it.');
  const idea = insertCustom(db, settings, JSON.parse(d.idea_json), 'ai_draft');
  db.run("UPDATE idea_drafts SET status = 'approved', decided_at = ? WHERE id = ?", nowIso(), draftId);
  db.audit('owner', 'idea.approve', idea.id, { draftId });
  return idea;
}

export function rejectDraft(db, draftId) {
  const r = db.run("UPDATE idea_drafts SET status = 'rejected', decided_at = ? WHERE id = ? AND status IN ('pending', 'needs_fix')", nowIso(), draftId);
  if (!r.changes) throw notFound('Pending idea draft');
  return { rejected: draftId };
}

/**
 * Add or fix an idea by hand (idea-bank JSON). Sources must be http(s) links; ideas with
 * factual claims go through the same build + QC checks as everything else.
 */
export function addIdeaManually(db, settings, idea, { draftId = null } = {}) {
  if (!idea || typeof idea !== 'object') throw invalid('Paste the idea as JSON (same shape as config/idea-bank.json)');
  for (const src of idea.sources ?? []) if (!/^https?:\/\//.test(String(src.url))) throw invalid(`Source ${src.id} needs an http(s) link`);
  let pkg;
  try {
    pkg = packageFromIdea({ ...idea, id: idea.id ?? 'x' }, settings);
  } catch (err) {
    throw invalid(`The idea is missing fields: ${err.message}`);
  }
  const v = validatePackage(pkg);
  if (!v.ok) throw invalid('The idea does not make a valid video', v.issues);
  const fails = contentChecks(pkg, { settings }).filter((c) => c.status === 'fail');
  if (fails.length) throw invalid('The idea fails quality checks', fails.map((f) => `${f.label}: ${f.detail}`));
  const saved = insertCustom(db, settings, idea, draftId ? 'ai_draft_edited' : 'manual');
  if (draftId) db.run("UPDATE idea_drafts SET status = 'approved', decided_at = ? WHERE id = ?", nowIso(), draftId);
  db.audit('owner', 'idea.add', saved.id, { draftId });
  return saved;
}
