// riso.timeline job: build timeline + mouth track + readcheck in a fresh episode snapshot.
// Payload: { stepId }
// The stepId row (kind='timeline') must be queued; it carries parentId → an accepted voice step.
// On completion, writes the readcheck result + timeline to the step's result_json.
// The timeline.json is also written to reels/<reel>/app/timeline/ so Claude can read it.
// Security: flag-gated; session+CSRF (checked at route layer); paths resolved and validated.
import fs from 'node:fs';
import path from 'node:path';

import { structuredCall } from '../ai/llm.js';
import { getStepById, updateStep, getLiveStep } from '../riso/steps-store.js';
import { isScriptMade, redrawOnVoice } from '../riso/from-content/draw.js';
import { readManifest } from '../riso/from-content/folder.js';
import { freeAi } from './riso-from-content.js';
import { getActivePack } from '../riso/engine/pack.js';
import { buildTimeline } from '../riso/timeline/build.js';
import { localTools } from '../core/local-tools.js';
import { paths } from '../config.js';
import { assertNotHisWords, assertSameWords } from '../content/his-words.js';
import { AppError, conflict } from '../core/errors.js';
import { stripAbsPaths } from '../core/strip-paths.js';

/** Resolve the absolute path to the reel folder. Opts._reelsRoot overrides in tests. */
function reelDir(episode, reelsRoot) {
  return path.join(reelsRoot, episode.reel_rel);
}

/**
 * The video a script-made reel is about, and the check that it is still that edit. A reel that does not name them asks no AI. Nor does one of his
 * recording: it gets no AI voice (assertNotHisReel), and the text in an older folder may still hold what he left out.
 */
function madeFrom(db, reel) {
  const { contentId, versionId } = readManifest(reel) ?? {};
  const owner = db.get('SELECT content_id AS id FROM content_versions WHERE id = ?', versionId ?? '')?.id;
  if (!owner || owner !== contentId) throw conflict('This reel does not say which video it was made from. Make it again from the video.');
  const check = () => { assertNotHisWords(db, contentId); assertSameWords(db, contentId, versionId); };
  check();
  return { contentId, check };
}

/**
 * Run the riso.timeline job.
 * @param {{ stepId: string }} payload
 * @param {{ db, secrets, getSettings, log?, signal? }} ctx
 * @param {{ _fakeBuild?, _reelsRoot?, _call? }} opts  — test hooks
 */
export async function risoTimelineJob(payload, ctx, opts = {}) {
  const { stepId } = payload;
  const { db, secrets, getSettings, signal, log = () => {} } = ctx;

  // 1. Guard: flag must be on
  const settings = getSettings();
  if (!settings.risoReels?.enabled) {
    throw new AppError('riso_disabled', 'Turn on Riso reels in Settings first.', { status: 409 });
  }

  // 2. Load the step
  const step = getStepById(db, stepId);
  if (!step) throw new AppError('riso_step_not_found', `Step not found: ${stepId}`, { status: 404 });
  if (step.kind !== 'timeline') throw new AppError('riso_wrong_kind', `Expected timeline step, got ${step.kind}`);

  // 3. Load the episode
  const episode = db.get('SELECT * FROM riso_episodes WHERE id = ?', step.episode_id);
  if (!episode) throw new AppError('riso_episode_not_found', `Episode not found: ${step.episode_id}`, { status: 404 });

  // 4. Find the parent (accepted pick step). parentId is the pick step set by the route.
  const parentStep = step.parent_id ? getStepById(db, step.parent_id) : null;
  if (!parentStep) throw new AppError('riso_no_pick', 'No accepted pick step found. Pick the takes and accept the narration first.');
  const parentResult = parentStep.result_json ? JSON.parse(parentStep.result_json) : {};
  const voiceDir = parentResult.voiceDir ?? null;
  if (!voiceDir) throw new AppError('riso_no_voicedir', 'Pick result has no voice folder. Run the pick job again.');

  // 5. Find active engine pack
  const activePack = getActivePack(paths.data);
  if (!activePack && !opts._fakeBuild) {
    throw new AppError('riso_no_engine', 'No active engine pack. Use Settings → Riso engine to import one.');
  }
  const engineSha = activePack?.sha12 ?? step.engine_sha ?? 'fake';
  const engineDir = activePack ? path.join(paths.data, 'riso-engine', activePack.sha12) : null;

  // 6. Resolve reel folder
  const { reelsProjectsRoot } = await import('../web/reels-paths.js');
  const reelsRoot = opts._reelsRoot ?? reelsProjectsRoot();
  const reel = reelDir(episode, reelsRoot);
  if (!fs.existsSync(reel)) {
    throw new AppError('riso_reel_missing', `Reel folder not found: ${stripAbsPaths(reel)}`);
  }

  // 7. Prepare scratch dir
  const tools = localTools();
  const scratchBase = tools.risoScratchDir || path.join(paths.data, 'tmp', 'riso');
  const scratchDir = path.join(scratchBase, episode.id, stepId);
  if (fs.existsSync(scratchDir)) {
    fs.rmSync(scratchDir, { recursive: true, force: true });
  }
  fs.mkdirSync(scratchDir, { recursive: true });

  // A reel made from a script: its pictures are built again on the timing of the voice, and kept aside until everything is made.
  const redrawn = path.join(scratchDir, 'redrawn');
  const onTimeline = isScriptMade(reel)
    ? (stageDir) => redrawOnVoice({
      reelDir: reel, keep: redrawn, stageDir, engine: { dir: engineDir, sha: engineSha }, series: settings.brand.name, signal, log,
      call: opts._call ?? ((args) => structuredCall({ db, secrets, settings: freeAi(settings), task: 'riso_from_content', ...madeFrom(db, reel), ...args })),
    })
    : undefined;

  let result;
  try {
    if (opts._fakeBuild) {
      // Test hook: skip real scripts
      result = await opts._fakeBuild({ reel, voiceDir, engineSha, scratchDir, onTimeline });
    } else {
      result = await buildTimeline({
        reelDir: reel,
        scratchDir,
        engineDir,
        engineSha,
        voiceDir,
        risoWorkDir: tools.risoWorkDir,
        risoRigDir: tools.risoWorkDir ? path.join(tools.risoWorkDir, 'presenter', 'rig', 'muse') : '',
        risoMouthModule: tools.risoWorkDir ? path.join(tools.risoWorkDir, 'reels', '_stage', 'presenter', 'mouth-from-voice.mjs') : '',
        risoPythonExe: tools.risoPythonExe,
        lemoLibDir: tools.risoLibDir,
        onTimeline,
        log,
      });
    }

    signal?.throwIfAborted(); // a stopped job changes nothing in the reel folder
    if (fs.existsSync(redrawn)) fs.cpSync(redrawn, reel, { recursive: true });
    // 8. Publish timeline.json + mouth.json to reels/<reel>/app/ (Claude reads the timing; the stills need both)
    _publishTimeline(reel, result.timelineJson, result.mouthText);

    updateStep(db, stepId, {
      status: 'done',
      resultJson: {
        readcheck: result.readcheck,
        engineSha: result.engineSha,
        voiceDir: result.voiceDir,
        dur: result.timelineJson?.dur ?? null,
        lines: result.timelineJson?.lines?.length ?? 0,
      },
    });

    log(`timeline done: ${result.timelineJson?.lines?.length ?? 0} lines, readcheck ${result.readcheck.ok ? 'OK' : 'PROBLEMS'}`);
    return result;
  } catch (err) {
    updateStep(db, stepId, { status: 'failed', error: stripAbsPaths(String(err.message ?? '')).slice(0, 500) });
    throw err;
  } finally {
    // Always remove the scratch dir (the snapshot cleanup inside buildTimeline removed the snap sub-dir;
    // remove the whole job scratch dir here)
    try { fs.rmSync(scratchDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* ok */ }
  }
}

/** Write timeline.json (and the mouth.json built with it) to reels/<reel>/app/timeline/ (overwrite). */
function _publishTimeline(reelDir, timelineJson, mouthText) {
  const appTl = path.join(reelDir, 'app', 'timeline');
  fs.mkdirSync(appTl, { recursive: true });
  fs.writeFileSync(path.join(appTl, 'timeline.json'), JSON.stringify(timelineJson, null, 2) + '\n', 'utf8');
  // The mouth track that belongs to this timing, byte for byte; an old one is removed so the stills never pair new
  // timing with an old mouth.
  const mouthFile = path.join(appTl, 'mouth.json');
  if (typeof mouthText === 'string') fs.writeFileSync(mouthFile, mouthText, 'utf8');
  else fs.rmSync(mouthFile, { force: true });
}
