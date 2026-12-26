// App v5 (UI3 Settings slice C2, personalization): the three reads of the group, each ending in a `part` ({ status, data, kind }) the controller keeps.
// Only GET requests are made here. A read that fails or comes back damaged is a failed part with the kind of its error (never the app's own words);
// the one fact that could not be read beside a good one (the consent rows, a model check) is "not known", not a failure of the whole part.
import { get } from './personal.api.js';
import { READ, readAssets, readRef, readPhoto, readModel, readWindows, readRig, readReady, kindOf } from './personal.model.js';

export const part = (status = 'idle', data = null, kind = null) => Object.freeze({ status, data, kind });

const soft = async (fn) => {
  try { return { ok: true, value: await fn() }; } catch (err) { return { ok: false, err }; }
};

/** The voice clip and its consent: GET the clip, then the asset rows (a failed rows read leaves the consent "not known"). */
export async function readRefPart(request, { timeZone } = {}) {
  const answer = await soft(() => get(request, READ.ref));
  if (!answer.ok) return part('failed', null, kindOf(answer.err));
  const rows = await soft(() => get(request, READ.assets));
  const data = readRef(answer.value, rows.ok ? readAssets(rows.value) : null, { timeZone });
  return data.state === 'unknown' ? part('failed', null, 'other') : part('ready', data);
}

/** The presenter photo and its consent: the setting that names it, then the asset rows (the picture and the consent come from its row). */
export async function readPhotoPart(request) {
  const settings = await soft(() => get(request, READ.settings));
  if (!settings.ok) return part('failed', null, kindOf(settings.err));
  const rows = await soft(() => get(request, READ.assets));
  const data = readPhoto(settings.value, rows.ok ? readAssets(rows.value) : null);
  return data.state === 'unknown' ? part('failed', null, 'other') : part('ready', data);
}

/** "Is this laptop ready?": asked only on his press (the app starts a small program for the hearing and knocks at the local AI). */
export async function readReadyPart(request) {
  const answer = await soft(() => get(request, READ.ready));
  const data = answer.ok ? readReady(answer.value) : null;
  return data ? part('ready', data) : part('failed', null, answer.ok ? 'other' : kindOf(answer.err));
}

/** The facts about this computer. The Windows voices are asked for only when the voice engine is a Windows voice (the app lists them by running a program). */
export async function readToolsPart(request, { engine } = {}) {
  const model = await soft(() => get(request, READ.kokoro));
  const rig = await soft(() => get(request, READ.rig));
  const windows = engine === 'sapi' ? await soft(() => get(request, READ.windows)) : null;
  return part('ready', Object.freeze({
    model: model.ok ? readModel(model.value) : 'unknown',
    rig: rig.ok ? readRig(rig.value) : 'unknown',
    windows: windows === null ? 'off' : windows.ok ? readWindows(windows.value) : null,
  }));
}
