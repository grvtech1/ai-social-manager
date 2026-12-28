// Persistent local drafts. Every change uses compare-and-swap; versions/jobs change only on Apply.
import { applyEditorCommand, createEditProject, editorCommandSchema, parseEditorCommand, sameProject } from './edit-project.js';
import fs from 'node:fs';
import { addVersion, currentVersion, getItem, getVersion, latestRender } from './store.js';
import { editorCaptions } from './editor-preview.js';
import { followVersion, refusalOf } from './draft-follow.js';
import { makeUnchanged, startNext } from './make-video.js';
import { editorSourcePackage } from './editor-source.js';
import { beforeFirstJoin, editorSource } from './editor-source.js';
import { withPauseRule } from './pause-rule.js';
import { savedTranscript } from '../media/transcript.js';
import { getSettings } from '../core/settings.js';
import { applyTranscriptAligned } from '../cloud/align-hindi.js';
import { canonicalJson, newId, nowIso, parseJson, sha256File } from '../core/util.js';
import { paths } from '../config.js';
import { insideDir } from '../core/safe-paths.js';
import { clipSource } from './edit-timeline.js';
import { probe } from '../media/ffmpeg.js';
import { recordCleanupApply, cleanupResetMarker } from './cleanup-results.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { BATCH_KINDS, MAX_DRAFT_BYTES, MAX_HISTORY, appendEntries, batchEntry, checkBatch, checkEntries, failedAt, fitBytes, historyItems, moveCursor, stepDetail } from './edit-history.js';
import { historyContext } from './edit-history-context.js';
import { bakedNotice } from './baked.js';
import { assertReelFile, finishedReelOf, keepReel } from './finished-reel.js';
import { withChangedFiles } from './line-facts.js';
import { withoutEmptyPoints } from './empty-points.js';
import { insertNotes } from './insert-notes.js';
import { assertPlaceFree, measureOver, overFile } from './over-words.js';
import { assertOverDrawn, openingTakes } from './opening-context.js';
import { looseEndNotes } from './loose-end-notes.js';
import { assertBehindOff, effectNotes, effectsOf } from './edit-effects.js';
import { captionSaveContext, withAnchoredLegacyCues } from './caption-anchor-context.js';
import { DRAFT_REFUSED_STATES } from '../media/locked-states.js';
import { correctedCaptions } from './caption-words.js';
import { learnWords } from './word-fixes.js';
import { respelledClip, withLinks } from './respelled-clip.js';

const MUTATING_JOBS = new Set(['content.render', 'content.preview', 'content.regenerate', 'takes.join', 'takes.plan', 'takes.from_recording', 'content.storyboard', 'voice.candidates.join']);
function json(value) { return JSON.stringify(value); }
function readRow(db, id) { return db.get('SELECT * FROM edit_drafts WHERE content_id = ?', id); }

/** `insertNotes` (why a card of the draft is not in the video): computed on every read of the draft, never saved; absent when there is nothing to say. */
function cardNotes(db, row, project, version) {
  if (!db || row.base_version_id !== version?.id || !project.package.editSettings?.inserts?.length) return {};
  const notes = insertNotes({ db, settings: getSettings(db), version, pkg: withoutEmptyPoints(project.package), contentId: row.content_id });
  return notes.length ? { insertNotes: notes } : {};
}

/** `looseEnds` (a kept sentence that leans on a cut one): computed and left out in the same way. */
const looseNotes = (db, row, project, version) => (db && row.base_version_id === version?.id ? looseEndNotes(db, row.content_id, project.package) : {});

/** What decides whether an effect fits: every effect, the points with their pictures, and the words that are kept. */
const effectCauses = (pkg) => canonicalJson([effectsOf(pkg), pkg.scenes ?? [], pkg.takePlan ?? null]);

/** The reasons the last finished render of this version filed, while what they came from is unchanged. */
function renderedEffectNotes(db, pkg, version) {
  if (!db || !version || !effectsOf(pkg).length || effectCauses(pkg) !== effectCauses(version.package)) return [];
  const row = db.get("SELECT timings_json FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC, rowid DESC LIMIT 1", version.id);
  return parseJson(row?.timings_json, {}).footageNotes ?? [];
}

/**
 * `effectNotes` (effects of the draft that need a look): computed on every read, absent when there is nothing to say. What
 * the words tell comes from edit-effects.js; what only a render can tell (no place, a part not drawn) from the last render.
 */
function effectCardNotes(db, project, version) {
  const known = effectNotes(project.package);
  const notes = [...known, ...renderedEffectNotes(db, project.package, version).filter((n) => !known.some((k) => k.id === n.id))];
  return notes.length ? { effectNotes: notes } : {};
}

// A slider sends one setting of one effect many times: those steps are one Undo step while each follows the last this soon.
const SLIDE_MS = 3000;
const settingOf = (c) => (c.type === 'effect.set' && c.id && c.params && !c.takeId ? `${c.id} ${c.effect ?? ''} ${Object.keys(c.params).sort().join()}` : null);
const slides = (entry, command) => Boolean(entry) && !entry.batch && !entry.sealed && settingOf(command) !== null && settingOf(command) === settingOf(entry.command)
  && Date.now() - Date.parse(entry.at) <= SLIDE_MS;

/** The log after one command: a slider step takes the place of the one before it, and leaves no step when it ends where it began. */
function logged(entries, cursor, command, before, after) {
  const last = cursor === entries.length ? entries.at(-1) : null; // after an Undo, the next step stands on its own
  const at = nowIso();
  if (!slides(last, command)) return appendEntries(entries, cursor, [{ command, before, after, at }]);
  const earlier = entries.slice(0, -1);
  return sameProject(last.before, after) ? earlier : appendEntries(earlier, earlier.length, [{ command, before: last.before, after, at }]);
}

function decode(row, version, db = null) {
  let project, base, commands;
  try {
    project = JSON.parse(row.project_json);
    base = JSON.parse(row.base_json);
    commands = JSON.parse(row.commands_json);
    if (!project?.package || !base?.package || !Array.isArray(commands) || !Number.isSafeInteger(row.rev) || !Number.isSafeInteger(row.cursor) || row.cursor < 0 || row.cursor > commands.length || commands.length > MAX_HISTORY) throw new Error('invalid draft');
    checkEntries(commands);
  } catch {
    const error=conflict('This saved draft cannot be read', 'Reset the draft to the current saved version. Your saved versions and original media are unchanged.');
    error.details={rev:row.rev,resettable:Number.isSafeInteger(row.rev)};
    throw error;
  }
  return {
    rev: row.rev, baseVersionId: row.base_version_id, project,
    canUndo: row.cursor > 0, canRedo: row.cursor < commands.length,
    dirty: !sameProject(project, base), stale: row.base_version_id !== version?.id,
    updatedAt: row.updated_at,
    history: historyItems(commands, row.cursor),
    ...bakedNotice(version, Boolean(db && version && finishedReelOf(db, version.id))),
    ...cardNotes(db, row, project, version),
    ...looseNotes(db, row, project, version),
    ...effectCardNotes(db, project, version),
  };
}

function requireVersion(db, id) {
  const version = currentVersion(db, id);
  if (!version) throw conflict('Create the script before opening its editor');
  return version;
}
function createRow(db, id, version) {
  const project = createEditProject(version.package);
  const at = nowIso();
  db.run('INSERT INTO edit_drafts (content_id, base_version_id, rev, project_json, base_json, commands_json, cursor, updated_at) VALUES (?, ?, 0, ?, ?, ?, 0, ?)', id, version.id, json(project), json(project), '[]', at);
  return readRow(db, id);
}

/**
 * A version made outside Edit would leave his unsaved changes there behind (Edit takes no step on a draft of an older
 * version): refused while there are some. A draft that is stale already loses nothing more; an unreadable one holds nothing.
 */
export function assertEditSaved(db, id) {
  const row = readRow(db, id);
  if (!row || row.base_version_id !== currentVersion(db, id)?.id) return;
  const project = parseJson(row.project_json, null);
  const base = parseJson(row.base_json, null);
  if (project && base && !sameProject(project, base)) throw conflict('You have changes in Edit that are not saved', 'Open Edit, save or reset them, then do this again.');
}

export function getEditorDraft(db, id) {
  return db.tx(() => {
    const version = requireVersion(db, id);
    const { row, said } = followVersion(db, readRow(db, id) ?? createRow(db, id, version), version); // a version from another screen
    return { ...decode(row, version, db), ...said };
  });
}

/** The draft as it stands, only read: { rev, baseVersionId, package }, or null. A version of another screen is followed, and told, by getEditorDraft. */
export function draftAsIs(db, id) {
  const row = readRow(db, id);
  const pkg = parseJson(row?.project_json, null)?.package;
  return pkg ? { rev: row.rev, baseVersionId: row.base_version_id, package: pkg } : null;
}

/** `said` goes into the answer of the step (draft-follow.js). */
function checkedRow(db, id, rev, { allowStale = false, allowDamaged = false, cleanOnly = false, commands = [] } = {}) {
  if (!Number.isSafeInteger(rev) || rev < 0) throw invalid('Send the revision of the draft you opened');
  const version = requireVersion(db, id);
  const found = readRow(db, id);
  if (!found) throw conflict('Open the editor draft first');
  if (found.rev !== rev) throw conflict('This draft changed in another window', 'Reload the draft before editing again. Your saved work has not been overwritten.');
  const { row, said, reread } = allowStale ? { row: found, said: {} } : followVersion(db, found, version, { cleanOnly, commands });
  // The throw takes the move back with it: the next read makes it again and says what happened.
  if (reread) throw conflict('This video was changed on another screen', 'Check the page, then do this again. Nothing of yours is lost.');
  if (!allowStale && row.base_version_id !== version.id) throw conflict(refusalOf(said.conflicts), 'Reset this draft to the new version, or keep it open while you inspect your saved history.');
  if (!allowDamaged) decode(row, version);
  return { row, version, said };
}

function persist(db, id, row, project, commands, cursor, extra = {}) {
  const encoded = { project: json(project), commands: json(commands) };
  if (Buffer.byteLength(encoded.project) + Buffer.byteLength(encoded.commands) > MAX_DRAFT_BYTES) throw invalid('This draft history is full', 'Apply this draft before making more edits.');
  const result = db.run('UPDATE edit_drafts SET rev = rev + 1, project_json = ?, commands_json = ?, cursor = ?, updated_at = ?, base_version_id = ?, base_json = ? WHERE content_id = ? AND rev = ?', encoded.project, encoded.commands, cursor, nowIso(), extra.baseVersionId ?? row.base_version_id, extra.baseJson ?? row.base_json, id, row.rev);
  if (Number(result.changes) !== 1) throw conflict('This draft changed in another window');
  return decode(readRow(db, id), requireVersion(db, id), db);
}

function ownedTake(db, contentId, takeId) {
  const row = db.get("SELECT * FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId, contentId);
  if (!row) throw notFound('A take of this video');
  return { ...row, meta: parseJson(row.meta_json, {}) };
}
function commandContext(db, id, command, prepared, project) {
  if(command.type==='captions.set' && command.cues) {
    const anchoring=captionSaveContext(db,currentVersion(db,id),project.package);
    return anchoring ? {captionAnchoring:anchoring} : {};
  }
  if (command.type === 'opening.use') return { takeSources: openingTakes(db, id, project.package) };
  if(command.type==='point.split') {
    return {takeSources:db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'take_video' LIMIT 30",id).map(row=>({id:row.id,words:savedTranscript(row)?.words ?? []}))};
  }
  if(command.type==='scene.clip') {
    const source=clipAsset(db,id,project.package,command.sceneId);
    const stat=fs.statSync(source.path);
    if(prepared?.verifiedClip!==source.id || prepared.size!==stat.size || prepared.mtimeMs!==stat.mtimeMs)throw invalid('Measure the unchanged source clip before setting its in/out points');
    return prepared;
  }
  if (command.type === 'asset.relink') {
    const {replacement} = relinkAssets(db,id,command);
    const stat=fs.statSync(replacement.path);
    if (prepared?.verifiedReplacement !== replacement.id || prepared.size !== stat.size || prepared.mtimeMs !== stat.mtimeMs) throw invalid('Verify the unchanged replacement file before relinking it');
    return prepared;
  }
  if (command.type.startsWith('take.') || ['line.take', 'words.cut', 'insert.set', 'speed.range'].includes(command.type) || (command.type.startsWith('effect.') && command.takeId)) {
    const take = ownedTake(db, id, command.takeId);
    const transcript = savedTranscript(take);
    return {
      takeWords: transcript?.words ?? [], takeLimit: take.meta.takeLook?.seconds ?? transcript?.words.at(-1)?.end ?? 0,
      ...(command.type === 'insert.set' && command.file ? { overFile: overFile(db, id, command.file.assetId, prepared?.measured) } : {}),
    };
  }
  if (command.type === 'caption.line') {
    const { takeId } = project.package.takePlan?.lines?.find((l) => l.id === command.lineId) ?? {};
    return takeId ? { takeWords: savedTranscript(ownedTake(db, id, takeId))?.words ?? [] } : {};
  }
  if (command.type === 'caption.override') {
    // Slice 4 (M2): supply the computed cues and video duration so applyEditorCommand can reject
    // neighbour-cue overlaps and out-of-video times at command time rather than at render time.
    // Gracefully degrades when no render exists yet — those checks are still enforced at render
    // time (as a safety net that skips rather than fails the render).
    let cueResult = null;
    try { cueResult = editorCaptions(db, id); } catch { /* no cues available: command-time spatial checks are skipped */ }
    if (cueResult?.waiting) throw invalid(cueResult.waiting, 'Try again in a moment.'); // the caption numbers are the shown list: none is known now
    try {
      const render = latestRender(db, cueResult.versionId);
      return { cues: cueResult.cues, duration: render?.duration_s ?? null, captionSource: cueResult.source };
    } catch {
      return {};   // no cues available — command-time spatial checks will be skipped
    }
  }
  // [slice2-word-trim] M2 Slice 2 — load take words for trim.atWord from the scene's point.
  if (command.type === 'trim.atWord') {
    const scene = project.package.scenes?.[command.sceneIndex];
    if (!scene) return {};
    const pt = project.package.takePlan?.points?.find(p => p.sceneId === scene.id);
    if (!pt) return {};
    const take = ownedTake(db, id, pt.takeId);
    return { trimTakeId: pt.takeId, trimWords: trimTakeWords(db, take), trimPointStart: pt.start, trimPointEnd: pt.end };
  }
  return {};
}
/** The words a trim at a word boundary reads: the take's measured words, on the aligned clock when production.captions.alignedTimes is on. `take` has `.meta`. */
export function trimTakeWords(db, take) {
  const rawWords = savedTranscript(take)?.words ?? [];
  const useAligned = Boolean(getSettings(db).production?.captions?.alignedTimes);
  const aligned = useAligned ? (take.meta.transcriptAligned ?? null) : null;
  return aligned ? applyTranscriptAligned(rawWords, aligned) : rawWords;
}
function assertMusic(db, id, music) {
  if (!music?.assetId) return;
  const asset = db.get("SELECT id FROM assets WHERE id = ? AND kind = 'music' AND (content_id = ? OR content_id IS NULL)", music.assetId, id);
  if (!asset) throw invalid('Choose a music asset from this video or your shared library');
}
export function assertMovableRecording(db, id, pkg) {
  const mode = pkg.presenter?.mode ?? 'none';
  if (['camera','avatar'].includes(mode) && pkg.presenter?.assetId) {
    const asset = db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId);
    if (!pkg.takePlan || !parseJson(asset?.meta_json, {}).joinedFrom) throw conflict('This recording says the points in its recorded order', 'Use takes to change its order; the editor will never move the picture without the matching voice.');
  } else if (db.get("SELECT id FROM assets WHERE content_id = ? AND kind = 'audio_narration' LIMIT 1", id)) {
    throw conflict('Your recorded narration has a fixed order', 'Use takes or a newly approved narration before rearranging its spoken points.');
  }
}

/**
 * One command on a project, with the checks every command gets (a recording's fixed order, music from this video or the library).
 * `author` is made here on the server ('owner' for one command, the batch's `by`): no client field can claim it.
 */
function applyChecked(db, id, project, command, prepared, author = 'owner') {
  if (['point.move','point.remove','point.split','point.duplicate','opening.use'].includes(command.type)) assertMovableRecording(db, id, project.package);
  if (command.type === 'scene.look' && getSettings(db).aiEdit?.proposals !== true) throw invalid('This change is not switched on');
  if (command.type === 'effect.set' && !getSettings(db).production?.footageHim) assertBehindOff(project.package, command);
  if (command.type === 'music.set') assertMusic(db, id, command);
  if (command.type === 'preset.apply') assertMusic(db,id,command.editSettings.music);
  const result = applyEditorCommand(project, command, { ...commandContext(db, id, command, prepared,project), author });
  if (command.type === 'insert.set' && command.file) {
    const pkg = result.project.package;
    assertPlaceFree({ db, settings: getSettings(db), pkg: withoutEmptyPoints(pkg) }, pkg.editSettings.inserts.find((i) => i.takeId === command.takeId && i.fromWord === command.fromWord));
  }
  if (command.type === 'opening.use') assertOverDrawn(db, getSettings(db), project.package, result.project.package);
  return result;
}

export function commandEditorDraft(db, id, rev, input, prepared = {}) {
  const command = parseEditorCommand(input);
  return db.tx(() => {
    const { row, said } = checkedRow(db, id, rev, { commands: [command] });
    const project = JSON.parse(row.project_json);
    const result = applyChecked(db, id, project, command, prepared);
    if (sameProject(project, result.project)) return { ...decode(row, requireVersion(db, id), db), ...said };
    const commands = logged(JSON.parse(row.commands_json), row.cursor, result.command, project, result.project);
    const draft = persist(db, id, row, result.project, commands, commands.length);
    // [slice3-relink] For asset.relink: include both asset ids and sha256 hashes in the audit
    // log so every replacement is traceable without inspecting raw package JSON.
    if (command.type === 'asset.relink') {
      const orig = db.get('SELECT sha256 FROM assets WHERE id = ?', command.assetId);
      const repl = db.get('SELECT sha256 FROM assets WHERE id = ?', command.replacementAssetId);
      db.audit('owner', 'editor.command', id, {
        type: command.type,
        rev: draft.rev,
        assetId: command.assetId,
        replacementAssetId: command.replacementAssetId,
        originalSha256: orig?.sha256 ?? null,
        replacementSha256: repl?.sha256 ?? null,
      });
    } else {
      db.audit('owner', 'editor.command', id, { type: command.type, rev: draft.rev });
    }
    return { ...draft, ...said };
  });
}

/** The effective steps of a batch: a command that changes nothing leaves no step; the first failure names its place in the list. */
function applyBatch(db, id, project, commands, by, prepared) {
  let current = project;
  const steps = [];
  commands.forEach((command, i) => {
    try {
      const result = applyChecked(db, id, current, command, prepared, by); // checkBatch already refused the two kinds that need a server-made file marker
      if (!sameProject(current, result.project)) steps.push({ command: result.command, before: current, after: result.project });
      current = result.project;
    } catch (error) { throw failedAt(i, commands.length, error); }
  });
  return steps;
}

/**
 * N commands as ONE history entry, all or nothing: `{ commands, by: 'owner' | 'rules' | 'ai', why?, expectedRev }`.
 * Same compare-and-swap, stale-version and size rules as one command. If any command fails nothing is written and the
 * error names it ("Command 3 of 4 failed"). Undo and redo move over the whole batch; the oldest entries make room.
 */
export function commandsEditorDraft(db, id, input, { kind = null, summary = null, prepared = {} } = {}) {
  const { commands, by, why } = checkBatch(input);
  // `kind` marks the AI first pass and its inverse (editor-ai-pass.js); it is a server argument, never read from `input`.
  if (kind !== null && !BATCH_KINDS.includes(kind)) throw invalid('Unknown batch kind');
  return db.tx(() => {
    const { row, said } = checkedRow(db, id, input.expectedRev, { commands });
    const steps = applyBatch(db, id, JSON.parse(row.project_json), commands, by, prepared);
    if (!steps.length) return { ...decode(row, requireVersion(db, id), db), ...said };
    const project = steps.at(-1).after;
    const batch = batchEntry(steps, { by, why, at: nowIso(), batchId: newId('bat'), kind });
    const entry = ['cleanup','line-cut','line-cut-undo'].includes(kind) ? { ...batch, summary } : batch;
    const history = fitBytes(appendEntries(JSON.parse(row.commands_json), row.cursor, [entry]), Buffer.byteLength(json(project)));
    if (kind === 'cleanup' && history.length !== row.cursor + 1) throw conflict('Apply your changes first so you can undo the whole clean up.');
    const draft = persist(db, id, row, project, history, history.length);
    db.audit(by, 'editor.batch', id, { types: entry.batch.kinds, by, rev: draft.rev, ...(kind ? { kind } : {}) });
    return { ...draft, ...said };
  });
}

/**
 * One step of the draft's history with its diff (computed here, on demand, never for the whole list) and the draft's `rev`.
 * A plain read, no write transaction. With `rev` (the revision the list was read at) a draft that moved on is a 409, so a
 * stale list never opens a different step.
 */
export function getEditorHistoryItem(db, id, index, rev = null) {
  if (rev !== null && !/^(0|[1-9]\d{0,9})$/.test(String(rev))) throw invalid('Send the revision of the draft you opened');
  const version = requireVersion(db, id);
  const row = readRow(db, id);
  if (!row || !/^(0|[1-9]\d{0,5})$/.test(String(index))) throw notFound('A change in this draft');
  decode(row, version); // an unreadable draft is refused with the same message as the editor read
  if (rev !== null && Number(rev) !== row.rev) throw conflict('This draft changed in another window', 'Reload the draft before opening this change. Your saved work has not been overwritten.');
  const detail = stepDetail(JSON.parse(row.commands_json), Number(index), row.cursor, historyContext(db, id, row.base_version_id));
  if (!detail) throw notFound('A change in this draft');
  return { ...detail, rev: row.rev };
}

function relinkAssets(db,id,command) {
  const original=db.get('SELECT * FROM assets WHERE id = ?',command.assetId);
  const replacement=db.get('SELECT * FROM assets WHERE id = ?',command.replacementAssetId);
  const belongs=a => a && (a.content_id === id || (a.kind === 'music' && a.content_id === null));
  if (!belongs(original) || !belongs(replacement) || original.id === replacement.id || original.kind !== replacement.kind) throw invalid('Relink to the same kind of media owned by this project');
  // [slice3-relink] Sha256 cross-match removed: replacement need not have the same hash
  // as the original. Kind match + duration tolerance (prepareEditorCommand) + file-
  // integrity check (hash matches the replacement's own DB record) are the new gate.
  // A take is one reading: the cuts and word times were made for that very file, so another reading never stands in.
  if (original.kind === 'take_video' && original.sha256 !== replacement.sha256) throw invalid('The cuts were made for the lost take, so only the very same file can take its place');
  if (fs.existsSync(original.path)) throw invalid('The original file is available; relink only missing media');
  if (!replacement.path || !fs.existsSync(replacement.path) || !insideDir(paths.data,fs.realpathSync(replacement.path)) || !fs.statSync(replacement.path).isFile()) throw invalid('Choose an available replacement imported into the app');
  return {original,replacement};
}

/** Only the server can construct the prevalidated marker: posted markers are rejected by the route schema. */
export async function prepareEditorCommand(db,id,input,{probeMedia=probe}={}) {
  const command=parseEditorCommand(input);
  if(command.type==='scene.clip') {
    const source=clipAsset(db,id,getEditorDraft(db,id).project.package,command.sceneId);
    const before=fs.statSync(source.path);
    const duration=Number((await probeMedia(source.path)).format?.duration);
    const after=fs.statSync(source.path);
    if(!Number.isFinite(duration) || duration<=0 || before.size!==after.size || before.mtimeMs!==after.mtimeMs)throw invalid('This clip\'s duration could not be measured reliably');
    return {verifiedClip:source.id,clipLimit:duration,size:after.size,mtimeMs:after.mtimeMs};
  }
  if (command.type === 'insert.set') return { measured: await measureOver(db, command.file, probeMedia) };
  if (command.type !== 'asset.relink') return {};
  const {original,replacement}=relinkAssets(db,id,command);
  const before=fs.statSync(replacement.path);
  const hash=await sha256File(replacement.path);
  const after=fs.statSync(replacement.path);
  if (hash !== replacement.sha256 || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw invalid('The replacement file changed or does not match its saved hash');
  // [slice3-relink] Duration tolerance: if the original stored a durationS in meta_json
  // and the replacement can be probed, the durations must be within ±15 % (min 2 s).
  // Gracefully degrades when original has no stored duration or probing fails.
  const originalMeta=parseJson(original.meta_json,{});
  if(Number.isFinite(originalMeta.durationS) && originalMeta.durationS>0) {
    let repDuration=null;
    try{repDuration=Number((await probeMedia(replacement.path)).format?.duration);}catch{/* probe failed — skip duration check */}
    if(Number.isFinite(repDuration) && repDuration>0) {
      const tolerance=relinkTolerance(originalMeta.durationS);
      if(Math.abs(repDuration-originalMeta.durationS)>tolerance) throw invalid(`Replacement duration (${repDuration.toFixed(1)} s) differs too much from the original (${originalMeta.durationS.toFixed(1)} s); choose a clip of similar length`);
    }
  }
  return {verifiedReplacement:replacement.id,size:after.size,mtimeMs:after.mtimeMs};
}

/** The same for commands sent together: the lengths of the clips they start inside of. A command that is not right is left for the batch to name. */
export async function prepareEditorCommands(db, inputs, { probeMedia = probe } = {}) {
  const measured = {};
  for (const input of inputs) {
    const { success, data } = editorCommandSchema.safeParse(input);
    if (success && data.type === 'insert.set') Object.assign(measured, await measureOver(db, data.file, probeMedia));
  }
  return { measured };
}

/** How many seconds a replacement may differ in length from the missing file (Your files says it before he presses). */
export const relinkTolerance = (seconds) => Math.max(2, seconds * 0.15);

function clipAsset(db,id,pkg,sceneId) {
  const {assetId}=clipSource(pkg,sceneId);
  const asset=db.get('SELECT * FROM assets WHERE id = ?',assetId);
  if(!asset || !['ai_video','stock_video','screen_recording','presenter_video','avatar_video'].includes(asset.kind) || (asset.content_id!==id && asset.content_id!==null))throw invalid('Choose a source video belonging to this project');
  if(!asset.path || !fs.existsSync(asset.path) || !insideDir(paths.data,fs.realpathSync(asset.path)) || !fs.statSync(asset.path).isFile())throw invalid('Relink the missing source video before trimming it');
  return asset;
}

function travel(db, id, rev, direction) {
  return db.tx(() => {
    const { row, version, said } = checkedRow(db, id, rev);
    const commands = JSON.parse(row.commands_json);
    const move = moveCursor(commands, row.cursor, direction);
    if (!move) return { ...decode(row, version, db), ...said };
    // the step he stands on after Undo or Redo is closed: a slider move after it is its own step
    const log = commands.map((entry, i) => (i === move.cursor - 1 ? { ...entry, sealed: true } : entry));
    const draft = persist(db, id, row, move.project, log, move.cursor);
    const cleanup = commands[Math.min(row.cursor, move.cursor)]?.kind === 'cleanup';
    const marker = cleanup ? { kind: direction < 0 ? 'cleanup-undo' : 'cleanup' } : {};
    db.audit('owner', direction < 0 ? 'editor.undo' : 'editor.redo', id, { rev: draft.rev, ...marker });
    return { ...draft, ...said };
  });
}
export const undoEditorDraft = (db,id,rev) => travel(db,id,rev,-1);
export const redoEditorDraft = (db,id,rev) => travel(db,id,rev,1);

export function resetEditorDraft(db, id, rev) {
  return db.tx(() => {
    const { row, version } = checkedRow(db, id, rev, { allowStale: true, allowDamaged: true });
    const project = createEditProject(version.package);
    const draft = persist(db,id,row,project,[],0,{ baseVersionId: version.id, baseJson: json(project) });
    db.audit('owner','editor.reset',id,{ rev:draft.rev, ...cleanupResetMarker(db, id) });
    return draft;
  });
}

function assertNoMutatingJob(db,id) {
  const jobs = db.all("SELECT type, payload_json FROM jobs WHERE status IN ('queued','running','paused')");
  if (jobs.some(j => MUTATING_JOBS.has(j.type) && parseJson(j.payload_json,{}).contentId === id)) throw conflict('This video still has an edit or render in progress', 'Wait for that job to finish before applying this draft. Your draft stays saved.');
}
function assertEditableState(db,id) {
  const item = getItem(db,id);
  if (DRAFT_REFUSED_STATES.includes(item.state)) throw conflict(`This video is ${item.state}`, 'Create a separate editable video instead of replacing this publication.');
}
/** Whether an edit changed what its takes are joined from. */
const takesChanged = (previous, pkg) => canonicalJson(previous.takePlan ?? null) !== canonicalJson(pkg.takePlan ?? null)
    || canonicalJson(previous.scenes.map(s => ({ id:s.id, narration:s.narration, layout:s.layout, shot:s.shot }))) !== canonicalJson(pkg.scenes.map(s => ({ id:s.id, narration:s.narration, layout:s.layout, shot:s.shot })));
function enqueueApplied(db, settings, previous, version,{forceJoin=false,full=false,carried=false}={}) {
  const pkg = version.package;
  const takeChanged = !carried && takesChanged(previous, pkg); // carried: only words spelled another way, their clip came with them
  const presenter = pkg.presenter?.assetId ? db.get('SELECT meta_json FROM assets WHERE id = ?', pkg.presenter.assetId) : null;
  const mustJoin = Boolean(pkg.takePlan && (takeChanged||forceJoin||beforeFirstJoin(pkg)) && (parseJson(presenter?.meta_json,{}).joinedFrom || pkg.takePlan.points.some(p => p.takeId)));
  return startNext(db,settings,version,{join:mustJoin,full});
}

/** `make: 'full'`: the finished video is made after it, also when nothing changed but it is not there yet (make-video.js); else the older look's quick copy. */
export function applyEditorDraft(db,settings,id,rev,{make=null}={}) {
  const full = make === 'full';
  return withLinks((links) => db.tx(() => {
    const { row, version:previous } = checkedRow(db,id,rev);
    const draft = decode(row,previous);
    recordCleanupApply(db, id, draft);
    if (!draft.dirty) return { draft,version:previous,job:null,unchanged:true,...(full?makeUnchanged(db,settings,id):{}) };
    assertEditableState(db,id);
    assertNoMutatingJob(db,id);
    assertMusic(db,id,draft.project.package.editSettings?.music);
    const anchored = withAnchoredLegacyCues(db, previous, draft.project.package); // old captions that map exactly get their anchor now
    const changed = withChangedFiles(db, previous.package, withoutEmptyPoints(anchored), id); // a point of his recording he cut all of leaves the video here; a replaced clip brings its own credit
    const { package: edited, ...taught } = correctedCaptions(db, changed, previous.package); // a word he spelled right in a caption is the script's word now
    learnWords(db, id, taught);
    // A previous editor join is derived media for its immutable version. Carry it into the next
    // package when the owner changed only visual/audio controls, never their selected take plan.
    const previousNeedsJoin=Boolean(db.get("SELECT id FROM jobs WHERE type='takes.join' AND json_extract(payload_json,'$.editorVersionId')=? LIMIT 1",previous.id));
    const forceJoin=previousNeedsJoin&&!editorSource(db,id,previous.id);
    // Words that he only spelled right: the clip he has goes on (respelled-clip.js), nothing is joined again.
    const respelled = edited !== changed && !forceJoin && !takesChanged(previous.package, changed) ? respelledClip(db, previous, edited, links) : null;
    // The pause rule is written down with an edit that is joined again; with any other it would ask for a join of its own.
    const nextPackage = !respelled && takesChanged(previous.package, edited) ? withPauseRule(db, edited, previous) : edited;
    const effectivePrevious = forceJoin ? previous.package : editorSourcePackage(db, previous);
    const carrySource = canonicalJson(nextPackage.presenter ?? null) === canonicalJson(previous.package.presenter ?? null)
      && canonicalJson(nextPackage.takePlan ?? null) === canonicalJson(previous.package.takePlan ?? null)
      && canonicalJson(nextPackage.scenes.map(s => ({id:s.id,narration:s.narration}))) === canonicalJson(previous.package.scenes.map(s => ({id:s.id,narration:s.narration})));
    const version = addVersion(db,id,respelled ? {...nextPackage,presenter:respelled} : carrySource ? {...nextPackage,presenter:effectivePrevious.presenter} : nextPackage,{ createdBy:'owner',note:'Editor draft applied',actor:'owner' });
    const queued = enqueueApplied(db,settings,previous.package,version,{forceJoin,full,carried:Boolean(respelled)});
    const project = createEditProject(version.package);
    const saved = persist(db,id,row,project,[],0,{baseVersionId:version.id,baseJson:json(project)});
    db.audit('owner','editor.apply',id,{rev:saved.rev,versionId:version.id});
    return { draft:saved,version,...queued };
  }));
}

export function restoreEditorVersion(db,settings,id,rev,versionId) {
  return db.tx(() => {
    const { row,version:previous } = checkedRow(db,id,rev,{ cleanOnly:true });
    assertEditableState(db,id);
    assertNoMutatingJob(db,id);
    if (decode(row,previous).dirty) throw conflict('Apply or reset your saved draft before restoring a version');
    const source = getVersion(db,versionId);
    if (source.content_id !== id) throw notFound('A saved version of this video');
    const sourceNeedsJoin=Boolean(db.get("SELECT id FROM jobs WHERE type='takes.join' AND json_extract(payload_json,'$.editorVersionId')=? LIMIT 1",source.id));
    const forceJoin=sourceNeedsJoin&&!editorSource(db,id,source.id);
    const reel = finishedReelOf(db,source.id); // a finished version comes back with its own file, never as an app preview
    if (reel) assertReelFile(reel);
    const version = addVersion(db,id,forceJoin?source.package:editorSourcePackage(db,source),{createdBy:'owner',note:`Restored version ${source.version_no}`,actor:'owner',restoredFrom:source.id});
    const queued = reel ? { job:keepReel(db,id,version.id,reel) } : enqueueApplied(db,settings,previous.package,version,{forceJoin});
    const project = createEditProject(version.package);
    const draft = persist(db,id,row,project,[],0,{baseVersionId:version.id,baseJson:json(project)});
    db.audit('owner','editor.restore',id,{sourceVersionId:source.id,versionId:version.id});
    return {draft,version,...queued};
  });
}

/**
 * Slice 6 (M2): scan for drafts that had unsaved changes when the server stopped.
 * Returns drafts with cursor > 0 that have not been touched in the last 10 minutes,
 * so an active editing session (recent writes) is never mistaken for a crash remnant.
 * Call this once at server startup before the job queue begins.
 */
export function recoverDrafts(db) {
  const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const rows = db.all(
    'SELECT content_id, updated_at, rev FROM edit_drafts WHERE cursor > 0 AND updated_at < ?',
    cutoff,
  );
  return rows.map((r) => ({ contentId: r.content_id, updatedAt: r.updated_at, rev: r.rev }));
}

/** Public source word choices contain no filesystem paths and cannot refer to another video's take. */
export function editorTakeWords(db,id) {
  return db.all("SELECT * FROM assets WHERE content_id = ? AND kind = 'take_video' ORDER BY created_at, id LIMIT 30",id).map(row => {
    const take = {...row,meta:parseJson(row.meta_json,{})};
    const transcript = savedTranscript(take);
    return {id:row.id,name:row.original_name,seconds:take.meta.takeLook?.seconds ?? null,clock:transcript?.clock ?? 'audio',words:(transcript?.words ?? []).slice(0,12000).map((w,index) => ({index,text:w.text,start:w.start,end:w.end,...(w.est ? {est:true} : {}),...(w.unheard ? {unheard:true} : {})}))};
  });
}
