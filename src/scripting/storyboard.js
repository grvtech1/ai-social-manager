// The storyboard (AI Edit plan, stage 2): before he records, every point of the script gets what
// the screen shows while he says it, from a fixed catalog — his face, the real source page with
// the proving lines highlighted, a quote card, or a motion card (a big value, the rules, a
// timeline, an access map, the closing question). The AI chooses (the free Gemini; Argon when his
// key lists it, see src/ai/edit-ai.js); every choice is checked here against the script and the
// sources, and a point whose choice fails a check gets the rule-based one instead. Nothing on screen
// may be a fact that his narration or the sources' saved text do not already hold, nor a private
// person's details. Pixels are the engine's job; src/content/storyboard-job.js applies this.
import { z } from 'zod';
import { untrusted, UNTRUSTED_RULE } from '../ai/llm.js';
import { cueWords, MOTION_ICONS, motionSchema, motionTexts, PAGE_STAMP_KINDS, STORY_KINDS } from '../content/package-schema.js';
import { normToken, tokensOf } from '../media/page-text.js';
import { quoteFits, saysWordForWord, sourceText } from '../research/source-words.js';
import { privateDetail } from '../core/pii.js';
import { truncate } from '../core/util.js';
import { claimProof, datesIn, numbersIn } from './fact-proof.js';
import { WORDS_PER_SECOND } from './fb-cut.js';

export { STORY_KINDS };
const MOTION_KINDS = new Set(['big', 'rules', 'timeline', 'access', 'end']);

// A point shorter than this keeps his face: a change of screen needs time to be seen (plan: ≥ 1.2 s).
export const MIN_SCENE_SECONDS = 1.5;
export const LINE_WORDS = Object.freeze({ min: 3, max: 25 });
export const QUOTE_MAX = 200;
// A quote card stands alone on screen: it carries most of its sentence (a fragment can invert it).
export const QUOTE_SHARE = 0.6;
const MAX_LINES = 3;
const SOURCE_TEXT_MAX = 2500;
const WHY_MAX = 160;

// What the AI answers. Lenient on purpose: each point is checked on its own below, so one bad
// point falls back to the rules instead of failing the whole plan.
const storyAiSchema = z.object({
  scenes: z.array(z.object({
    sceneId: z.string().max(40),
    kind: z.enum(STORY_KINDS),
    show: z.enum(['half', 'full']).optional(),
    why: z.string().max(400).optional(),
    sourceId: z.string().max(8).optional(),
    lines: z.array(z.object({ text: z.string().max(600), word: z.string().max(60).optional() })).max(6).optional(),
    stamp: z.object({ text: z.string().max(60), kind: z.enum(PAGE_STAMP_KINDS) }).optional(),
    typing: z.string().max(600).optional(),
    click: z.string().max(80).optional(),
    quote: z.string().max(600).optional(),
    motion: z.record(z.string(), z.unknown()).optional(),
  })).min(1).max(12),
});

const sameDate = (a, b) => a.day === b.day && a.month === b.month && (a.year === null || b.year === null || a.year === b.year);

/** The figures and dates in `texts` that `allowed` (his narration and the point's sources) does not hold. */
export function unsupportedFacts(texts, allowed) {
  const nums = new Set(numbersIn(allowed).map((n) => n.digits));
  const dates = datesIn(allowed);
  const out = texts.flatMap((t) => [
    ...numbersIn(t).filter((n) => !nums.has(n.digits)).map((n) => n.text),
    ...datesIn(t).filter((d) => !dates.some((x) => sameDate(x, d))).map((d) => d.text),
  ]);
  return [...new Set(out)];
}

/** A copy of a motion card without the words he does not say (a part then comes in on its own time). */
function onlySaidWords(m, said) {
  const keep = (w) => (w && said(w) ? w : undefined);
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  return strip({
    ...m,
    word: keep(m.word),
    ...(m.items ? { items: m.items.map((it) => strip({ ...it, word: keep(it.word), tagWord: keep(it.tagWord), hotWord: keep(it.hotWord) })) } : {}),
    ...(m.events ? { events: m.events.map((e) => strip({ ...e, word: keep(e.word) })) } : {}),
    ...(m.gap ? { gap: strip({ ...m.gap, word: keep(m.gap.word) }) } : {}),
    ...(m.warn ? { warn: strip({ ...m.warn, word: keep(m.warn.word) }) } : {}),
  });
}

/** What each point stands on: its length, its claims and their proof, the text its facts may come from. */
export function pointContexts(pkg, evidenceById) {
  const proof = claimProof(pkg, evidenceById);
  const textOf = (sid) => sourceText(evidenceById[pkg.sources.find((s) => s.id === sid)?.evidenceId]);
  return pkg.scenes.map((scene, index) => {
    const claims = pkg.claims.filter((c) => scene.claimIds.includes(c.id));
    const sourceIds = [...new Set(claims.flatMap((c) => c.sourceIds))];
    const spoken = new Set(cueWords(scene.narration).split(' ').filter(Boolean));
    return {
      scene,
      index,
      last: index === pkg.scenes.length - 1,
      seconds: scene.narration.split(/\s+/).filter(Boolean).length / WORDS_PER_SECOND,
      claims,
      proofs: proof.filter((p) => scene.claimIds.includes(p.claimId)),
      sourceIds,
      allowed: [scene.narration, ...claims.map((c) => c.text), ...sourceIds.map(textOf)].join('\n'),
      said: (w) => {
        const toks = w ? cueWords(w).split(' ').filter(Boolean) : [];
        return toks.length > 0 && toks.every((t) => spoken.has(t));
      },
    };
  });
}

const face = (ctx, why, by = 'rules') => ({ sceneId: ctx.scene.id, kind: 'face', show: null, why, by, notes: [] });
const spokenWord = (ctx, word) => (word && ctx.said(word) ? { word: word.trim() } : {});

/** A point that plays his own recording (his media, a screen recording he added): left as it is. */
export const ownFootage = (scene) => scene.visual?.type === 'media' || scene.broll?.kind === 'recording';

/**
 * One of the script's sources with saved text, or why not. `opens`: the page will be opened in a
 * browser, so its link must be on the publisher's own site (research marks links it cannot trust).
 */
function scriptSource(pkg, evidenceById, sourceId, { opens = false } = {}) {
  const source = pkg.sources.find((s) => s.id === sourceId);
  if (!source?.evidenceId || (opens && !source.url)) return { issue: 'it must be one of the script\'s sources' };
  if (opens && source.linkTrusted === false) return { issue: `${source.publisher}'s link is not on its own site, so it is not opened` };
  const text = sourceText(evidenceById[source.evidenceId]);
  return text ? { source, text } : { issue: `no saved text for ${source.publisher}: its words cannot be checked` };
}

/** A page: lines to highlight word for word, a stamp in words he or the source uses, typing the source quotes. */
function checkPage(raw, ctx, opts, base, issues) {
  const src = scriptSource(opts.pkg, opts.evidenceById, raw.sourceId, { opens: true });
  if (src.issue) return { ok: false, issues: [...issues, src.issue] };
  const notes = [];
  const marks = [];
  for (const line of (raw.lines ?? []).slice(0, MAX_LINES)) {
    const text = String(line.text ?? '').replace(/\s+/g, ' ').trim();
    const n = tokensOf(text).length;
    if (n < LINE_WORDS.min || n > LINE_WORDS.max) notes.push(`"${truncate(text, 50)}" is ${n} words: a highlight is ${LINE_WORDS.min}–${LINE_WORDS.max}`);
    else if (!saysWordForWord(src.text, text)) notes.push(`"${truncate(text, 50)}" is not in ${src.source.publisher}'s text word for word`);
    else marks.push({ text: truncate(text, 300), ...spokenWord(ctx, line.word) });
  }
  if (!marks.length) return { ok: false, issues: [...issues, `no line of ${src.source.publisher} to highlight`] };
  // A stamp is a few words beside a real publisher's page: only words he says or the source uses.
  const known = new Set([...tokensOf(ctx.scene.narration), ...tokensOf(src.text)]);
  const stampText = String(raw.stamp?.text ?? '').trim();
  const stampOk = stampText.length <= 28 && tokensOf(stampText).length > 0 && tokensOf(stampText).every((t) => known.has(t)) && !unsupportedFacts([stampText], ctx.allowed).length;
  if (stampText && !stampOk) notes.push(`the stamp "${truncate(stampText, 28)}" is left out: a stamp uses only words you say or the source uses`);
  const typing = String(raw.typing ?? '').replace(/\s+/g, ' ').trim();
  const typed = typing.length >= 2 && typing.length <= 400 && saysWordForWord(src.text, typing) && !privateDetail(typing);
  if (typing && !typed) notes.push('the typing is left out: it is not what the source quotes, or it holds private details');
  const click = String(raw.click ?? '').trim().slice(0, 60);
  if (issues.length) return { ok: false, issues };
  const page = { sourceId: src.source.id, marks, stamps: stampOk ? [{ text: stampText, kind: raw.stamp.kind }] : [], ...(typed ? { type: { text: typing } } : {}), ...(click ? { click: { text: click } } : {}) };
  return { ok: true, choice: { ...base, page, notes } };
}

/** A quote card: most of one sentence of a source, word for word, with no private details. */
function checkQuote(raw, ctx, opts, base, issues) {
  const src = scriptSource(opts.pkg, opts.evidenceById, raw.sourceId);
  if (src.issue) return { ok: false, issues: [...issues, src.issue] };
  const text = String(raw.quote ?? raw.lines?.[0]?.text ?? '').replace(/\s+/g, ' ').trim();
  const fits = quoteFits(src.text, text, { minShare: QUOTE_SHARE });
  if (!text || text.length > QUOTE_MAX) issues.push(`a quote is 1–${QUOTE_MAX} letters`);
  else if (!fits.ok) issues.push(`the quote does not stand alone: ${fits.reason}`);
  else if (privateDetail(text)) issues.push(`the quote holds a ${privateDetail(text)}`);
  if (issues.length) return { ok: false, issues };
  const parsed = motionSchema.safeParse({ type: 'quote', text, sourceId: src.source.id, ...spokenWord(ctx, raw.lines?.[0]?.word) });
  return parsed.success ? { ok: true, choice: { ...base, motion: parsed.data, notes: [] } } : { ok: false, issues: [`the quote card is not valid: ${parsed.error.issues[0].message}`] };
}

/** A motion card as the schema says: only words he says, only facts the sources hold, its source named by the app. */
function checkMotion(raw, ctx, opts, base, issues) {
  const kind = raw.kind;
  if (!MOTION_KINDS.has(kind)) return { ok: false, issues: [...issues, `"${kind}" is not a motion card`] };
  const parsed = motionSchema.safeParse({ ...(raw.motion ?? {}), type: kind });
  if (!parsed.success) return { ok: false, issues: [...issues, `the ${kind} card is not valid: ${parsed.error.issues.slice(0, 2).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`] };
  // The chip under a card names its source; the AI does not write it (the app does, from sourceId).
  const { chip: _chip, ...card } = parsed.data;
  const motion = onlySaidWords(card, ctx.said);
  const extra = unsupportedFacts(motionTexts(motion), ctx.allowed);
  if (extra.length) issues.push(`it shows ${extra.join(', ')}, which his narration and the sources do not say`);
  const pii = motionTexts(motion).map(privateDetail).find(Boolean);
  if (pii) issues.push(`it shows a ${pii}`);
  if (motion.sourceId && !opts.pkg.sources.some((s) => s.id === motion.sourceId)) issues.push('its source is not in the script');
  return issues.length ? { ok: false, issues } : { ok: true, choice: { ...base, motion, notes: [] } };
}

/**
 * One point's choice, checked: { ok: true, choice } or { ok: false, issues }. The choice is what the
 * storyboard job applies: { sceneId, kind, show, why, page?, motion?, notes }.
 */
export function checkChoice(raw, ctx, opts) {
  const kind = raw.kind;
  const why = truncate(String(raw.why ?? '').replace(/\s+/g, ' ').trim(), WHY_MAX) || null;
  if (!STORY_KINDS.includes(kind)) return { ok: false, issues: [`"${kind}" is not in the catalog`] };
  if (kind === 'face') return { ok: true, choice: face(ctx, why ?? 'Your face carries this point.', raw.by) };
  const issues = [];
  if (ctx.index === 0 || ctx.scene.role === 'hook') issues.push('the hook opens on your face');
  if (ctx.seconds < MIN_SCENE_SECONDS) issues.push(`a ${ctx.seconds.toFixed(1)} s point is too short to change the screen`);
  if (kind === 'end' && !ctx.last) issues.push('the closing question card is for the last point');
  const base = { sceneId: ctx.scene.id, kind, show: raw.show === 'full' ? 'full' : 'half', why: why ?? `${kind} for this point`, by: raw.by ?? 'ai' };
  if (kind === 'page') return checkPage(raw, ctx, opts, base, issues);
  if (kind === 'quote') return checkQuote(raw, ctx, opts, base, issues);
  return checkMotion(raw, ctx, opts, base, issues);
}

/** The part of a source sentence to highlight: all of it when short, else 18 words around its first fact. */
export function highlightLine(sentence, found = []) {
  const words = String(sentence ?? '').split(/\s+/).filter(Boolean);
  if (words.length < LINE_WORDS.min) return null;
  if (words.length <= LINE_WORDS.max) return words.join(' ');
  const factToks = new Set(found.flatMap((f) => tokensOf(f)));
  const at = Math.max(0, words.findIndex((w) => factToks.has(normToken(w))));
  const start = Math.max(0, Math.min(at - 8, words.length - 18));
  return words.slice(start, start + 18).join(' ');
}

/**
 * The rule-based choice for a point (the AI is down, or its choice failed a check): the hook, the
 * closing ask and short points keep his face; a point whose fact is quoted by a source shows that
 * source's page with the line highlighted (a quote card of it when the page cannot be opened); a
 * single sourced figure becomes a big value; else his face.
 */
export function ruleChoice(ctx, opts) {
  if (ctx.index === 0 || ctx.scene.role === 'hook') return face(ctx, 'The hook: your face first.');
  if (ctx.last && ctx.scene.role === 'cta') return face(ctx, 'The closing ask: your face.');
  if (ctx.seconds < MIN_SCENE_SECONDS) return face(ctx, 'A short point: your face.');
  for (const p of ctx.proofs.filter((x) => x.quote && x.sourceId)) {
    const line = highlightLine(p.quote, p.found);
    if (!line) continue;
    const publisher = opts.pkg.sources.find((s) => s.id === p.sourceId)?.publisher ?? 'The source';
    const page = checkChoice({ kind: 'page', by: 'rules', sourceId: p.sourceId, lines: [{ text: line }], why: `${publisher} says it: the line is highlighted as you say it.` }, ctx, opts);
    if (page.ok) return page.choice;
    const quote = checkChoice({ kind: 'quote', by: 'rules', sourceId: p.sourceId, quote: line, why: `${publisher} says it, word for word.` }, ctx, opts);
    if (quote.ok) return quote.choice;
  }
  const figures = numbersIn(ctx.scene.narration).filter((n) => n.text.length <= 24 && !unsupportedFacts([n.text], ctx.allowed.replace(ctx.scene.narration, '')).length);
  if (figures.length === 1) {
    const c = checkChoice({ kind: 'big', by: 'rules', show: 'half', motion: { value: figures[0].text }, why: `One sourced figure, said big: ${figures[0].text}.` }, ctx, opts);
    if (c.ok) return c.choice;
  }
  return face(ctx, 'Your words carry this point.');
}

const SHAPES = [
  'big: {"value":"≤24 letters","kicker":"≤40","sub":"≤80","word":"…"}',
  'rules: {"title":"≤40","items":[{"text":"≤40","word":"…","missing":false,"tag":"≤24 (only on the missing one)","tagWord":"…"}] (2–5)}',
  'timeline: {"events":[{"date":"≤16","what":"≤40","word":"…"}] (2–4, in order),"gap":{"from":0,"to":1,"text":"≤20"} (optional)}',
  `access: {"title":"≤40","items":[{"label":"≤16","icon":"one of ${MOTION_ICONS.join('|')}","word":"…","hot":false}] (2–6),"warn":{"text":"≤30","word":"…"} (optional)}`,
  'end: {"question":"≤90, one *word* may be starred","cta":"≤40","word":"…"}',
];

/** The storyboard prompt: the catalog and its rules, then the points and the sources (untrusted). */
export function storyPrompts({ settings, pkg, contexts, evidenceById, preferences = [] }) {
  const system = [
    `You plan the storyboard of a short vertical video (YouTube Shorts, Instagram and Facebook Reels) for "${settings.brand.name}". The creator records himself talking to the camera. For each point of his script you choose what the screen shows while he says it, from a FIXED catalog. You never change what he says and you never add a fact: every number, date, name and quote on screen is already in his narration or copied word for word from the numbered sources.`,
    UNTRUSTED_RULE,
    'CATALOG (kind: when to use it)',
    '- face: his face only. Always point 1 (the hook) and points of his own opinion or the closing ask; any point under about 2 seconds.',
    '- page: the real source web page; the camera moves to the lines that prove what he says and they are highlighted as he says them. Use it when the point\'s fact is written on a source page. Give "sourceId" and 1–3 "lines", each copied EXACTLY from that source\'s TEXT (3–25 words, same words, same order), each with an optional "word" he says when it should light up. Optional "stamp" {"text" ≤ 28 letters made only of words he says or the source uses, "kind": ok|no|warn} after the highlight; optional "typing" (text the source says was typed into a form, copied exactly; it is re-created on a screenshot, never sent) and "click" (the label of the button pressed).',
    `- quote: a quote card — one whole sentence of a source (or most of it) copied exactly (≤ ${QUOTE_MAX} letters, a question keeps its "?") in "quote", with "sourceId". Use it when the proving line is in a long article or the page may not open (paywall).`,
    '- big, rules, timeline, access, end: motion cards. Put the card in "motion" with exactly these fields:',
    ...SHAPES.map((s) => `  ${s}`),
    '  big = one value said strongly (a date, an amount); rules = a list a source gives, the one that was missing marked "missing": true; timeline = dated events in order; access = what people hand a tool or an AI agent, the risky one "hot" (his opinion points); end = the closing question, last point only. Name a card\'s source with "sourceId"; the app writes the source label itself.',
    'RULES',
    '- Exactly one entry per point, in the given order, with its "sceneId". "why": one short plain sentence for the creator.',
    '- "word" fields are words he SAYS in that point (copied from its narration). Leave a word out rather than guess.',
    '- "show": "half" (his face on top, the scene below; the default) or "full" (the scene over his face while his voice goes on) — full for at most a third of the points.',
    '- Prefer the real page when a source holds the point\'s fact; never use the same motion card kind twice in a row; most opinion points stay on his face. Never put an email address, a phone number or a private person\'s details on screen.',
    ...(preferences.length ? ['THE CREATOR\'S STANDING PREFERENCES (from his earlier decisions; follow them)', ...preferences.map((p) => `- ${p}`)] : []),
  ].join('\n');
  const points = contexts.map((c) => [
    `POINT ${c.index + 1} sceneId=${c.scene.id} role=${c.scene.role} (~${c.seconds.toFixed(1)} s)${ownFootage(c.scene) ? ' — his own screen recording plays here: answer face' : ''}`,
    `SAYS: ${c.scene.narration}`,
    ...c.claims.map((cl) => {
      const p = c.proofs.find((x) => x.claimId === cl.id);
      return `CLAIM ${cl.id} [${cl.type}] ${cl.text}${cl.sourceIds.length ? ` (sources: ${cl.sourceIds.join(', ')})` : ''}${p?.quote ? `\n  quoted by ${p.sourceId}: ${untrusted('quote', { source: p.sourceId }, p.quote)}` : ''}`;
    }),
  ].join('\n'));
  const sources = pkg.sources.map((s) => untrusted('source', { id: s.id, publisher: s.publisher, url: s.url ?? '' }, `TEXT (title first): ${truncate(sourceText(evidenceById[s.evidenceId]) || `${s.title}\n(no saved text: do not use this source for page or quote)`, SOURCE_TEXT_MAX)}`));
  const user = [`VIDEO: ${pkg.topic.title} (${pkg.language})`, points.join('\n\n'), sources.length ? `SOURCES:\n${sources.join('\n\n')}` : 'SOURCES: none — use face and opinion cards only.'].join('\n\n');
  return { system, user };
}

/**
 * The storyboard of a script: { scenes: [choice], by, usd, aiError }. `call` is structuredCall (with
 * the AI Edit settings), or null for the rules alone; when it fails the whole storyboard is
 * rule-based, and when one point's choice fails a check that point alone gets the rule-based choice
 * (the reason is in its notes).
 */
export async function planStoryboard({ pkg, evidence, call, preferences = [], settings, log = () => {} }) {
  const evidenceById = Object.fromEntries((evidence ?? []).map((e) => [e.id, e]));
  const contexts = pointContexts(pkg, evidenceById);
  const opts = { pkg, evidenceById };
  let ai = null;
  let aiError = null;
  if (call) {
    try {
      const { system, user } = storyPrompts({ settings, pkg, contexts, evidenceById, preferences });
      ai = await call({ task: 'storyboard', system, user, schema: storyAiSchema, schemaName: 'storyboard.v1' });
    } catch (err) {
      aiError = err.message;
      log(`storyboard AI unavailable (${err.message}): the rule-based storyboard is used`, null, 'warn');
    }
  }
  const given = new Map((ai?.data.scenes ?? []).map((s) => [s.sceneId, s]));
  const scenes = contexts.map((ctx) => {
    if (ownFootage(ctx.scene)) return { ...face(ctx, 'Your own recording plays here.'), keep: true };
    const raw = given.get(ctx.scene.id);
    if (!raw) return { ...ruleChoice(ctx, opts), notes: ai ? ['the AI gave nothing for this point'] : [] };
    const checked = checkChoice({ ...raw, by: 'ai' }, ctx, opts);
    if (checked.ok) return checked.choice;
    const fallback = ruleChoice(ctx, opts);
    return { ...fallback, notes: [`the AI's ${raw.kind} was not used: ${checked.issues.join('; ')}`, ...fallback.notes] };
  });
  return { scenes, by: ai ? `ai:${ai.provider}/${ai.model}` : 'rules', usd: ai?.usd ?? 0, aiError };
}
