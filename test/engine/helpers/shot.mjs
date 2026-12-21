// shot.mjs - helpers of the P06 shot-profile tests: the app's real one-beat spec (fixtures/shot/app.spec.json + scenes/shot.js = a copy of templates/hero3d.js)
// copied into a temp folder (removed after the test) with the spec and / or the scene edited. Every edit function returns the NEW value.
import fs from 'node:fs';
import path from 'node:path';
import { loadSpec } from '../../../src/reels/engine/lib/spec.mjs';
import { HERE } from '../helpers.mjs';
import { makeTmp } from './tmpdir.mjs';

export const SHOT_FIX = path.join(HERE, 'fixtures', 'shot');
export const APP_SPEC = path.join(SHOT_FIX, 'app.spec.json');
export const appRaw = () => JSON.parse(fs.readFileSync(APP_SPEC, 'utf8'));
export const appScene = () => fs.readFileSync(path.join(SHOT_FIX, 'scenes', 'shot.js'), 'utf8');

/** the fixture in a fresh temp folder. edit(raw) -> the spec to write; editScene(text) -> the scene text to write (null = no scene file). -> the loaded spec */
export function shotCopy(t, edit = (r) => r, editScene = (s) => s) {
  const d = makeTmp(t, 'shot-fx-');
  fs.mkdirSync(path.join(d, 'scenes'));
  const scene = editScene(appScene());
  if (scene !== null) fs.writeFileSync(path.join(d, 'scenes', 'shot.js'), scene);
  const spec = path.join(d, 'shot.spec.json');
  fs.writeFileSync(spec, JSON.stringify(edit(appRaw())));
  return loadSpec(spec);
}

/** the spec with the fields of its one beat replaced */
export const withBeat = (raw, extra) => ({ ...raw, beats: [{ ...raw.beats[0], ...extra }] });
