// His recorded takes, from upload to one camera clip (AI Edit plan, stage 4). Takes are uploaded as
// assets of kind 'take_video' (one shot per file, or several attempts in one). Then:
//   1. transcribe — Whisper large-v3 on Kaggle (only the sound goes up; deleted after, checked)
//      when he turned cloud rendering on (Setup → Cloud, with its token), else the offline model on this PC, and without
//      that Whisper base here (weak on Hinglish); never another service; the parts he left out of a take are silenced first;
//      each take's look and sound are measured; a Kaggle run cut short is cleaned up later;
//   2. plan — the attempts at every point found and scored from the transcripts, chosen together,
//      reviewed by the AI on the transcripts only (src/content/take-plan.js); saved with the script;
//   3. join — the chosen parts cut (never inside a word) and joined into a camera clip with its
//      transcript; it becomes the video's camera clip, and the video renders as usual.
// Two engines (Setup → aiEdit.engine): "lines" (src/content/story-plan.js: each script line's best telling, cut
// on his voice — review 104's method) and "points" (one part per point, src/content/take-plan.js). Transcripts are
// kept on the take file's clock; an older one is moved onto it by the take's sound offset before any cut.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addVersion, currentVersion } from './store.js';
import { askedCheck, holdsHisWords, nothingLeftOut, sameTakesCheck } from './his-words.js';
import { assertUnchanged, editablePackage, setPresenter } from './presenter-actions.js';
import { renderLimitsFor } from './promise-limits.js';
import { planTakes } from './take-plan.js';
import { MAX_TRANSCRIPT_WORDS, parseTranscript, savedTranscript } from '../media/transcript.js';
import { measureTakeLook } from '../media/take-measure.js';
import { facePython, scanTakeFace } from '../media/take-face.js';
import { cutList, joinedWords } from '../media/take-choice.js';
import { joinTakes } from '../media/assemble.js';
import { joinPart } from '../edit/speed-ranges.js';
import { hearRecording } from '../media/timing.js';
import { ffmpeg, probe } from '../media/ffmpeg.js';
import { ASR_SOURCE, TRANSCRIPT_CLOCK, alignedTimesOf, romanisedWords, soundArgs, transcribeOnKaggle } from '../cloud/asr-kaggle.js';
import { LINES_ENGINE, MAX_STORY_WORDS, decisionsOf, planStoryJoin, storedGeometry, storyPlan, undecided } from './story-plan.js';
import { withPauseRule } from './pause-rule.js';
import { isFirstEdit, isRecordingOrigin } from './recording-package.js';
import { carryWordEdits } from './word-edits-carry.js';
import { takeLevels, transcriptShift } from '../edit/levels.js';
import { KAGGLE_HINT, hearingWindows, withoutEcho } from '../media/asr-recipe.js';
import { romaniseText } from '../media/romanise.js';
import { UNHEARD_ALERT_SECONDS, unheardSpeech } from '../edit/unheard.js';
import { settingRulesIn } from '../learning/rules.js';
import { cleanupKaggle } from '../cloud/kaggle-cleanup.js';
import { cloudConfigured } from '../cloud/batches.js';
import { kaggleFor, kaggleForOwner, overBudget, recordUsage } from '../cloud/accounts.js';
import { editAiSettings } from '../ai/edit-ai.js';
import { editPreferences } from '../analytics/edit-learning.js';
import { getBrandMemory } from '../core/settings.js';
import { structuredCall } from '../ai/llm.js';
import { paths } from '../config.js';
import { editorSource, editorJoinReady } from './editor-source.js';
import { assertDiskSpace } from '../ops/prune.js';
import { WEAK_SOURCE, WHY, heardWords, isHeard, isLeftOut, isWeak, whyFailed } from './takes-heard.js';
import { hearMissed, showMissed } from './takes-again.js';
import { finished } from './heard-words.js';
import { hearSpeed, hearStep, keepHearSpeed } from './hear-progress.js';
import { assertJobActive } from '../core/job-context.js';
import { invalid, conflict, isDiskFull, MissingRequirementError } from '../core/errors.js';
import { newId, nowIso, parseJson, sha256File, truncate } from '../core/util.js';
import { fasterWhisperFiles } from '../media/asr-faster-whisper.js';

export const TAKE_KIND = 'take_video';
export const MAX_TAKES = 30;
// Words across all the takes the planner reads (about an hour of speech): the attempt finder is quadratic.
const MAX_WORDS = MAX_STORY_WORDS;
// A Kaggle run still going is never swept: only notes older than this.
const SWEEP_AFTER_MS = 3 * 3600_000;
const ASR_PENDING = 'asr_kaggle_pending';

/** This video's newest takes (at most MAX_TAKES), oldest first: asset rows with their meta parsed. */
export function takesOf(db, contentId) {
  return db.all('SELECT * FROM assets WHERE kind = ? AND content_id = ? ORDER BY created_at DESC, id DESC LIMIT ?', TAKE_KIND, contentId, MAX_TAKES)
    .reverse().map((a) => ({ ...a, meta: parseJson(a.meta_json, {}) }));
}

/** How many takes the video has in all (the app uses the newest MAX_TAKES). */
export const takeCount = (db, contentId) => db.get('SELECT COUNT(*) AS n FROM assets WHERE kind = ? AND content_id = ?', TAKE_KIND, contentId).n;

// What Kaggle runs made and have not been confirmed deleted (kept in the settings table, outside his settings).
const pendingNotes = (db) => parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', ASR_PENDING)?.value_json, []);
const savePending = (db, notes) => db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at', ASR_PENDING, JSON.stringify(notes), nowIso());
const trackNote = (db) => (note) => savePending(db, [...pendingNotes(db), note]);
const untrackNote = (db) => (note) => savePending(db, pendingNotes(db).filter((n) => n.dataset !== note.dataset));

/**
 * Kaggle runs cut short (a crash, a restart) leave his takes' sound on Kaggle: their datasets and
 * notebooks are deleted and checked here, once they are older than any run can be. Returns { checked, cleaned, left }.
 */
export async function sweepAsrLeftovers({ db, kaggle, log = () => {}, now = Date.now(), clientForOwner = null, owner = null }) {
  const due = pendingNotes(db).filter((n) => now - Date.parse(n.at) >= SWEEP_AFTER_MS);
  let cleaned = 0;
  let mine = owner; // the client's own account, when the caller already asked Kaggle
  for (const n of due) {
    // A run on another Kaggle account is checked with that account's token, or left listed: with the wrong token
    // its private files would look "gone" (403) without being deleted.
    mine ??= await kaggle.whoami();
    const client = n.owner === mine ? kaggle : clientForOwner ? await clientForOwner(n.owner) : null;
    if (!client) {
      log(`Kaggle leftovers of a transcription still to delete on account ${n.owner}: no saved token belongs to it, so they stay listed`, null, 'warn');
      continue;
    }
    const receipt = await cleanupKaggle({ kaggle: client, owner: n.owner, dataset: { slug: n.dataset, created: true }, notebook: { slug: n.notebook, created: true } });
    if (receipt.allVerified) {
      cleaned += 1;
      untrackNote(db)(n);
    } else log(`Kaggle leftovers of a transcription still to delete: ${receipt.pending.join(' | ')}`, null, 'warn');
  }
  return { checked: due.length, cleaned, left: pendingNotes(db).length };
}

/** Adds to what is kept with a take, as it is now: hearing takes minutes, and what he marked meanwhile must stay. */
function setMeta(db, take, patch) {
  const now = parseJson(db.get('SELECT meta_json FROM assets WHERE id = ?', take.id)?.meta_json, {});
  db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ ...now, ...patch }), take.id);
}

/** A take's words heard on this PC (romanised), or null when it has none; a hearing that failed throws. Whisper here, never another service. `hearing` is for the tests. */
export async function hearOnPc({ take, pkg, settings, log, hearing = hearRecording }) {
  // Determine the ASR method first — before the (expensive) WAV conversion.
  // If faster-whisper is selected but not installed, fail immediately rather than wasting
  // a full FFmpeg audio-extraction pass first.
  const method = settings.production.timing?.method === 'faster-whisper' ? 'faster-whisper' : 'whisper';
  if (method === 'faster-whisper' && !fasterWhisperFiles()) {
    throw new MissingRequirementError(
      'Offline Whisper needs its Python and local model files',
      'See docs/FREE-PRODUCTION.md for setup instructions. Nothing is downloaded automatically.',
    );
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-take-'));
  try {
    const wav = path.join(work, 'take.wav');
    await ffmpeg(soundArgs(take.path, wav, take.meta.exclude), { timeoutMs: 10 * 60_000 });
    // A video started from his recording has only placeholder narration: it must not steer what is heard.
    const keyterms = isRecordingOrigin(pkg) ? [] : [...new Set(pkg.scenes.flatMap((s) => s.narration.match(/\b[A-Z][\w.-]{2,}\b/g) ?? []))].slice(0, 50);
    // The takes' sound stays on this PC here, whatever the caption timing uses (Setup may name Deepgram).
    const local = { ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method } } };
    const { heard, error } = await hearing({ wav, language: pkg.language, settings: local, secrets: null, keyterms, log });
    if (!heard && error) throw error;
    return heard?.words?.length ? { words: heardWords(heard.words), engine: heard.engine ?? WEAK_SOURCE, clock: TRANSCRIPT_CLOCK } : null;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Keep a transcript with a take (checked like any transcript: in order, inside the take — a word
 * heard past the picture's end is cut to it). Returns { kept: words } or { problem, why } (the other
 * takes go on; `why` is a key of WHY).
 * 29 Oct 2026: optional `aligned` is a parallel array to transcript.words with CTC-aligned {s,e}
 * or null per word; filtered and saved alongside the transcript as `transcriptAligned` so the
 * render can use it when production.captions.alignedTimes is on.
 * The words of his recording are finished first (heard-words.js): names, dates and numbers written right.
 * `wrote(takeId, meta)` is told which words these are (bound-takes.js).
 * `unheard: null`: what these words miss is still to be looked for (markUnheard); words from before have no such field, or a number.
 */
function saveTranscript(db, take, heard, measured = null, { wrote = () => {} } = {}) {
  const { transcript, aligned } = finished(db, take, heard, measured);
  const duration = take.meta.takeLook?.seconds ?? Infinity;
  // Filter words and aligned times together to keep their 1:1 correspondence.
  const pairs = transcript.words.map((w, k) => ({ w, al: aligned?.[k] ?? null }));
  const kept = pairs.filter(({ w }) => w.start < duration).map(({ w, al }) => ({ w: { ...w, end: Math.min(w.end, duration) }, al }));
  const words = kept.map(({ w }) => w);
  const filteredAligned = aligned ? kept.map(({ al }) => al) : null;
  if (!words.length) return { problem: 'no words were heard inside the take', why: 'silent' };
  if (words.length > MAX_TRANSCRIPT_WORDS) return { problem: `too long for the app (${words.length} words; at most ${MAX_TRANSCRIPT_WORDS}, about 20 minutes): split it into shorter takes`, why: 'long' };
  try {
    const t = parseTranscript({ ...transcript, words }, { duration });
    setMeta(db, take, { transcript: t, transcriptAligned: filteredAligned ?? undefined, notHeard: undefined, unheard: null, heardAt: nowIso() });
    wrote(take.id, { transcript: t, transcriptAligned: filteredAligned });
    return { kept: t.words.length };
  } catch (err) {
    return { problem: `the transcript did not pass the checks (${truncate(err.message, 160)})`, why: 'failed' };
  }
}

/** The parts without words heard once more (src/content/takes-again.js). Whether the take got new words; a failure leaves it as it was heard first. */
async function heardMissed({ db, take, transcript, stretches, language, levels, log, hearAgain, wrote }) {
  try {
    const more = await hearAgain({ take, transcript, stretches, language, levels, log });
    const saved = more ? saveTranscript(db, take, { ...take.meta.transcript, words: more.words }, more.aligned, { wrote }) : { problem: 'no more words were heard in it' };
    log(`take ${take.original_name}: ${stretches.length} part(s) of your speech without words heard again; ${saved.kept ? `it has ${saved.kept} words now, ${transcript.words.length} before` : saved.problem}`);
    return Boolean(saved.kept);
  } catch (err) {
    assertJobActive();
    log(`take ${take.original_name}: the parts without words were not heard again (${truncate(err.message, 160)}); the words it has stay`, null, 'warn');
    return false;
  }
}

const SHOWN_STRETCHES = 20; // kept with a take for the Takes tab
/** One reading of a take's sound for every step that needs it. */
const once = (read) => { let got; return (...args) => (got ??= read(...args)); };

/**
 * His speech that each new transcript has no words for (src/edit/unheard.js): heard again, once, with the offline model when it is there
 * (`hearAgain`, else null), and what is left kept with its take for the Takes tab, and in its words as an entry he can listen to.
 * Returns { unheard: [{ take, takeId, seconds }] for the takes with enough of it to look at, heardMore: how many got new words that way (only when some did) }; a take that cannot be measured is left. The app may be closed
 * in between: a take is done with when its measure is kept, last; the others are looked at when the job goes on.
 */
async function markUnheard(db, contentId, { asked, log, measure, hearAgain, language, wrote }) {
  const found = [];
  let heardMore = 0;
  for (const { id } of takesOf(db, contentId).filter((t) => asked(t.id) && t.meta.unheard === null)) {
    const take = takesOf(db, contentId).find((t) => t.id === id); // as it is now: he may have left it out while another one was measured
    const tr = take && !isLeftOut(take) ? savedTranscript(take) : null;
    if (!tr) continue;
    let unheard;
    try {
      const levels = once(takeLevels);
      let now = take;
      unheard = await measure(take, tr, { levels });
      if (unheard.stretches.length && hearAgain && stillIn(db, contentId, [take]).length && await heardMissed({ db, take, transcript: tr, stretches: unheard.stretches, language, levels, log, hearAgain, wrote })) {
        heardMore += 1;
        now = takesOf(db, contentId).find((t) => t.id === take.id);
        unheard = await measure(now, savedTranscript(now), { levels });
      }
      if (unheard.seconds >= UNHEARD_ALERT_SECONDS) {
        found.push({ take: take.original_name, takeId: take.id, seconds: unheard.seconds });
        log(`take ${take.original_name}: ${unheard.seconds} s of your speech has no words in its transcript (${unheard.stretches.map((s) => `${s.from}–${s.to} s`).join(', ')}): transcribe it again, or check those lines`, null, 'warn');
      }
      const shown = await showMissed({ take: now, stretches: unheard.stretches, levels });
      if (shown) saveTranscript(db, now, { ...now.meta.transcript, words: shown.words }, shown.aligned, { wrote });
    } catch (err) {
      assertJobActive();
      log(`take ${take.original_name}: speech without words not measured (${truncate(err.message, 160)})`, null, 'warn');
    }
    setMeta(db, take, { unheard: unheard && { ...unheard, stretches: unheard.stretches.slice(0, SHOWN_STRETCHES), at: nowIso() } });
  }
  return { unheard: found, ...(heardMore ? { heardMore } : {}) };
}

/** A fault every take would meet (the job was stopped, a tool or a model is missing, the disk is full) goes on up; any other is this take's own. */
function onlyThisTake(err) {
  assertJobActive();
  if (err instanceof MissingRequirementError || isDiskFull(err)) throw err;
}

/** Each take's look and sound, once. Returns the takes that could not be read: [{ take, err }]; when that is all of them, it throws. */
async function measureLooks(db, contentId, heartbeat) {
  const unread = [];
  for (const take of takesOf(db, contentId).filter((t) => !t.meta.takeLook)) {
    try {
      setMeta(db, take, { takeLook: await measureTakeLook(take.path) });
    } catch (err) {
      onlyThisTake(err);
      unread.push({ take, err });
    }
    heartbeat();
  }
  if (unread.length && unread.length === takesOf(db, contentId).length) throw unread[0].err;
  return unread;
}

/** Keeps what was heard with each take, or why it has no words; `notKept` names those for the job's result. */
function keeper(db, log, wrote) {
  const notKept = [];
  const miss = (take, why, problem) => {
    setMeta(db, take, { notHeard: { why, at: nowIso() } });
    notKept.push(truncate(`${take.original_name}: ${problem}`, 240));
    log(`take ${take.original_name}: ${problem}`, null, 'warn');
    return 0;
  };
  return {
    notKept,
    /** 1 when the words were kept. `aligned` (29 Oct 2026) is parallel to transcript.words: CTC-aligned times or null. */
    keep(take, transcript, aligned = null) {
      const r = transcript.words.length ? saveTranscript(db, take, transcript, aligned, { wrote }) : { problem: 'no words were heard', why: 'silent' };
      return r.kept ? 1 : miss(take, r.why, r.problem);
    },
    /** Hearing this take failed: the error for the log, a plain reason for him. */
    failed(take, err, why = whyFailed(err)) {
      log(`take ${take.original_name}: ${truncate(String(err?.message ?? err), 300)}`, null, 'warn');
      return miss(take, why, WHY[why].replace(/^\p{Lu}/u, (c) => c.toLowerCase()).replace(/\.$/, ''));
    },
  };
}

/** The takes to hear now: without words, asked for `again`, or (for his recording's edit) with only the small model's words; never one he left out whole. */
export function takesToHear(db, contentId, pkg, redo) {
  return takesOf(db, contentId).filter((t) => !isLeftOut(t) && (redo.has(t.id) || !savedTranscript(t) || (isRecordingOrigin(pkg) && isWeak(t))));
}
/** Those of `todo` that are still in the video, with the parts he marked as they are now: asked again right before a take is listened to. */
const stillIn = (db, contentId, todo) => takesOf(db, contentId).filter((t) => !isLeftOut(t) && todo.some((x) => x.id === t.id));

/** The sound levels of the takes that are asked with the general hint: his own recording in Hindi or Hinglish (a script says itself what he says). */
async function levelsForHint(pkg, todo, heartbeat) {
  const found = new Map();
  if (!isRecordingOrigin(pkg) || pkg.language === 'en') return found;
  for (const take of todo) {
    try {
      found.set(take.id, await takeLevels(take.path, { exclude: take.meta.exclude ?? [], seconds: take.meta.takeLook?.seconds ?? null }));
    } catch (err) {
      onlyThisTake(err); // heard without the hint, or named as unreadable by the run itself
    }
    heartbeat();
  }
  return found;
}

const HINT_AS_HEARD = romaniseText(KAGGLE_HINT);

/** One take's words from Kaggle and, beside each, its aligned time (or null for all): without the hint coming back as words. */
function heardThere(res, levels) {
  const [words, aligned] = [romanisedWords(res), alignedTimesOf(res)];
  const his = new Set(levels ? withoutEcho(words, levels, HINT_AS_HEARD) : words);
  return [words.filter((w) => his.has(w)), aligned?.filter((_, i) => his.has(words[i])) ?? null];
}

/** The takes heard on Kaggle: { transcribed, cleanup }, or null when the week of the account he chose is nearly used (its name in the log). */
async function hearOnKaggle({ db, secrets, settings, contentId, pkg, todo: asked, kept, log, heartbeat, kaggleClient, asr, over }) {
  const kaggle = kaggleClient ?? await kaggleFor({ secrets, settings, role: 'transcribe', timeoutMs: 120_000 });
  const clientForOwner = kaggleClient ? null : (who) => kaggleForOwner({ db, secrets, owner: who, timeoutMs: 120_000 });
  // Asked once: the leftovers sweep and the weekly meter both need the account this client is.
  const owner = kaggleClient ? null : await kaggle.whoami();
  await sweepAsrLeftovers({ db, kaggle, log, clientForOwner, owner }).catch((err) => log(`old Kaggle leftovers not checked: ${err.message}`, null, 'warn'));
  if (over(db, settings, owner)) {
    log(`Kaggle account ${owner} has nearly used this week's GPU: the takes are transcribed on this PC. Pick another account for transcriptions in Operations → Costs → Kaggle accounts.`, null, 'warn');
    return null;
  }
  const startedAt = nowIso();
  const prompt = isRecordingOrigin(pkg) ? '' : pkg.scenes.map((s) => s.narration).join(' ');
  // 29 Oct 2026: pass alignerSource so the kernel attaches the Hindi aligner weights notebook.
  // A bare slug is resolved inside transcribeOnKaggle against the run's whoami() owner.
  const alignerSource = settings.production.captions.alignerSource || null;
  const levels = await levelsForHint(pkg, asked, heartbeat);
  const todo = stillIn(db, contentId, asked);
  if (!todo.length) return { transcribed: 0, cleanup: null };
  log(`${todo.length} take(s) go to Kaggle`, { progress: { step: 'hear', where: 'kaggle', files: todo.length } });
  let ran;
  try {
    ran = await asr({ kaggle, files: todo.map((t) => ({ name: t.id, path: t.path, exclude: t.meta.exclude ?? [], ...(levels.has(t.id) ? { clips: hearingWindows(levels.get(t.id)) } : {}) })), prompt, hint: levels.size ? KAGGLE_HINT : null, alignerSource, log, heartbeat, track: trackNote(db), untrack: untrackNote(db) });
  } finally {
    // A run that failed used the GPU too: the weekly meter counts it either way.
    if (owner) recordUsage(db, { owner, kind: 'transcribe', ref: contentId, startedAt, finishedAt: nowIso() });
  }
  const { results, failed = {}, cleanup } = ran;
  let transcribed = 0;
  for (const take of todo) {
    const [words, aligned] = heardThere(results[take.id], levels.get(take.id));
    transcribed += failed[take.id] ? kept.failed(take, failed[take.id]) : kept.keep(take, { source: ASR_SOURCE, method: 'asr', clock: TRANSCRIPT_CLOCK, words }, aligned);
  }
  return { transcribed, cleanup: cleanup ? { allVerified: cleanup.allVerified, pending: cleanup.pending } : null };
}

/** The takes heard on this PC, one after another; one that fails is named and the next goes on. Returns how many got words. */
async function hearHere({ db, contentId, todo, pkg, settings, kept, log, heartbeat, hear, measured }) {
  let transcribed = 0;
  for (const [i, { id }] of todo.entries()) {
    const [take] = stillIn(db, contentId, [{ id }]);
    if (!take) continue;
    const from = Date.now();
    log(`take ${take.original_name}: its words are found on this PC`, hearStep(todo, i, measured ? hearSpeed(db) : null));
    let heard;
    try {
      heard = await hear({ take, pkg, settings, log });
      if (measured) keepHearSpeed(db, { sound: take.meta.takeLook?.seconds ?? 0, ms: Date.now() - from });
    } catch (err) {
      onlyThisTake(err);
      transcribed += kept.failed(take, err);
      continue;
    } finally {
      heartbeat();
    }
    transcribed += kept.keep(take, { source: truncate(heard?.engine ?? WEAK_SOURCE, 120), method: 'asr', ...(heard?.clock ? { clock: heard.clock } : {}), words: heard?.words ?? [] });
  }
  return transcribed;
}

const withOfflineModel = (settings) => ({ ...settings, production: { ...settings.production, timing: { ...settings.production.timing, method: 'faster-whisper' } } });

/**
 * Job 'takes.transcribe': every take of the video without a transcript gets one (and the takes named in `again`, a
 * new one: an older transcript that missed some of his speech; with `only`, just those takes), and every take its look and sound. A take he left out
 * whole is not listened to, whoever named it. `wrote`: told of each take's new words. `asr`, `hear`,
 * `hearAgain`, `kaggleClient`, `measure`, `localReady`, `over` are for the tests. Returns { transcribed, where, cleanup, notKept: ["take: why"],
 * unheard: [{ take, takeId, seconds }], heardMore? } (transcribed and heardMore: the takes that got new words; where: 'kaggle', 'local' = the offline model, 'pc' = the small one, null = nothing to hear;
 * weekUsed: true when Kaggle had no hours left).
 */
export async function transcribeTakes({ db, secrets, settings, contentId, again = [], only = null, log = () => {}, heartbeat = () => {}, wrote = () => {}, kaggleClient = null, asr = transcribeOnKaggle, hear = hearOnPc, hearAgain = hearMissed, measure = unheardSpeech, localReady = fasterWhisperFiles, over = (d, s, owner) => Boolean(owner) && overBudget(d, s, owner) }) {
  const pkg = editablePackage(db, contentId, { asStored: true });
  assertDiskSpace(paths.data);
  const kept = keeper(db, log, wrote);
  const { notKept } = kept;
  // `only`: these takes and no other (a Studio recording on its own way through AI Edit sends just its own take).
  const limit = Array.isArray(only) ? new Set(only) : null;
  const asked = (id) => !limit || limit.has(id);
  const unread = await measureLooks(db, contentId, heartbeat);
  for (const { take, err } of unread.filter((u) => asked(u.take.id))) kept.failed(take, err, 'unread');
  const redo = new Set(Array.isArray(again) ? again : []);
  const todo = takesToHear(db, contentId, pkg, redo).filter((t) => asked(t.id) && !unread.some((u) => u.take.id === t.id));
  const missed = () => markUnheard(db, contentId, { asked, log, measure, hearAgain: localReady() ? hearAgain : null, language: pkg.language, wrote });
  if (!todo.length) return { transcribed: 0, where: null, cleanup: null, notKept, ...await missed() };
  // His recordings' sound goes to Kaggle only when he turned the cloud on himself (Setup → Advanced, Kaggle), on the
  // account he chose for transcriptions (Operations → Costs); an account whose week is nearly used sends it to this PC.
  const offline = settings.production.timing?.method === 'faster-whisper';
  const local = offline || localReady();
  // Not his choice: a take heard again keeps words that are better than what would come now.
  const better = (t) => !offline && isHeard(t) && (!local || savedTranscript(t).provenance.source === ASR_SOURCE);
  let weekUsed = false;
  let brokeOff = false;
  if (!offline && (kaggleClient || cloudConfigured(settings, secrets, 'transcribe'))) {
    try {
      const ran = await hearOnKaggle({ db, secrets, settings, contentId, pkg, todo, kept, log, heartbeat, kaggleClient, asr, over });
      if (ran) return { transcribed: ran.transcribed, where: 'kaggle', cleanup: ran.cleanup, notKept, ...await missed() };
      weekUsed = true;
    } catch (err) {
      assertJobActive();
      if (!local || todo.every(better)) throw err;
      brokeOff = true;
      log(`Kaggle could not hear them (${truncate(String(err?.message ?? err), 200)})`, null, 'warn');
    }
  }
  // Without Kaggle the offline model hears them when it is installed: good enough to cut on, as this PC's small model is not.
  if (offline) log('offline faster-whisper selected: takes stay on this PC; CPU int8, no Kaggle or cloud fallback');
  else log(`${weekUsed ? 'no Kaggle hours left this week' : brokeOff ? 'Kaggle broke off' : 'the cloud is off (Setup → Advanced, Kaggle)'}: the takes are transcribed on this PC with ${local ? 'the offline model' : 'Whisper (weaker on Hinglish)'}`, null, 'warn');
  const transcribed = await hearHere({ db, contentId, todo: todo.filter((t) => !better(t)), pkg, settings: local ? withOfflineModel(settings) : settings, kept, log, heartbeat, hear, measured: local });
  return { transcribed, where: local ? 'local' : 'pc', cleanup: null, notKept, ...await missed(), ...(weekUsed ? { weekUsed } : {}) };
}

/** Preserve the recognizer provenance when local/cloud takes are joined. */
function joinedSource(takes, ids, suffix) {
  const sources = [...new Set([...ids].map((id) => savedTranscript(takes[id])?.provenance.source).filter(Boolean))];
  return truncate(`${sources.join(' + ') || 'Saved speech transcripts'}, ${suffix}`, 120);
}

// The longest a take's face scan reads, and how long it may run: a take's own length (20 minutes at most).
const SCAN_MAX_SECONDS = 1200;

/** True when this PC can measure his face in the takes (the covers' MediaPipe Python is named). */
export const canScanFaces = () => Boolean(facePython());

/**
 * Job 'takes.face' (after the transcription): his face through each take without a scan yet (eyes on
 * the lens, eyes open, sharp, where it sits), on this PC with the covers' MediaPipe Python; each scan
 * reads at most the take's own length and a failed one is tried again next time. Returns { scanned, failed };
 * a run that could read no take was no search (his-face.js), but no failed job either: nothing of his is lost.
 */
export async function scanTakeFaces({ db, contentId, log = () => {}, heartbeat = () => {}, scanFace = scanTakeFace }) {
  let scanned = 0;
  let failed = 0;
  for (const take of takesOf(db, contentId).filter((t) => !t.meta.takeFace)) {
    const seconds = Math.min(SCAN_MAX_SECONDS, take.meta.takeLook?.seconds ?? SCAN_MAX_SECONDS);
    const face = await scanFace(take.path, { seconds, maxSeconds: seconds + 1, timeoutMs: Math.round((120 + seconds) * 1000) }).catch((err) => {
      log(`take ${take.original_name}: face not measured (${String(err.message).slice(0, 160)})`, null, 'warn');
      return null;
    });
    if (face) {
      setMeta(db, take, { takeFace: face });
      scanned += 1;
    } else failed += 1;
    heartbeat();
  }
  return { scanned, failed };
}

/** What the older engine (point by point) reads: words, not what nobody understood (src/edit/unheard.js). */
const onlyWords = (words) => words.filter((w) => !w.unheard);

/** The takes the planner reads: { id, words, look, sound, exclude, face }, only those with a transcript. */
const plannable = (db, contentId) => takesOf(db, contentId).map((t) => ({ t, tr: savedTranscript(t) })).filter((x) => x.tr)
  .map(({ t, tr }) => ({ id: t.id, words: onlyWords(tr.words), look: t.meta.takeLook?.look ?? null, sound: { clipped: Boolean(t.meta.takeLook?.clipped) }, exclude: t.meta.exclude ?? [], face: t.meta.takeFace ?? null }));

/**
 * Job 'takes.plan': plan the joins and save the plan with the script (a new version, no render).
 * Returns { versionNo, by, missing: [point numbers no take has] }.
 */
export async function planJoins({ db, secrets, settings, settingsNow = () => settings, contentId, asked = null, jobId = null, log = () => {}, call = structuredCall }) {
  const pkg = editablePackage(db, contentId, { asStored: true });
  const startVersion = currentVersion(db, contentId).id;
  const takes = plannable(db, contentId);
  if (!takes.length) throw invalid('No take has a transcript yet: transcribe the takes first');
  const words = takes.reduce((n, t) => n + t.words.length, 0);
  if (words > MAX_WORDS) throw invalid(`The takes hold ${words} words; the app reads at most ${MAX_WORDS}: leave out takes you will not use`);
  // A first edit is planned line by line whatever the engine: a plan per point would forget where each line was said. So is every other video
  // of his own words: without its lines the app would not know which of them he left out.
  if (isFirstEdit(pkg.takePlan) || holdsHisWords(db, contentId) || (settings.aiEdit?.engine ?? LINES_ENGINE) === LINES_ENGINE) return planLines({ db, contentId, pkg, startVersion, log });
  const ai = await editAiSettings({ settings, secrets });
  const sameTakes = sameTakesCheck(db, contentId);
  const asAsked = asked && askedCheck({ db, contentId, asked, settings, settingsNow, heard: true });
  const check = () => { assertUnchanged(db, contentId, startVersion, 'The script changed while the takes were being chosen: choose them again'); asAsked?.(); sameTakes(); };
  const exclude = Object.fromEntries(takes.map((t) => [t.id, t.exclude]));
  const plan = await planTakes({ scenes: pkg.scenes, takes, exclude, log, preferences: editPreferences(db, getBrandMemory(db)), call: !call || ai.none || !nothingLeftOut(db, contentId, pkg) ? null : (a) => call({ db, secrets, settings: ai.settings, jobId, contentId, check, ...a }) });
  // He may have changed the script meanwhile (the AI review takes a while): never save over that.
  assertUnchanged(db, contentId, startVersion, 'The script changed while the takes were being chosen: choose them again');
  const v = addVersion(db, contentId, { ...pkg, takePlan: { madeAt: nowIso(), by: truncate(plan.by, 120), points: plan.points } }, { createdBy: 'takes', note: `Takes planned (${truncate(plan.by, 60)})`, actor: 'system' });
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  log(`takes planned v${v.version_no}${missing.length ? `; no take has point(s) ${missing.join(', ')}` : ''}`);
  return { versionNo: v.version_no, by: plan.by, missing };
}

/**
 * The lines engine's plan (local, no AI): each script line's best telling; saved with the script. The parts he left
 * out of a take are moved onto its transcript's clock first. Returns { versionNo, by, missing, undecided }.
 */
async function planLines({ db, contentId, pkg, startVersion, log }) {
  const rows = takesOf(db, contentId).map((t) => ({ t, tr: savedTranscript(t) })).filter((x) => x.tr);
  const takes = [];
  for (const { t, tr } of rows) {
    const shift = await transcriptShift(t, tr);
    takes.push({ id: t.id, words: tr.words, exclude: (t.meta.exclude ?? []).map((x) => ({ from: Math.max(0, x.from - shift), to: Math.max(0, x.to - shift) })) });
  }
  const first = isFirstEdit(pkg.takePlan);
  // What nobody understood says the same everywhere: only its place tells one such line from another.
  const asked = new Set((pkg.takePlan?.marks ?? []).map((m) => m.lineId));
  const choices = (pkg.takePlan?.lineChoices ?? []).filter((c) => first || asked.has(c.lineId));
  const plan = storyPlan({ scenes: pkg.scenes, takes, decisions: decisionsOf(pkg.takePlan, pkg.scenes), choices, pins: isRecordingOrigin(pkg) ? pkg.takePlan?.lineChoices : [] });
  assertUnchanged(db, contentId, startVersion, 'The script changed while the takes were being chosen: choose them again');
  // His pace and pauses for this video stay with it when the takes are chosen again; a first edit also keeps where each
  // line was said and what was cut, asked and kept.
  const stays = ['speed', 'pauseScale', 'pauseScales', 'pauseRule', 'marks', ...(first ? ['by', 'cuts', 'tellings'] : [])];
  const keep = Object.fromEntries(stays.filter((k) => pkg.takePlan?.[k] !== undefined).map((k) => [k, pkg.takePlan[k]]));
  const takePlan = { ...plan, ...keep, ...(choices.length ? { lineChoices: choices } : {}) };
  // His word cuts and inserts stay where the take's words are the same; the rest are dropped and named (word-edits-carry.js).
  const carried = carryWordEdits(pkg, { ...pkg, takePlan }, Object.fromEntries(takes.map((t) => [t.id, t.words])), takesOf(db, contentId).map((t) => t.id));
  if (carried.note) log(carried.note);
  const v = addVersion(db, contentId, carried.package, { createdBy: 'takes', note: ['Takes planned line by line', carried.note].filter(Boolean).join('. '), actor: 'system' });
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  const waiting = undecided(plan).length;
  const kept = plan.lines.filter((l) => l.status === 'kept').length;
  const dropped = plan.lines.filter((l) => l.status === 'dropped').length;
  log(`takes planned v${v.version_no}: ${kept} of ${plan.lines.length} lines found, ${plan.pieces.length} piece(s)${dropped ? `; ${dropped} left out by you` : ''}${waiting ? `; ${waiting} line(s) in no take wait for your decision` : ''}${missing.length ? `; nothing for point(s) ${missing.join(', ')}` : ''}`);
  return { versionNo: v.version_no, by: plan.by, missing, undecided: waiting };
}

/** The takes the join nudged towards the main one, in words: [{ take, brightness, colour, soundDb, what }]. */
export function matchedTakes(matched = {}, takes = {}) {
  const byPath = Object.fromEntries(Object.values(takes).map((t) => [t.path, t.original_name]));
  return Object.entries(matched)
    .filter(([, m]) => m.gain !== 1 || m.du || m.dv || m.db)
    .map(([file, m]) => {
      const brightness = m.gain !== 1 ? `${m.gain > 1 ? '+' : ''}${Math.round((m.gain - 1) * 100)}%` : null;
      const warmth = m.dv - m.du;
      const colour = m.du || m.dv ? (warmth > 0 ? 'warmer' : warmth < 0 ? 'cooler' : 'tint') : null;
      const take = byPath[file] ?? 'a take';
      const what = [brightness && `brightness ${brightness}`, colour && `colour ${colour}`, m.db && `sound ${m.db > 0 ? '+' : ''}${m.db} dB`].filter(Boolean).join(', ');
      return { take, brightness, colour, soundDb: m.db || null, what: `${take} ${what}` };
    });
}

/**
 * Job 'takes.join': cut the planned parts and join them into one camera clip (with its transcript),
 * then make it the video's camera clip (renders, or waits). Returns { assetId, seconds, segments }.
 */
export async function joinPlannedTakes({ db, settings, contentId, editorVersionId = null, renderLimits = null, log = () => {} }) {
  if (editorVersionId) {
    if (currentVersion(db, contentId)?.id !== editorVersionId) throw conflict('The editor version changed before the join started');
    const cached = editorSource(db, contentId, editorVersionId);
    if (cached) return { assetId:cached.id,reused:true,job:editorJoinReady(db,contentId,editorVersionId,cached.id) };
  }
  const pkg = editablePackage(db, contentId, { asStored: true });
  const plan = pkg.takePlan;
  if (!plan) throw invalid('Plan the takes first');
  assertDiskSpace(paths.data);
  if (plan.engine === LINES_ENGINE) return joinLines({ db, settings, contentId, pkg, editorVersionId, renderLimits, log });
  // A point no take has would be missing from the video while the script still says it.
  const missing = plan.points.map((p, i) => (p.takeId ? null : i + 1)).filter(Boolean);
  if (missing.length === plan.points.length) throw invalid('No point has a take: record the video first');
  if (missing.length) throw invalid(`No take has point${missing.length > 1 ? 's' : ''} ${missing.join(', ')}: record ${missing.length > 1 ? 'them' : 'it'} and add the take, or take the point out of the script`);
  const takes = Object.fromEntries(takesOf(db, contentId).map((t) => [t.id, t]));
  const words = {};
  // Everything planned on a transcript's clock moves onto the take file's (the clock a join seeks on).
  const shifts = {};
  for (const p of plan.points.filter((x) => x.takeId)) {
    const take = takes[p.takeId];
    const tr = take ? savedTranscript(take) : null;
    if (!tr) throw invalid('A planned take is gone or has no transcript: plan the takes again');
    shifts[p.takeId] ??= await transcriptShift(take, tr);
    const k = shifts[p.takeId];
    words[p.takeId] = { words: onlyWords(tr.words).map((w) => ({ ...w, start: w.start + k, end: w.end + k })), duration: take.meta.takeLook?.seconds ?? (Number((await probe(take.path)).format?.duration) || Infinity) }; // a browser's file may not say its length
  }
  const moved = (takeId, x) => ({ ...x, start: x.start + (shifts[takeId] ?? 0), end: x.end + (shifts[takeId] ?? 0) });
  const choices = plan.points.map((p) => ({ sceneId: p.sceneId, attempt: p.takeId ? moved(p.takeId, { takeId: p.takeId, start: p.start, end: p.end }) : null }));
  const drop = Object.fromEntries(plan.points.map((p) => [p.sceneId, p.takeId ? p.drop.map((r) => moved(p.takeId, r)) : p.drop]));
  const segments = cutList(choices, words, { drop });
  const id = newId('ast');
  const out = path.join(paths.uploads, `${id}.mp4`);
  // Each take's loudness (measured when it was transcribed): the quieter or louder takes are evened out.
  const levels = Object.fromEntries(Object.values(takes).map((t) => [t.path, t.meta.takeLook?.lufs ?? null]));
  const joined = await joinTakes({ segments: segments.map((s) => ({ file: takes[s.takeId].path, in: s.in, out: s.out })), out, preset: settings.hardware.x264Preset, encoder: settings.hardware.encoder, levels, log });
  const matched = matchedTakes(joined.matched, takes);
  log(`joined ${segments.length} part(s) from ${new Set(segments.map((s) => s.takeId)).size} take(s): ${joined.seconds} s${matched.length ? `; matched to the main take: ${matched.map((m) => m.what).join('; ')}` : ''}`);
  const transcript = parseTranscript({ source: joinedSource(takes, segments.map((s) => s.takeId), 'joined from the takes'), method: 'asr', clock: TRANSCRIPT_CLOCK, words: joinedWords(segments) }, { duration: joined.seconds + 0.5 });
  const meta = { transcript, ...(editorVersionId ? {editorVersionId} : {}), joinedFrom: { madeAt: nowIso(), segments: segments.map((s) => ({ sceneId: s.sceneId, takeId: s.takeId, in: s.in, out: s.out })), matched } };
  await saveJoined(db, { id, out, parts: segments.length, contentId, meta });
  const applied = editorVersionId ? { job:editorJoinReady(db,contentId,editorVersionId,id) } : setPresenter(db, settings, contentId, { mode: 'camera', assetId: id, renderLimits: renderLimitsFor(db, contentId, segments.map((s) => s.takeId), renderLimits) });
  return { assetId: id, seconds: joined.seconds, segments: segments.length, matched, ...applied };
}

/** The joined clip kept as the video's camera clip (an asset of his own takes). */
async function saveJoined(db, { id, out, parts, contentId, meta }) {
  db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'presenter_video', ?, ?, ?, 'user_upload', '', '', 'owned', 'His own takes, joined by the app', '["youtube","instagram","facebook"]', 1, 0, 0, ?, ?, ?)`,
    id, out, `takes joined (${parts} parts).mp4`, await sha256File(out), contentId, nowIso(), JSON.stringify(meta),
  );
}

// The render reads at most this many point markers (src/media/render.js).
const MAX_MARKERS = 20;

/**
 * The lines engine's join: the story chosen again from the script and transcripts as they are (his decisions kept),
 * each piece cut on his voice, joined (in batches when long, at his pace), and kept as the camera clip with its
 * transcript, each point's start and where the picture cuts. Its pauses are already his edit: the render does not
 * tighten them again. Returns { assetId, seconds, segments, matched, pieces, ... }.
 */
async function joinLines({ db, settings, contentId, pkg: saved, editorVersionId = null, renderLimits = null, log }) {
  const pkg = withPauseRule(db, saved, currentVersion(db, contentId));
  const takeRows = Object.fromEntries(takesOf(db, contentId).map((t) => [t.id, t]));
  const { story, edit, shifts, geometry } = await planStoryJoin({ db, settings, pkg, takeRows, transcriptOf: savedTranscript, log });
  const id = newId('ast');
  const out = path.join(paths.uploads, `${id}.mp4`);
  const levels = Object.fromEntries(Object.values(takeRows).map((t) => [t.path, t.meta.takeLook?.lufs ?? null]));
  // A part he chose to play faster carries its own speed (it replaces the pace there).
  const ownSpeed = (s) => (s.speed ? { speed: s.speed } : {});
  const joined = await joinTakes({ segments: edit.segments.map((s) => joinPart(takeRows[s.takeId].path, s)), out, preset: settings.hardware.x264Preset, encoder: settings.hardware.encoder, levels, speed: edit.speed, log });
  const matched = matchedTakes(joined.matched, takeRows);
  const cuts = story.pieces.flatMap((p) => p.cutouts.map((c) => c.text));
  // His confirmed rules that shaped this edit (pace, pauses): named in the log and kept with the clip.
  const rules = settingRulesIn(db, 'aiEdit');
  if (rules.length) log(`edit shaped by your rule(s): ${rules.map((r) => r.key).join(', ')}`);
  log(`joined ${edit.segments.length} part(s) of ${story.pieces.length} piece(s) from ${new Set(edit.segments.map((s) => s.takeId)).size} take(s): ${joined.seconds} s${edit.speed !== 1 ? ` at ${edit.speed}x` : ''}${joined.batches > 1 ? ` (${joined.batches} batches)` : ''}${cuts.length ? `; cut out: ${cuts.map((c) => `"${c}"`).join(', ')}` : ''}${matched.length ? `; matched to the main take: ${matched.map((m) => m.what).join('; ')}` : ''}`);
  const transcript = parseTranscript({ source: joinedSource(takeRows, edit.segments.map((s) => s.takeId), 'joined line by line'), method: 'asr', clock: TRANSCRIPT_CLOCK, words: edit.words.filter((w) => w.text.trim()).map((w) => ({ text: w.text.slice(0, 40), start: w.start, end: w.end })) }, { duration: joined.seconds + 0.5 });
  const markers = edit.markers.length === pkg.scenes.length - 1 && edit.markers.length <= MAX_MARKERS ? edit.markers : null;
  const meta = {
    transcript,
    ...(editorVersionId ? {editorVersionId} : {}),
    ...(markers ? { markers } : {}),
    joinedFrom: {
      madeAt: nowIso(),
      engine: LINES_ENGINE,
      tight: true,
      ...(pkg.takePlan.pauseRule ? { pauseRule: pkg.takePlan.pauseRule } : {}), // which pauses it has (pause-rule.js)
      speed: edit.speed,
      // The cut geometry (an editor insert is placed on it later, src/edit/insert-spans.js): each part's source frames and
      // kept-word core, and each take's shift from its transcript clock to the file's. An older clip has neither.
      segments: edit.segments.map((s, k) => ({ sceneId: s.sceneId, lineId: s.lineId, takeId: s.takeId, in: s.in, out: s.out, frames: s.frames, ...ownSpeed(s), ...storedGeometry(geometry.segments[k]) })),
      shifts,
      cuts: edit.cuts,
      lines: edit.lines,
      pieces: edit.pieces,
      ...(rules.length ? { rules: rules.map((r) => r.key) } : {}),
      matched,
    },
  };
  await saveJoined(db, { id, out, parts: edit.segments.length, contentId, meta });
  const applied = editorVersionId ? { job:editorJoinReady(db,contentId,editorVersionId,id) } : setPresenter(db, settings, contentId, { mode: 'camera', assetId: id, renderLimits: renderLimitsFor(db, contentId, edit.segments.map((s) => s.takeId), renderLimits) });
  return { assetId: id, seconds: joined.seconds, segments: edit.segments.length, pieces: story.pieces.length, speed: edit.speed, matched, ...applied };
}
