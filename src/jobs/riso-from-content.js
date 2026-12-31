// riso.from_content job: a video's script -> a Riso reel folder -> one still a line. No voice: the timing is an estimate.
// Payload: { stepId, asked } (asked: what his press was about, his-words.js askedNow; a stills step; its result_json names the video and the script version, src/riso/from-content/start.js).
import fs from 'node:fs';
import path from 'node:path';
import { structuredCall } from '../ai/llm.js';
import { paths } from '../config.js';
import { askedCheck, assertSameWords, saidPackage, sameTakesCheck } from '../content/his-words.js';
import { getVersion } from '../content/store.js';
import { AppError, IntegrationError } from '../core/errors.js';
import { localTools } from '../core/local-tools.js';
import { stripAbsPaths } from '../core/strip-paths.js';
import { getActivePack } from '../riso/engine/pack.js';
import { estimateStage, writeEpisode } from '../riso/from-content/build-stage.js';
import { drawReel, hasVoiceTiming, keepBuilt } from '../riso/from-content/draw.js';
import { assertReelsRoot, publishDraft, reelMadeFor, writeDraft } from '../riso/from-content/folder.js';
import { scriptLines, voiceUnits } from '../riso/from-content/lines.js';
import { captureStills } from '../riso/stills/capture.js';
import { buildSheet } from '../riso/stills/sheet.js';
import { getEpisodeById, getStepById, updateStep } from '../riso/steps-store.js';
import { reelsProjectsRoot } from '../web/reels-paths.js';

/** The settings with no paid AI: the free providers, or his own local one. Never an answer from the cache: a refused answer would come back on the next press. */
export const freeAi = (settings) => ({ ...settings, ai: { ...settings.ai, provider: settings.ai.provider === 'local' ? 'local' : 'template', cacheResponses: false } });

// What the AI layer (src/ai) throws when no free AI answered: its own words name providers and models, which help nobody on the page.
const AI_SILENT = ['integration_error', 'ai_unavailable', 'ai_leg_busy', 'ai_rate_limited'];
/** What the step says about this error. */
function stepError(err) {
  if (err.code === 'ai_quota') return 'The free AI has reached its limit for today. Try again tomorrow.';
  if (err.retryable && AI_SILENT.includes(err.code)) return 'The free AI is not answering right now. Try again in a few minutes.';
  return stripAbsPaths(String(err.message ?? '')).slice(0, 500);
}

/** Removes a working folder; one a virus scanner still holds is said in the log, never the job's failure. */
function tidy(dir, log) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch (err) {
    log(`a working folder could not be removed: ${err.code}`);
  }
}

/** Makes the reel folder (first as a hidden draft); returns its stage. */
async function makeFolder({ reelsRoot, meta, pkg, engine, snapDir, risoWorkDir, series, call, signal, log, phase }) {
  const lines = scriptLines(pkg);
  const units = await voiceUnits(lines, { call });
  const draft = writeDraft(reelsRoot, meta, { lines, units });
  try {
    phase('drawings');
    signal?.throwIfAborted();
    const stageDir = await estimateStage({ reelDir: draft, snapDir, engineDir: engine.dir, engineSha: engine.sha, risoWorkDir, signal });
    const answered = await drawReel({ dir: draft, stageDir, engine, series, call, signal, log });
    signal?.throwIfAborted();
    if (!answered) throw new IntegrationError('No free AI picked the drawings.', { retryable: true }); // a reel of plain cards is not worth his voice
    publishDraft(reelsRoot, draft, meta.slug);
    return stageDir;
  } finally {
    tidy(draft, log);
  }
}

/** A folder made earlier (a retry): a fresh stage with episode.js built again from its card by the engine as it is now, and the folder's own copy renewed (not once it is built on the voice). No AI. */
async function rebuildFolder({ reelDir, snapDir, engine, risoWorkDir, signal }) {
  const stageDir = await estimateStage({ reelDir, snapDir, engineDir: engine.dir, engineSha: engine.sha, risoWorkDir, signal });
  await writeEpisode({ engineDir: engine.dir, cardFile: path.join(reelDir, 'card', 'card.json'), stageDir, signal });
  if (!hasVoiceTiming(reelDir)) keepBuilt(stageDir, reelDir);
  return stageDir;
}

/** The stills sheet. The engine takes every picture before it complains that a line looks nearly empty: then he still gets the sheet. */
async function takeStills(args, { capture, sheet }) {
  try {
    return await capture(args);
  } catch (err) {
    const { lines } = JSON.parse(fs.readFileSync(path.join(args.stageDir, 'timeline.json'), 'utf8'));
    const sheetPath = path.join(args.appStillsDir, 'sheet.jpg');
    const made = await sheet(path.join(args.appStillsDir, 'stills'), sheetPath).catch(() => ({ count: 0 }));
    if (made.count < lines.length) throw err;
    args.log(`some lines look nearly empty: ${stripAbsPaths(String(err.message)).slice(0, 200)}`);
    return { sheetRel: path.relative(args.reelDir, sheetPath).replace(/\\/g, '/'), count: made.count, stageTreeSha: null, someEmpty: true };
  }
}

async function work({ step, episode, notes, asked, scratchDir, reelsRoot, ctx, opts, phase }) {
  const { db, secrets, signal, log } = ctx;
  assertReelsRoot(reelsRoot);
  const settings = ctx.getSettings();
  const pack = getActivePack(paths.data);
  if (!pack) throw new AppError('riso_no_engine', 'No Riso engine is active. Choose one in Settings.', { status: 409 });
  const engine = { sha: pack.sha12, dir: path.join(paths.data, 'riso-engine', pack.sha12) };
  const tools = localTools();
  const risoWorkDir = opts._risoWorkDir ?? tools.risoWorkDir;
  const sameTakes = sameTakesCheck(db, notes.contentId);
  const asAsked = askedCheck({ db, contentId: notes.contentId, asked, settings, settingsNow: ctx.getSettings });
  const check = () => { assertSameWords(db, notes.contentId, notes.versionId); asAsked(); sameTakes(); }; // of an edit he has changed since, nothing is made
  check();
  const call = opts._call ?? ((args) => structuredCall({ db, secrets, settings: freeAi(settings), task: 'riso_from_content', contentId: notes.contentId, check, ...args }));
  const meta = { slug: episode.reel_rel, series: episode.series, number: episode.number, title: episode.title, contentId: notes.contentId, versionId: notes.versionId };
  const reelDir = path.join(reelsRoot, meta.slug);
  const snapDir = path.join(scratchDir, 'snap');
  const stageDir = reelMadeFor(reelsRoot, meta)
    ? await rebuildFolder({ reelDir, snapDir, engine, risoWorkDir, signal })
    : await makeFolder({ reelsRoot, meta, pkg: saidPackage(db, notes.contentId, getVersion(db, notes.versionId).package), engine, snapDir, risoWorkDir, series: settings.brand.name, call, signal, log, phase });
  phase('stills');
  signal?.throwIfAborted();
  const appStillsDir = path.join(reelDir, 'app', 'stills', step.id);
  fs.rmSync(appStillsDir, { recursive: true, force: true, maxRetries: 5 }); // pictures of an earlier run of this step must not be counted
  fs.mkdirSync(appStillsDir, { recursive: true });
  const { sheetPath: _, ...stills } = await takeStills(
    { stageDir, appStillsDir, reelDir, engineDir: engine.dir, lemoLibDir: tools.risoLibDir, stepId: step.id, at: 'end', log },
    { capture: opts._capture ?? captureStills, sheet: opts._buildSheet ?? buildSheet });
  return { ...stills, engineSha: engine.sha };
}

/**
 * Run the job. ctx = { db, secrets, getSettings, log, signal }.
 * opts are for tests: _reelsRoot, _risoWorkDir, _call (the AI), _capture and _buildSheet (the camera).
 */
export async function risoFromContentJob({ stepId, asked = null }, { log = () => {}, ...rest }, opts = {}) {
  const ctx = { ...rest, log };
  const { db } = ctx;
  if (!ctx.getSettings().risoReels?.enabled) throw new AppError('riso_disabled', 'Turn on Riso reels in Settings first.', { status: 409 });
  const step = getStepById(db, stepId);
  const { contentId, versionId } = JSON.parse(step?.result_json ?? '{}');
  if (step?.kind !== 'stills' || !versionId) throw new AppError('riso_step_not_found', 'The Riso step of this job was not found.', { status: 404 });
  const episode = getEpisodeById(db, step.episode_id);
  const notes = { estimated: true, contentId, versionId };
  const phase = (name) => updateStep(db, stepId, { status: 'running', resultJson: { ...notes, phase: name } });
  const scratchDir = path.join(localTools().risoScratchDir || path.join(paths.data, 'tmp', 'riso'), episode.id, stepId);
  fs.rmSync(scratchDir, { recursive: true, force: true });
  try {
    phase('script');
    const result = await work({ step, episode, notes, asked, scratchDir, reelsRoot: opts._reelsRoot ?? reelsProjectsRoot(), ctx, opts, phase });
    updateStep(db, stepId, { status: 'done', resultJson: { ...notes, ...result }, error: null });
    log(`Riso stills done: ${result.count}`);
    return result;
  } catch (err) {
    updateStep(db, stepId, { status: 'failed', error: stepError(err) });
    throw err;
  } finally {
    tidy(scratchDir, log);
  }
}
