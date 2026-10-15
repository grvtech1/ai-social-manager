// AI Edit chat (plan stage 6): he writes what to change — "point 3 full screen", "4th point pe sirf
// mera chehra", "last point pe closing question card" — and it is made as a new version (rendered
// once his recording is there). Simple requests are understood without any AI; others go to the AI
// Edit model, which may only answer with operations from a fixed list, each checked like a
// storyboard choice (a page is captured and its lines found on it first). Nothing else changes.
import { z } from 'zod';
import { UNTRUSTED_RULE, untrusted } from '../ai/llm.js';
import { STORY_KINDS } from './package-schema.js';
import { assertUnchanged, editablePackage, saveAndRender } from './presenter-actions.js';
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
    /\b(chehra|chehre|face|sirf\s+main|no\s+(b-?roll|clip|card))\b/.test(t) ? { op: 'face', sceneId: id } : null,
    /\b(redo|dobara|phir\s+se|again|naya)\b/.test(t) ? { op: 'redo', sceneId: id } : null,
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
 * Job 'content.edit_chat': his request made as a new version. Returns { by, reply, changed: [point
 * numbers], errors, versionNo?, waitingFor?, queued? }.
 */
export async function chatChange({ db, secrets, settings, contentId, text, jobId = null, log = () => {}, call = structuredCall, capture = capturePageAsset, listModels }) {
  const request = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (request.length < 3 || request.length > CHAT_MAX) throw invalid(`Write what to change in 3–${CHAT_MAX} letters`);
  const pkg = editablePackage(db, contentId);
  const startVersion = currentVersion(db, contentId).id;
  let ops = parseRequest(request, pkg);
  let by = 'rules';
  let reply = null;
  if (!ops) {
    const ai = await editAiSettings({ settings, secrets, ...(listModels ? { listModels } : {}) });
    if (ai.none) throw invalid('Say it simply — e.g. "point 3 full screen", "point 2 sirf mera chehra", "point 4 dobara" — or set up the free Gemini key (Setup → Secrets) for other requests');
    const { system, user } = chatPrompts(pkg, request);
    const res = await call({ db, secrets, settings: ai.settings, task: 'edit_chat', system, user, schema: opsSchema, schemaName: 'edit-chat.v1', jobId, contentId });
    ops = res.data.ops;
    reply = truncate(res.data.reply, 300);
    by = `ai:${res.provider}/${res.model}`;
  }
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
  // Kept as a decision once it is final (a request refused below is asked again, and counted then).
  const decided = () => recordDecision(db, contentId, 'chat', { text: truncate(request, 200), by, ops: ops.map((o) => o.op), changed: changed.length, errors: errors.length });
  if (!changed.length) {
    decided();
    return { by, reply: reply ?? 'Nothing was changed.', changed: [], errors };
  }
  const sb = next.storyboard ? { ...next.storyboard, scenes: next.storyboard.scenes.map((s) => {
    const c = changed.find((x) => x.sceneId === s.sceneId);
    return c ? { ...s, kind: c.kind, by: 'owner', why: truncate(`Changed by you: "${request}"`, 200), notes: [] } : s;
  }) } : undefined;
  assertUnchanged(db, contentId, startVersion, 'The script changed while your change was being made: ask again');
  const saved = saveAndRender(db, settings, contentId, sb ? { ...next, storyboard: sb } : next, truncate(`Chat: ${request}`, 120));
  decided();
  return { by, reply: reply ?? `Changed point${changed.length > 1 ? 's' : ''} ${changed.map((c) => c.n).join(', ')}.`, changed: changed.map((c) => c.n), errors, ...saved };
}
