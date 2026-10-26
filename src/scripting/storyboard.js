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
import { quoteFits, saysWordForWord, sentencesOf, sourceText } from '../research/source-words.js';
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
  const isAiVideo = opts.pkg?.presenter?.mode === 'none';
  if (kind === 'face') {
    if (isAiVideo && ctx.index === 0) return { ok: false, issues: ['AI video — no presenter: the opening point needs a moving visual, not a still frame'] };
    return { ok: true, choice: face(ctx, why ?? 'Your face carries this point.', raw.by) };
  }
  const issues = [];
  if (!isAiVideo && (ctx.index === 0 || ctx.scene.role === 'hook')) issues.push('the hook opens on your face');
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
  const isAiVideo = opts.pkg?.presenter?.mode === 'none';
  if (!isAiVideo && (ctx.index === 0 || ctx.scene.role === 'hook')) return face(ctx, 'The hook: your face first.');
  if (!isAiVideo && ctx.last && ctx.scene.role === 'cta') return face(ctx, 'The closing ask: your face.');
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
  const fig = bigFigure(ctx, opts);
  if (fig) return fig;
  // AI video mode: try a relevant source sentence as a quote rather than falling back to a blank face.
  // Relevance check: the sentence must share a key term (4+ chars) or a number with the point's narration.
  if (isAiVideo) {
    const narrationLower = ctx.scene.narration.toLowerCase();
    const narrationKeyTerms = tokensOf(ctx.scene.narration).filter((t) => t.length >= 4);
    const narrationNums = numbersIn(ctx.scene.narration).map((n) => n.text);
    for (const src of (opts.pkg.sources ?? [])) {
      const text = sourceText(opts.evidenceById?.[src.evidenceId]);
      if (!text) continue;
      for (const sentence of sentencesOf(text)) {
        if (sentence.length < 10 || sentence.length > QUOTE_MAX) continue;
        // Only use a sentence that actually relates to what this point says.
        const sentLower = sentence.toLowerCase();
        const hasTermOverlap = narrationKeyTerms.some((t) => sentLower.includes(t));
        const hasNumOverlap = narrationNums.some((n) => sentence.includes(n));
        if (!hasTermOverlap && !hasNumOverlap) continue;
        const q = checkChoice({ kind: 'quote', by: 'rules', sourceId: src.id, quote: sentence, why: `${src.publisher} says it.` }, ctx, opts);
        if (q.ok) return q.choice;
      }
    }
  }
  return face(ctx, 'Your words carry this point.');
}

/** A big-value card of the one sourced figure a point says, or null. */
function bigFigure(ctx, opts) {
  const figures = numbersIn(ctx.scene.narration).filter((n) => n.text.length <= 24 && !unsupportedFacts([n.text], ctx.allowed.replace(ctx.scene.narration, '')).length);
  if (figures.length !== 1) return null;
  const c = checkChoice({ kind: 'big', by: 'rules', show: 'half', motion: { value: figures[0].text }, why: `One sourced figure, said big: ${figures[0].text}.` }, ctx, opts);
  return c.ok ? c.choice : null;
}

/** For a point whose page and quote cannot be shown: the big-value card of its one sourced figure, or null. */
export function figureChoice(pkg, evidenceById, sceneId) {
  const ctx = pointContexts(pkg, evidenceById).find((c) => c.scene.id === sceneId);
  return ctx ? bigFigure(ctx, { pkg, evidenceById }) : null;
}

const SHAPES = [
  'big: {"value":"≤24 letters","kicker":"≤40","sub":"≤80","word":"…"}',
  'rules: {"title":"≤40","items":[{"text":"≤40","word":"…","missing":false,"tag":"≤24 (only on the missing one)","tagWord":"…"}] (2–5)}',
  'timeline: {"events":[{"date":"≤16","what":"≤40","word":"…"}] (2–4, in order),"gap":{"from":0,"to":1,"text":"≤20"} (optional)}',
  `access: {"title":"≤40","items":[{"label":"≤16","icon":"one of ${MOTION_ICONS.join('|')}","word":"…","hot":false}] (2–6),"warn":{"text":"≤30","word":"…"} (optional)}`,
  'end: {"question":"≤90, one *word* may be starred","cta":"≤40","word":"…"}',
];

/**
 * The clip on top, his face below (Setup or this video, "clipTop"): he wants a scene over every point after the hook,
 * a few of them full screen (his direction, 20 Oct 2026), so the catalog keeps his face alone for the hook and the
 * shortest points only.
 */
const CLIP_TOP_RULES = [
  'LAYOUT: on a half screen the scene plays on the TOP half and his face below it. The creator wants a scene on top for every point after the hook; his face alone only for point 1 and points under about 2 seconds.',
  '- An opinion point gets a card made of his own words (access, rules or big), or a source\'s page or quote when one says it. The closing question gets the end card.',
  '- "full" for the one or two strongest visuals (never the hook).',
];

/** The storyboard prompt: the catalog and its rules, then the points and the sources (untrusted). */
export function storyPrompts({ settings, pkg, contexts, evidenceById, preferences = [], splitOrder = 'faceTop' }) {
  const clipTop = splitOrder === 'clipTop';
  const system = [
    `You plan the storyboard of a short vertical video (YouTube Shorts, Instagram and Facebook Reels) for "${settings.brand.name}". The creator records himself talking to the camera. For each point of his script you choose what the screen shows while he says it, from a FIXED catalog. You never change what he says and you never add a fact: every number, date, name and quote on screen is already in his narration or copied word for word from the numbered sources.`,
    UNTRUSTED_RULE,
    'CATALOG (kind: when to use it)',
    clipTop
      ? '- face: his face only. Point 1 (the hook) and any point under about 2 seconds.'
      : '- face: his face only. Always point 1 (the hook) and points of his own opinion or the closing ask; any point under about 2 seconds.',
    '- page: the real source web page; the camera moves to the lines that prove what he says and they are highlighted as he says them. Use it when the point\'s fact is written on a source page. Give "sourceId" and 1–3 "lines", each copied EXACTLY from that source\'s TEXT (3–25 words, same words, same order), each with an optional "word" he says when it should light up. Optional "stamp" {"text" ≤ 28 letters made only of words he says or the source uses, "kind": ok|no|warn} after the highlight; optional "typing" (text the source says was typed into a form, copied exactly; it is re-created on a screenshot, never sent) and "click" (the label of the button pressed).',
    `- quote: a quote card — one whole sentence of a source (or most of it) copied exactly (≤ ${QUOTE_MAX} letters, a question keeps its "?") in "quote", with "sourceId". Use it when the proving line is in a long article or the page may not open (paywall).`,
    '- big, rules, timeline, access, end: motion cards. Put the card in "motion" with exactly these fields:',
    ...SHAPES.map((s) => `  ${s}`),
    '  big = one value said strongly (a date, an amount); rules = a list a source gives, the one that was missing marked "missing": true; timeline = dated events in order; access = what people hand a tool or an AI agent, the risky one "hot" (his opinion points); end = the closing question, last point only. Name a card\'s source with "sourceId"; the app writes the source label itself.',
    'RULES',
    '- Design for a curious viewer: show the concrete incident or useful result early, then the mechanism, then a usable action. Do not make every point a title or quote card. Motion must reveal evidence or an action; decorative camera moves do not count as real footage. Never present a reconstruction as an actual screen recording.',
    '- Exactly one entry per point, in the given order, with its "sceneId". "why": one short plain sentence for the creator.',
    '- "word" fields are words he SAYS in that point (copied from its narration). Leave a word out rather than guess.',
    `- "show": "half" (${clipTop ? 'the scene on top, his face below' : 'his face on top, the scene below'}; the default) or "full" (the scene over his face while his voice goes on) — full for at most a third of the points.`,
    `- Prefer the real page when a source holds the point's fact; never use the same motion card kind twice in a row;${clipTop ? '' : ' most opinion points stay on his face.'} Never put an email address, a phone number or a private person's details on screen.`,
    ...(clipTop ? CLIP_TOP_RULES : []),
    ...(preferences.length ? ['THE CREATOR\'S STANDING PREFERENCES (from his earlier decisions; follow them)', ...preferences.map((p) => `- ${p}`)] : []),
    ...(() => { const r = aiVideoRules(pkg); return r.length ? ['AI VIDEO RULES (presenter.mode=none — follow these in addition to the catalog rules above)', ...r.map((l) => `- ${l}`)] : []; })(),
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

// What the AI is told about a point whose answer failed a check, for its second try (no more than this per point).
const ISSUES_MAX = 300;

/** The second-try request: the points whose answer failed, what failed, and to answer for those points only. */
export function repairPrompt(failed) {
  return [
    'SECOND TRY. Your answer for these points failed the app\'s checks. Answer again for ONLY these points (same sceneId): fix what failed, or choose another kind from the catalog that fits the point.',
    ...failed.map((f) => `- POINT ${f.ctx.index + 1} sceneId=${f.ctx.scene.id}: ${f.raw ? `your ${f.raw.kind} failed: ${truncate(f.issues.join('; '), ISSUES_MAX)}` : 'you gave no entry'}`),
  ].join('\n');
}

/** One point's answer checked: { ctx, choice } when it passes, else { ctx, raw, issues } (raw null: no answer). */
function lookAt(ctx, raw, opts) {
  if (!raw) return { ctx, raw: null, issues: [] };
  const checked = checkChoice({ ...raw, by: 'ai' }, ctx, opts);
  return checked.ok ? { ctx, choice: checked.choice } : { ctx, raw, issues: checked.issues };
}

/**
 * The storyboard of a script: { scenes: [choice], by, usd, aiError, retried }. `call` is structuredCall
 * (with the AI Edit settings), or null for the rules alone; when it fails the whole storyboard is
 * rule-based. The points whose answer failed a check (a quote too long, a card without its question)
 * get one second try, told what failed; a point that fails again gets the rule-based choice (the
 * reasons are in its notes). `splitOrder`: the half screen's order in this video (the prompt follows it).
 */
export async function planStoryboard({ pkg, evidence, call, preferences = [], settings, splitOrder = 'faceTop', log = () => {} }) {
  const evidenceById = Object.fromEntries((evidence ?? []).map((e) => [e.id, e]));
  const contexts = pointContexts(pkg, evidenceById);
  const opts = { pkg, evidenceById };
  let ai = null;
  let aiError = null;
  let usd = 0;
  let prompts = null;
  if (call) {
    try {
      prompts = storyPrompts({ settings, pkg, contexts, evidenceById, preferences, splitOrder });
      ai = await call({ task: 'storyboard', system: prompts.system, user: prompts.user, schema: storyAiSchema, schemaName: 'storyboard.v1' });
      usd += ai.usd ?? 0;
    } catch (err) {
      aiError = err.message;
      log(`storyboard AI unavailable (${err.message}): the rule-based storyboard is used`, null, 'warn');
    }
  }
  const given = new Map((ai?.data.scenes ?? []).map((s) => [s.sceneId, s]));
  const looks = contexts.map((ctx) => (ownFootage(ctx.scene) ? { ctx, own: true } : lookAt(ctx, given.get(ctx.scene.id), opts)));
  // In AI video mode the AI may have been trained on camera-route rules and will often pick face
  // for the opening point; that is an expected rejection, handled immediately by the rule-based
  // fallback, not worth a round-trip second try.
  const isAiVideo = pkg.presenter?.mode === 'none';
  const failed = ai ? looks.filter((l) => !l.own && !l.choice && !(isAiVideo && l.ctx.index === 0)) : [];
  let again = new Map();
  if (failed.length) {
    try {
      const second = await call({ task: 'storyboard', system: prompts.system, user: `${prompts.user}\n\n${repairPrompt(failed)}`, schema: storyAiSchema, schemaName: 'storyboard.v1' });
      usd += second.usd ?? 0;
      const asked = new Set(failed.map((f) => f.ctx.scene.id));
      again = new Map(second.data.scenes.filter((s) => asked.has(s.sceneId)).map((s) => [s.sceneId, s]));
      log(`storyboard: a second try for ${failed.length} point(s), ${again.size} answered`);
    } catch (err) {
      log(`storyboard: no second try (${err.message}): the rule-based choice for ${failed.length} point(s)`, null, 'warn');
    }
  }
  const scenes = looks.map((l) => {
    if (l.own) return { ...face(l.ctx, 'Your own recording plays here.'), keep: true };
    if (l.choice) return l.choice;
    const fallback = ruleChoice(l.ctx, opts);
    if (!ai) return { ...fallback, notes: [] };
    const firstNote = l.raw ? `the AI's ${l.raw.kind} was not used: ${l.issues.join('; ')}` : 'the AI gave nothing for this point';
    const retry = again.has(l.ctx.scene.id) ? lookAt(l.ctx, again.get(l.ctx.scene.id), opts) : null;
    if (retry?.choice) return { ...retry.choice, notes: [...retry.choice.notes, `on the second try (${firstNote})`] };
    const retryNote = retry?.raw ? [`the AI's ${retry.raw.kind} was not used on the second try: ${retry.issues.join('; ')}`] : [];
    return { ...fallback, notes: [firstNote, ...retryNote, ...fallback.notes] };
  });
  return { scenes, by: ai ? `ai:${ai.provider}/${ai.model}` : 'rules', usd, aiError, retried: failed.length };
}

/**
 * The extra prompt rules that apply when `pkg.presenter.mode === 'none'` (full AI video, no camera
 * presenter). Returns an empty array for any other mode so the caller can always spread the result.
 * The rules cover the five retention gaps his own numbers revealed: blank opening, slow visual pace,
 * sourced facts with no proof on screen, metaphor B-roll, and missing comment keyword.
 *
 * @param {object} pkg - The content package.
 * @returns {string[]} Extra rule strings to append to the storyboard prompt.
 */
export function aiVideoRules(pkg) {
  if (pkg.presenter?.mode !== 'none') return [];
  const rules = [
    'AI VIDEO — no presenter face: the opening point (point 1) MUST have a moving visual (a card, a page clip, or a literal AI clip of the action). Never answer "face" for point 1; a still title card at frame 0 loses 54–78 % of viewers in 3 seconds.',
    'Pace the visuals: a new card or page every 2–3 s. Prefer cards whose items reveal on spoken words (rules, access, timeline). Split a long point into two shorter visual beats when needed.',
    'Every claim backed by a source: choose "page" to show that source\'s page with the proving lines highlighted as the narration is spoken — proof on screen, not just in the audio.',
    'A point that describes a literal real-world action: note a one-line AI clip suggestion in its "why" — what we see, literal, never a metaphor (he rejected metaphor B-roll). Start with "AI clip:".',
  ];
  if (pkg.cta?.action === 'comment') {
    rules.push(`Closing end card: include "cta": "${untrusted('cta', {}, String(pkg.cta.text ?? '').slice(0, 40))}" in the end motion — this carries the comment keyword ask.`);
  }
  return rules;
}

/**
 * Validate a completed storyboard plan against the AI video retention rules. Returns
 * `{ issues, warnings }` where issues are hard violations (the plan should be rejected or repaired)
 * and warnings are soft gaps (logged as notes, not a failure). Call this only when
 * `pkg.presenter.mode === 'none'`; for other modes the plan is governed by `checkChoice` alone.
 *
 * @param {object[]} scenes - The plan's scene choices (each has sceneId, kind, motion?, page?, notes).
 * @param {object} pkg - The content package.
 * @param {object[]} contexts - The point contexts from `pointContexts(pkg, evidenceById)`.
 * @returns {{ issues: string[], warnings: string[] }}
 */
export function checkAiVideoPlan(scenes, pkg, contexts) {
  const issues = [];
  const warnings = [];
  // Rule 1 — the opening point must not be a still face frame.
  const opening = scenes[0];
  if (opening?.kind === 'face') {
    issues.push(`Opening point (${opening.sceneId}) is a still frame — it must have a moving visual: a card, page clip or literal AI clip of the action.`);
  }
  // Rule 3 — every point with sourced claims should show a page or quote.
  for (const ctx of contexts) {
    if (!ctx.sourceIds.length) continue;
    const sc = scenes.find((s) => s.sceneId === ctx.scene.id);
    if (!sc || sc.kind === 'page' || sc.kind === 'quote') continue;
    warnings.push(`Point ${ctx.index + 1} (${ctx.scene.id}): has sourced claims but shows "${sc.kind}" instead of a page clip — proof should be on screen.`);
  }
  // Rule 5 — closing end card must carry the CTA text when the package asks for a comment.
  if (pkg.cta?.action === 'comment') {
    const last = scenes[scenes.length - 1];
    if (last?.kind === 'end' && !last.motion?.cta) {
      warnings.push(`Closing end card (${last.sceneId}) is missing the comment keyword — include "cta" in the end motion card.`);
    }
  }
  return { issues, warnings };
}
