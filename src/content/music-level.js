// How loud a tune lies under his voice, so the Edit screen can play it there before he takes it. The numbers are the
// render's own (src/media/audio-mix.js: bedGain, the ducker); only the tune's loudness is measured here, once per file.
import fs from 'node:fs';
import { bedGain, duckedDb, graphTrims, voiceLift } from '../media/audio-mix.js';
import { withEditSettings } from '../media/edit-settings.js';
import { audioStats } from '../media/ffmpeg.js';
import { WORKING_LUFS } from '../media/voice-clean.js';
import { notFound } from '../core/errors.js';
import { parseJson } from '../core/util.js';
import { ownedMediaFile } from './editor-preview.js';

const MAX_REMEMBERED = 64;
const remembered = new Map();
let queue = Promise.resolve();

/** The loudness of a file (LUFS), measured once and one file at a time; null when it has none to measure. */
function loudnessOf(file, measure) {
  const { size, mtimeMs } = fs.statSync(file);
  const key = `${file}|${size}|${mtimeMs}`;
  const known = remembered.get(key);
  if (known) return known;
  const asked = queue.then(() => measure(file)).then(({ integratedLufs }) => (Number.isFinite(integratedLufs) ? integratedLufs : null));
  queue = asked.catch(() => {});
  remembered.set(key, asked);
  asked.catch(() => remembered.delete(key)); // a failed read is asked again
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value);
  return asked;
}

const round = (db) => Math.round(db * 100) / 100;

/**
 * { gainDb, duckDb }: what the tune's file is turned up or down by while his take plays at its own level (`takeLufs`), and how
 * much further it goes down while he speaks. production: the settings with this video's own choices (withEditSettings).
 */
export function underVoice({ production, musicLufs, takeLufs }) {
  const cleaned = production.cleanup?.enabled === true;
  const voice = cleaned || !Number.isFinite(takeLufs) ? WORKING_LUFS : takeLufs; // clean-up brings every take to the working level
  const lift = voiceLift(voice);
  const { db } = bedGain({ production, lift, musicLufs, voiceLufs: voice });
  const inMix = voice + lift;
  const heardAt = Number.isFinite(takeLufs) ? takeLufs : inMix;
  return { gainDb: round(db - graphTrims(production.mix).voice + (heardAt - inMix)), duckDb: round(duckedDb(inMix)) };
}

export async function musicLevel(db, settings, contentId, { pkg, assetId, takeId }, { measure = audioStats } = {}) {
  const tune = db.get("SELECT id, path FROM assets WHERE id = ? AND kind = 'music' AND (content_id = ? OR content_id IS NULL)", assetId ?? '', contentId);
  if (!tune || !ownedMediaFile(tune.path)) throw notFound('This music file');
  const take = db.get("SELECT meta_json FROM assets WHERE id = ? AND content_id = ? AND kind = 'take_video'", takeId ?? '', contentId);
  const { production } = withEditSettings(settings, pkg);
  return { assetId: tune.id, ...underVoice({ production, musicLufs: await loudnessOf(tune.path, measure), takeLufs: parseJson(take?.meta_json, {})?.takeLook?.lufs }) };
}
