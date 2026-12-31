// AI Edit chat (plan stage 6): he writes what to change — "point 3 full screen", "4th point pe sirf
// mera chehra", "last point pe closing question card" — and it is made as a new version (rendered
// once his recording is there). Simple requests are understood without any AI; others go to the AI
// Edit model, which may only answer with operations from a fixed list, each checked like a
// storyboard choice (a page is captured and its lines found on it first). Nothing else changes.
import { z } from 'zod';
import { UNTRUSTED_RULE, untrusted } from '../ai/llm.js';
import { STORY_KINDS } from './package-schema.js';
import { assertUnchanged, editablePackage, noteChange, samePlan, saveAndRender } from './presenter-actions.js';
import { applyChoice, resolvePage } from './storyboard-job.js';
import { checkChoice, pointContexts, ruleChoice } from '../scripting/storyboard.js';
import { evidenceByIds } from '../research/evidence.js';
import { capturePageAsset } from '../media/page-capture.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { structuredCall } from '../ai/llm.js';
import { pointKind, recordDecision } from '../analytics/edit-learning.js';
import { invalid } from '../core/errors.js';
import { truncate } from '../core/util.js';
import { currentVersion } from './store.js';
import { opValue, parseTakesRequest, takesReply, withTakesOps } from './edit-chat-takes.js';
import { pauseScalesOf } from './story-plan.js';
import { saveJoinedChange } from './point-order.js';
import { chatToDraft } from './edit-chat-draft.js';
import { askedCheck, assertSameWords, saidPackage, sameTakesCheck } from './his-words.js';

export const CHAT_MAX = 400;
const sceneId = z.string().max(40);
const opsSchema = z.object({
  ops: z.array(z.discriminatedUnion('op', [
    z.object({ op: z.literal('show'), sceneId, show: z.enum(['half', 'full']) }),
    z.object({ op: z.literal('face'), sceneId }),
    z.object({ op: z.literal('redo'), sceneId }),
    z.object({ op: z.literal('scene'), sceneId, choice: z.object({ kind: z.enum(STORY_KINDS) }).catchall(z.unknown()) }),
  ])).max(6),
  reply: z.string().max(400),
});

const ORDINAL = /(?:\b(?:point|scene|line|shot)\s*#?\s*(\d{1,2})\b|\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:point|scene|line|shot)\b)/i;

/** The point a request names (a number, "hook"/"first", "last"/"aakhri"), as an index, or null. */
function pointOf(text, count) {
  const m = text.match(ORDINAL);
  if (m) {
    const n = Number(m[1] ?? m[2]);
    return n >= 1 && n <= count ? n - 1 : null;
  }
  if (/\b(last|aakhri|akhri|end)\b/i.test(text)) return count - 1;
  if (/\b(hook|first|pehl[aei])\b/i.test(text)) return 0;
  return null;
}

/** A request understood without the AI: one point and one of full / half / face / again; else null. */
export function parseRequest(text, pkg) {
  const t = String(text).toLowerCase();
  const at = pointOf(t, pkg.scenes.length);
  if (at === null) return null;
  const id = pkg.scenes[at].id;
  const found = [
    /\b(full\s*screen|pur[ae]\s*screen|poor[ae]\s*screen|full)\b/.test(t) ? { op: 'show', sceneId: id, show: 'full' } : null,
    /\b(half|aadh[ae]|split)\b/.test(t) ? { op: 'show', sceneId: id, show: 'half' } : null,
    /\b(chehra|chehre|face|sirf\s+main|no\s+(b-?roll|clip|card))\b/.test(t) ? { op: 'face', sceneId: id } : null, // hinglish-ok: Hinglish "face only" command detection pattern
    /\b(redo|dobara|phir\s+se|again|naya)\b/.test(t) ? { op: 'redo', sceneId: id } : null, // hinglish-ok: Hinglish "redo" command detection pattern
  ].filter(Boolean);
  return found.length === 1 ? found : null;
}

function chatPrompts(pkg, text) {
  const system = [
    'You change the storyboard of a short talking-head video on the creator\'s request. Answer only with operations from this list, for the points he means:',
    '- {"op":"show","sceneId":…,"show":"half"|"full"} — where a point\'s page or card plays (half: his face on top);',
    '- {"op":"face","sceneId":…} — only his face on that point;',
    '- {"op":"redo","sceneId":…} — choose that point again by the rules;',
    `- {"op":"scene","sceneId":…,"choice":{…}} — a new scene for the point, "choice" exactly as a storyboard entry (kind one of ${STORY_KINDS.join(', ')}; page: "sourceId" and "lines" copied word for word from the source; motion cards: "motion"; quote: "quote" and "sourceId").`,
    'Never add a fact, never change what he says. "reply": one short sentence telling him what you did (or that it cannot be done).',
    UNTRUSTED_RULE,
  ].join('\n');
  const user = [
    untrusted('request', {}, text),
    pkg.scenes.map((s, i) => `POINT ${i + 1} sceneId=${s.id} role=${s.role} now=${pointKind(s)}${s.shot === 'cutaway' ? ' (full)' : s.layout === 'split' ? ' (half)' : ''}: ${s.narration}`).join('\n'),
    `SOURCES: ${pkg.sources.map((s) => `${s.id} ${s.publisher}`).join('; ') || 'none'}`,
  ].join('\n\n');
  return { system, user };
}

/** One operation as a storyboard choice for its point (a page captured first), or an error message. */
async function choiceFor(op, ctx, { pkg, evidenceById, db, contentId, capture, log }) {
  const scene = ctx.scene;
  if (op.op === 'face') return { sceneId: scene.id, kind: 'face', show: null, by: 'owner', why: 'Your face, as you asked.', notes: [] };
  if (op.op === 'show') {
    if (!scene.broll || !['page', 'motion'].includes(scene.broll.kind)) return { error: `point ${ctx.index + 1} shows your face: choose a page or a card for it first` };
    return scene.broll.kind === 'page'
      ? { sceneId: scene.id, kind: 'page', show: op.show, by: 'owner', page: scene.broll.page, assetId: scene.broll.assetId, why: `Shown ${op.show === 'full' ? 'full screen' : 'on half the screen'}, as you asked.`, notes: [] }
      : { sceneId: scene.id, kind: scene.broll.motion.type, show: op.show, by: 'owner', motion: scene.broll.motion, why: `Shown ${op.show === 'full' ? 'full screen' : 'on half the screen'}, as you asked.`, notes: [] };
  }
  const picked = op.op === 'redo' ? ruleChoice(ctx, { pkg, evidenceById }) : checkChoice({ ...op.choice, by: 'owner' }, ctx, { pkg, evidenceById });
  if (picked.ok === false) return { error: `point ${ctx.index + 1}: ${picked.issues.join('; ')}` };
  const choice = picked.choice ?? picked;
  return choice.kind === 'page' ? resolvePage({ db, pkg, contentId, capture, log, evidenceById }, choice) : choice;
}

/**
 * Operations on the script's points (show / face / redo / scene), each checked like a storyboard
 * choice and applied in turn (two may name the same point), then saved as one new version — never
 * over a change he made meanwhile (`startVersion`). Returns { changed: [{ n, sceneId, kind, show }],
 * errors, saved } (saved null when nothing changed).
 */
export async function applyOps({ db, settings, contentId, pkg, startVersion, ops, note, why, capture = capturePageAsset, log = () => {} }) {
  const evidenceById = Object.fromEntries(evidenceByIds(db, pkg.sources.map((s) => s.evidenceId).filter(Boolean)).map((e) => [e.id, e]));
  const errors = [];
  let next = pkg;
  const changed = [];
  for (const op of ops) {
    // Each operation sees the script as the ones before it left it (two may name the same point).
    const ctx = pointContexts(next, evidenceById).find((c) => c.scene.id === op.sceneId);
    if (!ctx) {
      errors.push(`there is no point "${op.sceneId}"`);
      continue;
    }
    const choice = await choiceFor(op, ctx, { pkg: next, evidenceById, db, contentId, capture, log });
    if (choice.error) errors.push(choice.error);
    else {
      next = applyChoice(next, choice);
      changed.push({ n: ctx.index + 1, sceneId: ctx.scene.id, kind: choice.kind, show: choice.show });
    }
  }
  if (!changed.length) return { changed, errors, saved: null };
  const sb = next.storyboard ? { ...next.storyboard, scenes: next.storyboard.scenes.map((s) => {
    const c = changed.find((x) => x.sceneId === s.sceneId);
    return c ? { ...s, kind: c.kind, by: 'owner', why: truncate(why, 200), notes: [] } : s;
  }) } : undefined;
  assertUnchanged(db, contentId, startVersion, 'The script changed while your change was being made: ask again');
  if (samePlan(pkg, next)) return { changed, errors, saved: { unchanged: true } };
  const saved = saveAndRender(db, settings, contentId, sb ? { ...next, storyboard: sb } : next, truncate(note, 120));
  return { changed, errors, saved };
}

/** Where one point plays, from the storyboard's buttons: 'face' (your face), 'half' or 'full'. Returns { changed: [n], errors, ...saved }. */
export async function quickLayout({ db, settings, contentId, sceneId, layout }) {
  if (!['face', 'half', 'full'].includes(layout)) throw invalid('Show the point as your face, on half the screen or full screen');
  const pkg = editablePackage(db, contentId);
  const startVersion = currentVersion(db, contentId).id;
  const n = pkg.scenes.findIndex((s) => s.id === sceneId) + 1;
  if (!n) throw invalid('There is no such point');
  const ops = [layout === 'face' ? { op: 'face', sceneId } : { op: 'show', sceneId, show: layout }];
  const what = layout === 'face' ? 'your face' : layout === 'full' ? 'full screen' : 'half screen';
  const r = await applyOps({ db, settings, contentId, pkg, startVersion, ops, note: `Point ${n}: ${what}`, why: `Changed by you: ${what}.` });
  if (r.errors.length) throw invalid(r.errors[0]);
  const c = r.changed[0];
  noteChange(db, contentId, pkg, sceneId, c.kind, layout === 'face' ? null : layout);
  return { changed: r.changed.map((x) => x.n), errors: [], ...r.saved };
}

/**
 * Job 'content.edit_chat': his request made as a new version. Returns { by, reply, changed: [point
 * numbers], errors, versionNo?, waitingFor?, queued? }.
 */
/** A request about his joined takes: asked back, refused with the reason, or made (joined again from his takes). */
function takesChange({ db, settings, contentId, pkg, startVersion, request, takes }) {
  const record = (extra) => recordDecision(db, contentId, 'chat', { text: truncate(request, 200), by: 'rules', ...extra });
  if (!takes.ops) {
    record({ ops: [], changed: 0, errors: 0, ...(takes.ask ? { asked: true } : {}) });
    return { by: 'rules', reply: takes.ask ?? takes.refuse, changed: [], errors: [] };
  }
  const next = { ...pkg, takePlan: withTakesOps(pkg.takePlan, takes.ops) };
  assertUnchanged(db, contentId, startVersion, 'The script changed while your change was being made: ask again');
  const saved = saveJoinedChange(db, settings, contentId, pkg, next, truncate(`Chat: ${request}`, 120));
  record({ ops: takes.ops.map(opValue), changed: 1, errors: 0 });
  return { by: 'rules', reply: `${takesReply(takes.ops)}: ${saved.rejoining ? 'joining your takes again' : saved.waitingFor ? 'saved' : 'rendering again'}.`, changed: [], errors: [], ...saved };
}

export async function chatChange({ db, secrets, settings, settingsNow = () => settings, contentId, asked = null, text, jobId = null, log = () => {}, call = structuredCall, capture = capturePageAsset, listModels }) {
  const request = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (request.length < 3 || request.length > CHAT_MAX) throw invalid(`Write what to change in 3–${CHAT_MAX} letters`);
  assertSameWords(db, contentId, asked?.versionId);
  // R5 P4: with the switch on, the request goes into the editor draft or becomes a proposal: no version, no render (edit-chat-draft.js).
  if (settings.aiEdit?.proposals === true) return chatToDraft({ db, settings, contentId, request, asked, parseRequest });
  const pkg = editablePackage(db, contentId);
  const startVersion = currentVersion(db, contentId).id;
  // His joined takes first (pace, pauses, his lines): understood here, without any AI (edit-chat-takes.js).
  const now = { speed: pkg.takePlan?.speed ?? settings.aiEdit?.speed ?? 1, pauseScale: pkg.takePlan?.pauseScale ?? settings.aiEdit?.pauseScale ?? 1, pauseScales: pauseScalesOf(pkg.takePlan, settings) };
  const takes = parseTakesRequest(request, pkg, now);
  if (takes) return takesChange({ db, settings, contentId, pkg, startVersion, request, takes });
  let ops = parseRequest(request, pkg);
  let by = 'rules';
  let reply = null;
  if (!ops) {
    const asAsked = askedCheck({ db, contentId, asked, settings, settingsNow, heard: true });
    asAsked();
    const ai = await editAiSettings({ settings, secrets, ...(listModels ? { listModels } : {}) });
    if (ai.none) throw invalid('Say it simply — e.g. "point 3 full screen", "point 2 face only", "point 4 redo" — or set up the free Gemini key (Setup → Secrets) for other requests');
    const sameTakes = sameTakesCheck(db, contentId);
    const { system, user } = chatPrompts(saidPackage(db, contentId, pkg), request);
    const res = await call({ db, secrets, settings: ai.settings, task: 'edit_chat', system, user, schema: opsSchema, schemaName: 'edit-chat.v1', jobId, contentId, check: () => { asAsked(); sameTakes(); } });
    ops = res.data.ops;
    reply = truncate(res.data.reply, 300);
    by = `ai:${res.provider}/${res.model}`;
  }
  const { changed, errors, saved } = await applyOps({ db, settings, contentId, pkg, startVersion, ops, note: `Chat: ${request}`, why: `Changed by you: "${request}"`, capture, log });
  // Kept as a decision once it is final (a request refused is asked again, and counted then).
  recordDecision(db, contentId, 'chat', { text: truncate(request, 200), by, ops: ops.map((o) => o.op), changed: changed.length, errors: errors.length });
  if (!changed.length) return { by, reply: reply ?? 'Nothing was changed.', changed: [], errors };
  return { by, reply: reply ?? `Changed point${changed.length > 1 ? 's' : ''} ${changed.map((c) => c.n).join(', ')}.`, changed: changed.map((c) => c.n), errors, ...saved };
}
