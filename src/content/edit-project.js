// Pure, validated editor commands. A gesture changes a draft only: no queue, disk or network work.
import { z } from 'zod';
import { NEW_VIDEO_LOOK } from '../../public/v5/features/edit/capfx/new-video.js';
import { decideLine, rememberKept, rememberShort, savedCheck, settleMarks } from './story-plan.js';
import { INSERT_LOOKS, RECORDING_LIMITS, MAX_CAPTION_SHIFT, captionCueInput, effectNameSchema, effectParamsSchema, fileFitsLook, insertFileSchema, packageSchema, validatePackage } from './package-schema.js';
import { isRecordingOrigin } from './recording-origin.js';
import { anchorSaved, assertCuesFollow, captionNotices, followDuplicate, followLineTake, followRemoved, followSplit, settleCues } from './caption-follow.js';
import { applyWordCut } from './edit-words.js';
import { assertNoInsertOnLine, clearInsert, setInsert } from './edit-inserts.js';
import { clearEffect, moveEffect, setEffect } from './edit-effects.js';
import { effectsDuplicated, effectsRemoved, effectsRetaken, effectsSplit, settleEffects } from './edit-effects-follow.js';
import { canonicalJson } from '../core/util.js';
import { invalid, notFound } from '../core/errors.js';
import { chooseStoryFromTranscripts } from '../edit/choose.js';
import { tokensOf } from '../edit/tokens.js';
import { clipSource, duplicatePoint, splitPoint } from './edit-timeline.js';
import { normalizeAnchor } from '../media/captions.js';
import { RANGE_SPEEDS } from '../edit/speed-ranges.js';
import { applySpeedRange } from './edit-speed.js';
import { controlCommandSchemas, placeCaptions, setMix } from './edit-controls.js';
import { applyCaptionLine } from './caption-lines.js';
import { firstLine, namesAfter, resultPicks, straightCut } from './opening.js';
import { greetingCuts, greetingOf, stays } from './opening-greeting.js';
import { assertEdited, moveToFront, refuse, withTrueHook } from './opening-move.js';

const sid = z.string().min(1).max(60);
const number = z.number().finite();
/** The highest word index an editor command may name. */
export const MAX_WORD_INDEX = 12000;
// How long a point of this package may be: the proposal core reads it here (it imports only the editor's schemas).
export { RECORDING_LIMITS, isRecordingOrigin };
const wordIndex = z.number().int().min(0).max(MAX_WORD_INDEX);
const range = z.object({ from: number.min(0).max(36000), to: number.min(0).max(36000) }).strict().refine(r => r.to > r.from, 'An excluded range ends after it starts');
const settings = packageSchema.shape.editSettings.unwrap().shape;
const captions = settings.captions.unwrap().omit({ lines: true }).extend({ cues: z.array(captionCueInput).max(2000).nullable().optional() });
const run = { takeId: sid, firstWord: wordIndex, lastWord: wordIndex };
const meaningful = (schema) => schema.refine(o => Object.keys(o).length > 1, 'Name a control to change');
export const editorCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('point.move'), sceneId: sid, toIndex: z.number().int().min(0).max(9) }).strict(),
  z.object({ type: z.literal('point.remove'), sceneId: sid }).strict(),
  z.object({ type: z.literal('point.split'), sceneId: sid, wordIndex: z.number().int().min(1).max(400) }).strict(),
  z.object({ type: z.literal('point.duplicate'), sceneId: sid }).strict(),
  z.object({ type: z.literal('scene.clip'), sceneId: sid, clipStart: number.min(0).max(3600), clipEnd: number.min(0).max(3600).optional() }).strict(),
  z.object({ type: z.literal('line.decision'), lineId: sid, decision: z.enum(['drop', 'leave']).nullable() }).strict(),
  // The same for many lines at once: one step, one Undo (the first edit's "Cut them").
  z.object({ type: z.literal('lines.decision'), lineIds: z.array(sid).min(1).max(200), decision: z.literal('drop').nullable(), short: z.literal(true).optional() }).strict(),
  z.object({ type: z.literal('take.switch'), sceneId: sid, takeId: sid, start: number.min(0), end: number.min(0) }).strict(),
  z.object({ type: z.literal('line.take'), lineId: sid, takeId: sid, firstWord: z.number().int().min(0).max(12000), lastWord: z.number().int().min(0).max(12000) }).strict(),
  z.object({ type: z.literal('take.exclude'), takeId: sid, ranges: z.array(range).max(100).optional(), firstWord: z.number().int().min(0).max(12000).optional(), lastWord: z.number().int().min(0).max(12000).optional() }).strict(),
  z.object({ type: z.literal('pace.set'), speed: number.min(1).max(1.05) }).strict(),
  meaningful(z.object({ type: z.literal('pauses.set'), face: number.min(0.6).max(1.4).optional(), broll: number.min(0.6).max(1.4).optional() }).strict()),
  z.object({ type: z.literal('scene.layout'), sceneId: sid, layout: z.enum(['face', 'split', 'cutaway']) }).strict(),
  // R5 P4: only his face on a point (the chat's "face"): its page or card comes off. Switched on by settings.aiEdit.proposals (edit-drafts.js); never an AI kind.
  z.object({ type: z.literal('scene.look'), sceneId: sid, show: z.literal('face') }).strict(),
  z.object({ type: z.literal('style.set'), cardStyle: z.enum(['auto', 'blue', 'pink', 'neo']) }).strict(),
  meaningful(captions.extend({ type: z.literal('captions.set') }).strict()),
  z.object({type:z.literal('caption.position'),x:number.min(0).max(1),y:number.min(0).max(1),scale:number.min(0.5).max(1.5).optional()}).strict(),
  z.object({type:z.literal('motion.control'),sceneId:sid,x:number.min(0).max(1).optional(),y:number.min(0).max(1).optional(),scale:number.min(0.5).max(1.5).optional(),opacity:number.min(0.2).max(1).optional(),keyframes:settings.transforms.unwrap().element.shape.keyframes.optional()}).strict().refine(o=>Object.keys(o).length>2,'Name a card control to change'),
  meaningful(settings.music.unwrap().extend({ type: z.literal('music.set') }).strict()),
  meaningful(settings.sfx.unwrap().extend({ type: z.literal('sfx.set') }).strict()),
  z.object({ type: z.literal('preset.apply'), editSettings: packageSchema.shape.editSettings.unwrap().omit({ inserts: true, effects: true }), cardStyle: z.enum(['auto', 'blue', 'pink', 'neo']).optional() }).strict(),
  z.object({ type: z.literal('asset.relink'), assetId: sid, replacementAssetId: sid }).strict(),
  // What one sentence shows on screen (caption-lines.js): his own words (null = the script's again), or no caption. No render is needed.
  z.object({ type: z.literal('caption.line'), lineId: sid, text: z.string().trim().min(1).max(400).nullable().optional(), hide: z.boolean().optional(), shift: z.number().int().min(-MAX_CAPTION_SHIFT).max(MAX_CAPTION_SHIFT).optional() }).strict().refine((o) => o.text !== undefined || o.hide !== undefined || o.shift !== undefined, 'Name what the caption shall show'),
  // Slice 4 (M2): per-cue time and text edit. Times in milliseconds (avoids float rounding in the UI).
  z.object({
    type: z.literal('caption.override'),
    cueIndex: z.number().int().min(0).max(1999),
    startMs: z.number().int().min(0).max(36000000),
    endMs: z.number().int().min(1).max(36000000),
    text: z.string().trim().min(1).max(400).refine(t => !/[\r\n]/.test(t), 'Caption text cannot contain line breaks'),
  }).strict().refine((o) => o.endMs > o.startMs, 'A caption override must end after it starts'),
  // Slice 5 (29 Oct 2026): pick a specific IndicF5 candidate seed for a narration unit.
  // Stored in pkg.voice.pickedSeeds until Apply + voice.candidates.join resolves it.
  z.object({ type: z.literal('voice.pick'), unitId: sid, seed: z.number().int().min(0).max(2147483647) }).strict(),
  // [slice2-word-trim] M2 Slice 2 — trim a scene at a word boundary (additive; no migration).
  z.object({ type: z.literal('trim.atWord'), sceneIndex: z.number().int().min(0).max(200), wordIndex: z.number().int().min(0).max(12000), side: z.enum(['start', 'end']), confirmDropLine: z.boolean().optional() }).strict(),
  // P1C: cut or keep single words inside kept lines (edit-words.js), and inserts over his words (edit-inserts.js).
  z.object({ type: z.literal('words.cut'), takeId: sid, ranges: z.array(z.object({ firstWord: wordIndex, lastWord: wordIndex }).strict()).min(1).max(100), cut: z.boolean() }).strict(),
  // `file` (look 'file'): his own clip or picture over the words; the server looks at the file and the place first (over-words.js).
  z.object({ type: z.literal('insert.set'), takeId: sid, fromWord: wordIndex, toWord: wordIndex, look: z.enum(INSERT_LOOKS), text: z.string().trim().min(1).max(120).optional(), why: z.string().max(160).optional(), file: insertFileSchema.optional() }).strict()
    .refine(fileFitsLook, 'Choose the clip or picture for these words'),
  z.object({ type: z.literal('insert.clear'), takeId: sid, fromWord: wordIndex }).strict(),
  // Effects on his footage (edit-effects.js). set: a new one on words, or (with id) a change of the settings sent; `reset` names settings that go back to their start.
  z.object({ type: z.literal('effect.set'), id: sid.optional(), effect: effectNameSchema.optional(), ...z.object(run).partial().shape, sceneId: sid.optional(), params: effectParamsSchema.optional(), reset: z.array(z.string().max(40)).max(20).optional(), why: z.string().max(160).optional() }).strict(),
  z.object({ type: z.literal('effect.move'), id: sid, ...run, sceneId: sid.optional() }).strict(),
  z.object({ type: z.literal('effect.clear'), id: sid }).strict(),
  // Phase 1: a part of his take at 1.15x, 1.2x or 1.25x, or back at Normal (null) (edit-speed.js).
  z.object({ type: z.literal('speed.range'), takeId: sid, firstWord: wordIndex, lastWord: wordIndex, speed: z.union(RANGE_SPEEDS.map((s) => z.literal(s))).nullable() }).strict(),
  // Another opening (opening-move.js). 'straight': `lineId` is the first sentence, whose greeting goes; else the sentence that goes first.
  // skipGreeting: with 'result', the greeting he starts with leaves too (opening-greeting.js).
  z.object({ type: z.literal('opening.use'), kind: z.enum(['result', 'straight', 'own']), lineId: sid, skipGreeting: z.literal(true).optional() }).strict(),
  // Editor 3a + 3b: mix.set (voice / music / effects levels) and caption.place (Auto / Top / Middle / Bottom); edit-controls.js.
  ...controlCommandSchemas,
]);

export const sameProject = (a, b) => canonicalJson(a) === canonicalJson(b);
export function checkedPackage(pkg) {
  const checked = validatePackage(pkg);
  if (!checked.ok) throw invalid('This edit would make the project invalid', checked.issues);
  return checked.value;
}
/** What the draft tells him about the package: its edit notes and the sentences of the captions to check. */
const noticesOf=(pkg)=>[...(pkg.editNotes??[]).map(n=>n.message),...captionNotices(pkg)];
/** The plan with one line decided. His recording may lose any sentence but the last one; a script keeps one of each point, and the page offers the script then. */
function decided(pkg, takePlan, lineId, decision) {
  if (decision) assertNoInsertOnLine(pkg, lineId);
  try {
    return decideLine(takePlan, lineId, decision, { whole: isRecordingOrigin(pkg) });
  } catch (err) {
    throw err.details?.rule === 'onlyOfPoint' ? invalid(`This is the only sentence of point ${err.details.point} of your script.`, err.details) : err;
  }
}
/** The same for one line of `lines.decision`: a refusal names the line, but a rule of the whole video does not. */
function decideNamed(pkg, takePlan, lineId, decision) {
  try {
    return decided(pkg, takePlan, lineId, decision);
  } catch (err) {
    const line = takePlan.lines?.find((l) => l.id === lineId);
    throw line && !err.details?.rule ? invalid(`"${line.text.slice(0, 60)}": ${err.message}`) : err;
  }
}

export function createEditProject(pkg) { const value=checkedPackage(structuredClone(pkg)); const notices=noticesOf(value); return {package:value,...(notices.length?{notices}:{})}; }
export function parseEditorCommand(command) {
  const parsed = editorCommandSchema.safeParse(command);
  if (!parsed.success) throw invalid('The editor command is invalid', parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message })));
  return parsed.data;
}

function point(pkg, id) {
  const i = pkg.scenes.findIndex(s => s.id === id);
  if (i < 0) throw notFound('Point');
  return { scene: pkg.scenes[i], index: i };
}
function plan(pkg) {
  if (!pkg.takePlan) throw invalid('Choose the takes first before changing their lines or pace');
  return pkg.takePlan;
}
function followScenes(pkg) {
  const ids = new Set(pkg.scenes.map(s => s.id));
  if (pkg.storyboard) {
    pkg.storyboard.scenes = pkg.scenes.flatMap(s => pkg.storyboard.scenes.filter(x => x.sceneId === s.id));
    pkg.storyboard.approvedAt = null;
  }
  if (pkg.coldOpen && !ids.has(pkg.coldOpen.sceneId)) pkg.coldOpen = null;
  if (pkg.sourceCards) pkg.sourceCards = pkg.sourceCards.filter(c => ids.has(c.sceneId));
  if(pkg.editSettings?.transforms)pkg.editSettings.transforms=pkg.editSettings.transforms.filter(t=>ids.has(t.sceneId));
  if(pkg.editNotes)pkg.editNotes=pkg.editNotes.filter(n=>ids.has(n.sceneId));
  if (!pkg.takePlan) return;
  const p = pkg.takePlan;
  p.points = pkg.scenes.flatMap(s => p.points.filter(x => x.sceneId === s.id));
  if (p.lines) {
    p.lines = pkg.scenes.flatMap(s => p.lines.filter(x => x.sceneId === s.id));
    const lineIds = new Set(p.lines.map(l => l.id));
    p.pieces = []; // The next join rebuilds neighbouring cuts from the selected source words.
    if (p.leftOut) p.leftOut = p.leftOut.filter(l => lineIds.has(l.lineId));
    if (p.lineChoices) p.lineChoices = p.lineChoices.filter(l => lineIds.has(l.lineId));
  }
}

/** The package with another opening. The pick is worked out again here: only the kind and the sentence come from the page. */
function withOpening(pkg, { kind, lineId, skipGreeting }, context) {
  assertEdited(pkg);
  if (plan(pkg).engine !== 'lines') throw invalid('This project uses point-level take choices');
  if (skipGreeting && kind !== 'result') throw refuse('none');
  const takes = context.takeSources ?? [];
  const wordsByTake = Object.fromEntries(takes.map((t) => [t.id, t.words]));
  if (kind === 'straight') {
    const cut = straightCut(pkg, wordsByTake);
    if (!cut || lineId !== firstLine(pkg).id) throw refuse('none');
    return withTrueHook(pkg, applyEditorCommand({ package: pkg }, cut, { ...context, takeWords: wordsByTake[cut.takeId] }).project.package);
  }
  if (kind === 'result' && !resultPicks(pkg, wordsByTake).some((p) => p.lineId === lineId)) throw refuse('none');
  const greeting = skipGreeting ? greetingOf(pkg, wordsByTake, lineId) : null;
  if (skipGreeting && !greeting) throw refuse('none');
  if (greeting?.code) throw stays(greeting.code);
  const moved = withTrueHook(pkg, moveToFront(pkg, lineId, takes));
  followScenes(moved);
  followRemoved(moved);
  effectsRemoved(moved);
  if (!greeting) return moved;
  const cut = (next, command) => applyEditorCommand({ package: next }, command, { ...context, takeWords: wordsByTake[command.takeId] }).project.package;
  return greetingCuts(greeting, namesAfter(pkg, lineId)).reduce(cut, moved);
}

/** context.takeWords validates an exclusion against saved source words; context.takeLimit bounds typed ranges. */
export function applyEditorCommand(project, input, context = {}) {
  const command = parseEditorCommand(input);
  const next = structuredClone(project);
  let pkg = next.package;
  switch (command.type) {
    case 'words.cut': pkg.takePlan = applyWordCut(plan(pkg), command, { ...context, inserts: pkg.editSettings?.inserts ?? [] }); break;
    case 'insert.set': pkg = setInsert(pkg, command, context); break;
    case 'insert.clear': pkg = clearInsert(pkg, command, context); break;
    case 'effect.set': pkg = setEffect(pkg, command, context); break;
    case 'effect.move': pkg = moveEffect(pkg, command, context); break;
    case 'effect.clear': pkg = clearEffect(pkg, command, context); break;
    case 'speed.range':
      assertCuesFollow(pkg, 'Reset custom caption timings before changing the speed of a part');
      pkg.takePlan = applySpeedRange(plan(pkg), command, context);
      break;
    case 'mix.set': pkg = setMix(pkg, command); break; // editor 3b
    case 'caption.place': pkg = placeCaptions(pkg, command); break; // editor 3a
    case 'caption.line': pkg = applyCaptionLine(pkg, command, context); break;
    case 'point.move': {
      assertCuesFollow(pkg, 'Reset custom caption timings before changing the point order');
      const { index } = point(pkg, command.sceneId);
      if (command.toIndex >= pkg.scenes.length) throw invalid('Move the point inside this project');
      if (index === command.toIndex) break;
      if (index === 0 || command.toIndex === 0) throw invalid('The hook stays first');
      if (pkg.scenes.at(-1).role === 'cta' && (index === pkg.scenes.length - 1 || command.toIndex === pkg.scenes.length - 1)) throw invalid('The call to action stays last');
      const [scene] = pkg.scenes.splice(index, 1);
      pkg.scenes.splice(command.toIndex, 0, scene);
      followScenes(pkg);
      break;
    }
    case 'point.remove': {
      assertCuesFollow(pkg, 'Reset custom caption timings before removing a point');
      const { index } = point(pkg, command.sceneId);
      if (index === 0) throw invalid('The hook stays first');
      if (pkg.scenes.length <= 3) throw invalid('A project keeps at least three points');
      pkg.scenes.splice(index, 1);
      const used = new Set(pkg.scenes.flatMap(s => s.claimIds));
      pkg.claims = pkg.claims.filter(c => used.has(c.id));
      followScenes(pkg);
      followRemoved(pkg);
      effectsRemoved(pkg);
      break;
    }
    case 'opening.use': pkg = withOpening(pkg, command, context); break;
    case 'point.split': { const { sceneIds: [left, right] } = splitPoint(pkg,command.sceneId,command.wordIndex,context); followSplit(pkg, command.sceneId, left, right); effectsSplit(pkg, command.sceneId, left, right); break; }
    case 'point.duplicate': { const { sceneId: copy } = duplicatePoint(pkg,command.sceneId); followDuplicate(pkg, command.sceneId, copy); effectsDuplicated(pkg, command.sceneId, copy); break; }
    case 'scene.clip': {
      const {assetId,target}=clipSource(pkg,command.sceneId);
      if(context.verifiedClip !== assetId || !(context.clipLimit>0))throw invalid('Measure this source clip before setting its in/out points');
      const end=command.clipEnd ?? context.clipLimit;
      if(command.clipStart>=end || end>context.clipLimit+0.001)throw invalid('The clip in/out points must be inside its measured duration');
      target.clipStart=command.clipStart;
      if(command.clipEnd===undefined)delete target.clipEnd;
      else target.clipEnd=command.clipEnd;
      if(pkg.storyboard)pkg.storyboard.approvedAt=null;
      break;
    }
    case 'line.decision':
      pkg.takePlan = rememberShort(rememberKept(decided(pkg, plan(pkg), command.lineId, command.decision), [command.lineId], command.decision), [command.lineId], command.decision);
      break;
    case 'lines.decision': {
      const takePlan = command.lineIds.reduce((p, lineId) => decideNamed(pkg, p, lineId, command.decision), plan(pkg));
      // Between the short version and the full one nothing is answered: what the full one asks is asked there again.
      pkg.takePlan = rememberShort(command.short ? takePlan : rememberKept(takePlan, command.lineIds, command.decision), command.lineIds, command.decision, command.short);
      break;
    }
    case 'take.switch': {
      const p = plan(pkg);
      const target = p.points.find(x => x.sceneId === command.sceneId);
      if (!target) throw notFound('Take point');
      const choices = [{ takeId: target.takeId, start: target.start, end: target.end, score: target.score, added: [...target.added, ...target.drop], ...(target.said ? { said: target.said } : {}) }, ...target.alternatives];
      const chosen = choices.find(c => c.takeId === command.takeId && Math.abs(c.start - command.start) < 0.001 && Math.abs(c.end - command.end) < 0.001);
      if (!chosen || chosen.end <= chosen.start) throw invalid('Choose one of this point\'s measured takes');
      if (p.engine === 'lines') throw invalid('This project chooses takes line by line; use a measured line candidate instead of a whole-point switch');
      const { said: _old, ...rest } = target;
      const replacement = { ...rest, takeId: chosen.takeId, start: chosen.start, end: chosen.end, score: chosen.score, why: 'Chosen in the editor', added: chosen.added, drop: [], alternatives: choices.filter(c => c !== chosen), ...(chosen.said ? { said: chosen.said } : {}) };
      p.points = p.points.map(x => x === target ? replacement : x);
      break;
    }
    case 'line.take': {
      const p = plan(pkg);
      if (p.engine !== 'lines') throw invalid('This project uses point-level take choices');
      const target = p.lines?.find(l => l.id === command.lineId);
      if (!target) throw notFound('Line');
      const words = context.takeWords;
      if (!Array.isArray(words) || command.lastWord < command.firstWord || !words[command.firstWord] || !words[command.lastWord]) throw invalid('Choose a measured range of source words for this line');
      const selected = words.slice(command.firstWord, command.lastWord + 1);
      if (selected.some(w => w.est)) throw invalid('A line choice needs measured words, not estimated timing');
      const candidate = chooseStoryFromTranscripts([{...target,tokens:tokensOf(target.text)}],[{id:command.takeId,words:selected}],tokensOf).lines[0];
      if (candidate?.status !== 'kept' || !(candidate.end > candidate.start)) throw invalid('These source words do not contain this line; choose its complete telling');
      p.lineChoices = [...(p.lineChoices ?? []).filter(c => c.lineId !== target.id),{lineId:target.id,takeId:command.takeId,start:candidate.start,end:candidate.end}];
      p.lines = p.lines.map(({check,...l}) => l.id !== target.id ? {...l,...(check ? {check} : {})} : {...l,...savedCheck(candidate.check),takeId:command.takeId,start:candidate.start,end:candidate.end,coverage:candidate.coverage,why:'Chosen in the editor',...(l.status === 'missing' ? {status:'kept'} : {})});
      p.pieces = [];
      followLineTake(pkg, target, { takeId: command.takeId, firstWord: command.firstWord, words: selected });
      effectsRetaken(pkg, target, { takeId: command.takeId, firstWord: command.firstWord, words: selected });
      const first = p.lines.find(l => l.sceneId === target.sceneId && l.status === 'kept');
      if (first) p.points = p.points.map(pt => pt.sceneId === target.sceneId ? {...pt,takeId:first.takeId,start:first.start,end:first.end} : pt);
      break;
    }
    case 'take.exclude': {
      const p = plan(pkg);
      if(p.engine !== 'lines')throw invalid('Plan the takes line by line before excluding source words; point-based joins cannot apply word exclusions');
      let ranges = command.ranges;
      if (ranges !== undefined && (command.firstWord !== undefined || command.lastWord !== undefined)) throw invalid('Choose word indices or typed ranges, not both');
      if (ranges === undefined) {
        const words = context.takeWords;
        if (!Array.isArray(words) || command.firstWord === undefined || command.lastWord === undefined || command.lastWord < command.firstWord || !words[command.firstWord] || !words[command.lastWord]) throw invalid('Choose a complete range of measured source words');
        const prior = p.takeExcludes?.find(x => x.takeId === command.takeId)?.ranges ?? [];
        ranges = [...prior, { from: words[command.firstWord].start, to: words[command.lastWord].end }];
      }
      if (ranges.length > 100 || ranges.some(r => !(r.to > r.from) || r.to > (context.takeLimit ?? 0) + 0.001)) throw invalid('An excluded range must be inside the measured take');
      const sorted = ranges.map(r => ({ ...r })).sort((a,b) => a.from - b.from);
      const merged = [];
      for (const r of sorted) {
        const last = merged.at(-1);
        if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
        else merged.push(r);
      }
      p.takeExcludes = [...(p.takeExcludes ?? []).filter(x => x.takeId !== command.takeId), { takeId: command.takeId, ranges: merged }];
      break;
    }
    case 'pace.set': plan(pkg).speed = command.speed; break;
    case 'pauses.set': {
      const p = plan(pkg);
      p.pauseScales = { ...p.pauseScales, ...(command.face !== undefined ? { face: command.face } : {}), ...(command.broll !== undefined ? { broll: command.broll } : {}) };
      break;
    }
    case 'scene.layout': {
      const { scene, index } = point(pkg, command.sceneId);
      if (index === 0 && command.layout !== 'face') throw invalid('The opening keeps your face clear');
      if (command.layout !== 'face' && !scene.broll && scene.visual.type !== 'media') throw invalid('Choose the point\'s clip, screen or motion card first');
      scene.layout = command.layout === 'split' ? 'split' : 'face';
      scene.shot = command.layout === 'cutaway' ? 'cutaway' : 'face';
      if (pkg.storyboard) pkg.storyboard.approvedAt = null;
      break;
    }
    case 'scene.look': {
      // As the storyboard's face choice leaves a point (applyChoice): no clip, layout face, no shot; his pick is kept for "make it again".
      const { scene } = point(pkg, command.sceneId);
      delete scene.broll;
      delete scene.shot;
      scene.layout = 'face';
      if (pkg.storyboard) {
        pkg.storyboard.scenes = pkg.storyboard.scenes.map(s => s.sceneId === scene.id ? { ...s, kind: 'face', by: 'owner', why: 'Your face, as you asked.', notes: [] } : s);
        pkg.storyboard.approvedAt = null;
      }
      break;
    }
    case 'style.set': pkg.cardStyle = command.cardStyle; break;
    case 'captions.set': {
      const { type: _type, cues, ...patch } = command;
      pkg.editSettings ??= {};
      const previous = pkg.editSettings.captions ?? {};
      const value = { ...previous, ...patch };
      if (cues === null) delete value.cues;
      else if (cues !== undefined) {
        if (new Set(cues.flatMap((c) => (c.id ? [c.id] : []))).size !== cues.filter((c) => c.id).length) throw invalid('Each caption needs its own id');
        value.cues = anchorSaved(previous.cues ?? [], cues, context.captionAnchoring);
      }
      // the order of what was SENT (the shown list): the stored times of anchored captions are only a cache and may repeat
      if ((cues ?? []).some((c,i) => i > 0 && c.start < cues[i - 1].end)) throw invalid('Caption cues must be ordered without overlap');
      pkg.editSettings.captions = value;
      break;
    }
    case 'caption.position': {
      pkg.editSettings ??={};
      pkg.editSettings.captions ??={};
      pkg.editSettings.captions.position={x:command.x,y:command.y,scale:command.scale ?? pkg.editSettings.captions.position?.scale ?? 1};
      break;
    }
    case 'motion.control': {
      const {scene}=point(pkg,command.sceneId);
      if(scene.broll?.kind!=='motion')throw invalid('Only a motion card body can move; the presenter, evidence and watermarks stay protected');
      pkg.editSettings ??={};
      const controls=pkg.editSettings.transforms ?? [];
      const previous=controls.find(c=>c.sceneId===command.sceneId) ?? {sceneId:command.sceneId,x:0.5,y:0.5,scale:1,opacity:1,keyframes:[]};
      const {type:_type,...patch}=command;
      pkg.editSettings.transforms=[...controls.filter(c=>c.sceneId!==command.sceneId),{...previous,...patch}];
      if(pkg.storyboard)pkg.storyboard.approvedAt=null;
      break;
    }
    case 'music.set': {
      const { type: _type, ...patch } = command;
      pkg.editSettings ??= {};
      pkg.editSettings.music = { ...pkg.editSettings.music, ...patch, ...(Object.hasOwn(patch, 'assetId') && patch.enabled === undefined ? { enabled: Boolean(patch.assetId) } : {}) };
      break;
    }
    case 'sfx.set': {
      const { type: _type, ...patch } = command;
      pkg.editSettings ??= {};
      pkg.editSettings.sfx = { ...pkg.editSettings.sfx, ...patch };
      break;
    }
    case 'preset.apply': {
      if (command.editSettings.captions?.cues !== undefined) throw invalid('A reusable preset does not include this video\'s caption timings');
      if (command.editSettings.captions?.lines !== undefined) throw invalid('A reusable preset does not include this video\'s caption words');
      if(command.editSettings.transforms !== undefined)throw invalid('A reusable preset does not include this video\'s scene transforms');
      pkg.editSettings = {...pkg.editSettings,...Object.fromEntries(['captions','music','sfx'].filter(k => pkg.editSettings?.[k] || command.editSettings[k]).map(k => [k,{...pkg.editSettings?.[k],...command.editSettings[k]}])),...(command.editSettings.mix ? {mix:command.editSettings.mix} : {})};
      // A kept look that names no style was of a video in the plain one, or his Setup's: the style a new video starts with gives way to it.
      if (command.editSettings.captions && command.editSettings.captions.highlightStyle === undefined && pkg.editSettings.captions.highlightStyle === NEW_VIDEO_LOOK) {
        const { highlightStyle: _starting, ...captions } = pkg.editSettings.captions;
        pkg.editSettings = { ...pkg.editSettings, captions };
      }
      if (command.cardStyle !== undefined) pkg.cardStyle = command.cardStyle;
      break;
    }
    case 'caption.override': {
      // Slice 4 (M2): store one override entry per cueIndex; replace any existing entry for the
      // same index. Validate that the resulting time ranges do not overlap across all overrides.
      // Minimum cue length: 800 ms (matches MIN_CUE = 0.8 s in src/media/captions.js).
      const MIN_CAPTION_MS = 800;
      if (command.endMs - command.startMs < MIN_CAPTION_MS) throw invalid(`A caption must be at least ${MIN_CAPTION_MS / 1000} seconds long so it can be read comfortably (MIN_CUE = 0.8 s)`);
      // Gap 2 (M2 Slice 4): refuse the command when no render exists yet. editorCaptions returns
      // source:'not-rendered' when neither editSettings.captions.cues nor a render SRT is available.
      // The UI shows cue rows only after a render, so this state means the creator has not yet
      // rendered — they must render first to get real cue positions to edit.
      if (context.captionSource === 'not-rendered') throw invalid('Render the video first, then edit captions');
      // Early-rejection: neighbour overlap and out-of-video checks when cues are available.
      // context.cues comes from commandContext → editorCaptions; context.duration from latestRender.
      if (context?.cues?.length) {
        const i = command.cueIndex;
        const startS = command.startMs / 1000;
        const endS = command.endMs / 1000;
        const prev = context.cues[i - 1];
        if (prev && startS < prev.end - 0.001) {
          const gap = (prev.end - startS).toFixed(1);
          throw invalid(`This caption overlaps the previous one (${gap} s). Previous caption ends at ${prev.end.toFixed(2)} s — place this one after ${prev.end.toFixed(2)} s.`);
        }
        const nextCue = context.cues[i + 1];
        if (nextCue && endS > nextCue.start + 0.001) {
          const gap = (endS - nextCue.start).toFixed(1);
          throw invalid(`This caption overlaps the next one (${gap} s). Next caption starts at ${nextCue.start.toFixed(2)} s — place this one before ${nextCue.start.toFixed(2)} s.`);
        }
        if (context.duration != null && endS > context.duration + 0.001) {
          throw invalid(`This caption extends beyond the video — video is ${context.duration.toFixed(2)} s long, but the override ends at ${endS.toFixed(2)} s.`);
        }
      }
      pkg.editSettings ??= {};
      const current = pkg.editSettings.captionOverride ?? [];
      const { type: _type, ...entry } = command;
      // Attach anchor fields so the override can be matched by text after cue regeneration.
      // sourceCue is available only when commandContext supplied cues (editorCaptions succeeded).
      const sourceCue = context?.cues?.[command.cueIndex];
      if (sourceCue) {
        entry.anchorText = normalizeAnchor(sourceCue.text);
        entry.anchorStartMs = Math.round(sourceCue.start * 1000);
      }
      const filtered = current.filter((o) => o.cueIndex !== command.cueIndex);
      const next = [...filtered, entry];
      // Sort by startMs and check for time overlap between any two overrides.
      const sorted = [...next].sort((a, b) => a.startMs - b.startMs);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].startMs < sorted[i - 1].endMs) throw invalid('Caption overrides must not overlap in time; adjust the surrounding overrides first');
      }
      pkg.editSettings.captionOverride = next;
      break;
    }
    case 'voice.pick': {
      // Requires an explicit voice engine — prevents silent state on a sapi/kokoro video.
      if (!pkg.voice) throw invalid('Configure a voice engine before picking candidates');
      const prior = (pkg.voice.pickedSeeds ?? []).filter(p => p.unitId !== command.unitId);
      pkg.voice = { ...pkg.voice, pickedSeeds: [...prior, { unitId: command.unitId, seed: command.seed }] };
      break;
    }
    case 'asset.relink': {
      if (context.verifiedReplacement !== command.replacementAssetId) throw invalid('Verify the replacement media before relinking it');
      let replaced = 0;
      const replace = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key,child] of Object.entries(value)) {
          if (['assetId','takeId','narrationAssetId'].includes(key) && child === command.assetId) { value[key] = command.replacementAssetId; replaced += 1; }
          else if (child && typeof child === 'object') replace(child);
        }
      };
      replace(pkg);
      if (!replaced) throw invalid('This project does not use that missing asset');
      break;
    }
    // [slice2-word-trim] M2 Slice 2 — word-boundary trim using the existing takeExcludes mechanism.
    case 'trim.atWord': {
      const p = plan(pkg);
      if (p.engine !== 'lines') throw invalid('Plan the takes line by line before trimming at a word boundary');
      const scene = pkg.scenes[command.sceneIndex];
      if (!scene) throw notFound('Scene');
      const pt = p.points.find(x => x.sceneId === scene.id);
      if (!pt) throw notFound('Take point for this scene');
      const { trimTakeId, trimWords, trimPointStart, trimPointEnd } = context;
      if (!trimTakeId || !Array.isArray(trimWords)) throw invalid('Load the scene\'s take words before trimming at a word boundary');
      const word = trimWords[command.wordIndex];
      if (!word) throw invalid('Choose a word within this scene\'s transcript');
      // [slice2-word-trim] Issue 1: validate the word is within the scene's window in the transcript clock.
      const eps = 0.001;
      if (word.start < pt.start - eps || word.end > pt.end + eps) {
        throw invalid('Choose a word within this scene\'s window of the take (word is outside the scene window in the transcript clock)');
      }
      const from = command.side === 'end' ? word.end : trimPointStart;
      const to   = command.side === 'end' ? trimPointEnd : word.start;
      if (!(to > from)) throw invalid('The trim range is empty; choose a different word or side');
      // [slice2-word-trim] Merge first, then check lines against the FINAL merged set.
      // Issue 1 fix: replace `last.to = ...` (mutation of pushed object) with a new object.
      const prior  = p.takeExcludes?.find(x => x.takeId === trimTakeId)?.ranges ?? [];
      const sorted = [...prior, { from, to }].map(r => ({ ...r })).sort((a, b) => a.from - b.from);
      const merged = [];
      for (const r of sorted) {
        const last = merged.at(-1);
        if (last && r.from <= last.to) {
          // Issue 1: create a new object instead of mutating the already-pushed last.
          merged[merged.length - 1] = { ...last, to: Math.max(last.to, r.to) };
        } else {
          merged.push({ ...r });
        }
      }
      // Issue 2 fix: check every kept line for the scene against the FINAL merged exclude set,
      // not just the new range. Two trims whose union covers a line must also require confirmDropLine.
      if (p.lines) {
        const droppedLines = p.lines.filter(l =>
          l.sceneId === scene.id && l.status === 'kept' &&
          merged.some(r => l.start >= r.from - eps && l.end <= r.to + eps)
        );
        if (droppedLines.length > 0 && !command.confirmDropLine) {
          const names = droppedLines.map(l => `"${l.text.slice(0, 40)}"`).join(', ');
          throw invalid(`This trim removes a complete story line: ${names}. Pass confirmDropLine: true to confirm.`);
        }
      }
      p.takeExcludes = [...(p.takeExcludes ?? []).filter(x => x.takeId !== trimTakeId), { takeId: trimTakeId, ranges: merged }];
      break;
    }
  }
  settleCues(project.package, pkg);
  settleEffects(project.package, pkg);
  // Another opening gives the sentences new names, and what is about them has them already (withLineNames).
  next.package = checkedPackage(settleMarks(command.type === 'opening.use' ? pkg : project.package, pkg));
  const notices = noticesOf(next.package);
  if(notices.length)next.notices=notices;
  else delete next.notices;
  return { project: next, command };
}
