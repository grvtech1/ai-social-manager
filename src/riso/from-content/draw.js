// The pictures of a script-made reel: its card (card/card.json), the picks it is made of (card/picks.json), and what the engine builds from it (stage/episode.js, stage/card.v1.json).
import fs from 'node:fs';
import path from 'node:path';
import { engineCheck, writeEpisode } from './build-stage.js';
import { CARD_SCHEMA, makeCard } from './card.js';
import { readManifest } from './folder.js';

const BUILT = ['episode.js', 'card.v1.json']; // what the engine writes into the stage from the card
const cardIn = (dir) => path.join(dir, 'card', 'card.json');
const picksIn = (dir) => path.join(dir, 'card', 'picks.json');

/** The picks the reel's card was made of; none when they are not there or cannot be read. */
function savedPicks(dir) {
  try {
    return CARD_SCHEMA.safeParse(JSON.parse(fs.readFileSync(picksIn(dir), 'utf8'))).data?.shots ?? [];
  } catch {
    return []; // the AI picks again
  }
}

/** The files the engine built from the card, from the stage into the stage folder of `dir`. */
export function keepBuilt(stageDir, dir) {
  for (const name of BUILT) fs.copyFileSync(path.join(stageDir, name), path.join(dir, 'stage', name));
}

/** A new card for the timing of the stage, in `dir` (a reel folder, or one being made), and the episode built from it. Returns true when the AI answered. */
export async function drawReel({ dir, stageDir, engine, series, call, picks, signal, log }) {
  const cardFile = cardIn(dir);
  const timelineFile = path.join(stageDir, 'timeline.json');
  const save = (card) => fs.writeFileSync(cardFile, `${JSON.stringify(card, null, 1)}\n`);
  fs.mkdirSync(path.dirname(cardFile), { recursive: true });
  const { kinds, pages } = await engineCheck({ engineDir: engine.dir, signal });
  const check = (card) => {
    save(card);
    return engineCheck({ engineDir: engine.dir, cardFile, timelineFile, signal });
  };
  const made = await makeCard({ timeline: JSON.parse(fs.readFileSync(timelineFile, 'utf8')), kinds, pages, call, check, series, picks, signal, log });
  save(made.card);
  fs.writeFileSync(picksIn(dir), `${JSON.stringify({ shots: made.picks }, null, 1)}\n`);
  for (const name of BUILT) fs.rmSync(path.join(stageDir, name), { force: true }); // never an old one taken for the new
  await writeEpisode({ engineDir: engine.dir, cardFile, stageDir, signal });
  keepBuilt(stageDir, dir);
  return made.answered;
}

/** Is this the folder of a script-made reel? */
export const isScriptMade = (reelDir) => Boolean(readManifest(reelDir)?.versionId) && fs.existsSync(cardIn(reelDir));

/** Does the reel have its voice timing already? */
export const hasVoiceTiming = (reelDir) => fs.existsSync(path.join(reelDir, 'app', 'timeline', 'timeline.json'));

/**
 * The reel built again on the timing of the voice: the pictures it has where they still fit, new ones where they do not.
 * The reel folder is only read; the new files go to `keep` (a folder laid out like the reel, to be copied over it once all is well).
 */
export async function redrawOnVoice({ reelDir, keep, stageDir, ...rest }) {
  fs.mkdirSync(path.join(keep, 'stage'), { recursive: true });
  await drawReel({ dir: keep, stageDir, picks: savedPicks(reelDir), ...rest });
  fs.copyFileSync(path.join(stageDir, 'timeline.json'), path.join(keep, 'stage', 'timeline.json')); // filing the finished video reads it there
}
