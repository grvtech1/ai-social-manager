// E1-A: editor API — command builders and the fetch wrappers for the editor endpoints.
// Command builders are pure (no DOM, no network). The fetch helpers use the app's api() helper.
// The 23 command types match src/content/edit-project.js case labels (guarded by v2-editor-commands.test.js).
// R4-V2 E1.

// ── Command builders ──────────────────────────────────────────────────────────────────────────
// Each function builds a plain object matching the shape api-editor.js accepts.
// Validation mirrors the zod schema in src/content/edit-project.js (client-side fast-fail only;
// the server validates authoritatively).

const sid = (v, label = 'id') => {
  if (typeof v !== 'string' || v.length < 1 || v.length > 60) throw new Error(`${label} must be a string 1–60 chars`);
  return v;
};
const num = (v, label = 'value') => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${label} must be a finite number`);
  return v;
};
const inRange = (v, min, max, label) => {
  const n = num(v, label);
  if (n < min || n > max) throw new Error(`${label} must be between ${min} and ${max}`);
  return n;
};

export const cmdPointMove = (sceneId, toIndex) => ({
  type: 'point.move',
  sceneId: sid(sceneId, 'sceneId'),
  toIndex: inRange(toIndex, 0, 9, 'toIndex'),
});

export const cmdPointRemove = (sceneId) => ({
  type: 'point.remove',
  sceneId: sid(sceneId, 'sceneId'),
});

export const cmdPointSplit = (sceneId, wordIndex) => ({
  type: 'point.split',
  sceneId: sid(sceneId, 'sceneId'),
  wordIndex: inRange(wordIndex, 1, 400, 'wordIndex'),
});

export const cmdPointDuplicate = (sceneId) => ({
  type: 'point.duplicate',
  sceneId: sid(sceneId, 'sceneId'),
});

export const cmdSceneClip = (sceneId, clipStart, clipEnd) => {
  const o = { type: 'scene.clip', sceneId: sid(sceneId, 'sceneId'), clipStart: inRange(clipStart, 0, 3600, 'clipStart') };
  if (clipEnd !== undefined) o.clipEnd = inRange(clipEnd, 0, 3600, 'clipEnd');
  return o;
};

export const cmdLineDecision = (lineId, decision) => {
  const allowed = new Set(['drop', 'leave', null]);
  if (!allowed.has(decision)) throw new Error('decision must be "drop", "leave" or null');
  return { type: 'line.decision', lineId: sid(lineId, 'lineId'), decision };
};

export const cmdTakeSwitch = (sceneId, takeId, start, end) => ({
  type: 'take.switch',
  sceneId: sid(sceneId, 'sceneId'),
  takeId: sid(takeId, 'takeId'),
  start: num(start, 'start'),
  end: num(end, 'end'),
});

export const cmdLineTake = (lineId, takeId, firstWord, lastWord) => ({
  type: 'line.take',
  lineId: sid(lineId, 'lineId'),
  takeId: sid(takeId, 'takeId'),
  firstWord: inRange(firstWord, 0, 12000, 'firstWord'),
  lastWord: inRange(lastWord, 0, 12000, 'lastWord'),
});

export const cmdTakeExclude = (takeId, opts = {}) => {
  const o = { type: 'take.exclude', takeId: sid(takeId, 'takeId') };
  if (opts.ranges !== undefined) o.ranges = opts.ranges;
  if (opts.firstWord !== undefined) o.firstWord = inRange(opts.firstWord, 0, 12000, 'firstWord');
  if (opts.lastWord !== undefined) o.lastWord = inRange(opts.lastWord, 0, 12000, 'lastWord');
  return o;
};

export const cmdPaceSet = (speed) => {
  const s = inRange(speed, 1, 1.05, 'speed');
  return { type: 'pace.set', speed: s };
};

export const cmdPausesSet = (opts = {}) => {
  const o = { type: 'pauses.set' };
  if (opts.face !== undefined) o.face = inRange(opts.face, 0.6, 1.4, 'face');
  if (opts.broll !== undefined) o.broll = inRange(opts.broll, 0.6, 1.4, 'broll');
  if (Object.keys(o).length < 2) throw new Error('pauses.set needs at least face or broll');
  return o;
};

export const cmdSceneLayout = (sceneId, layout) => {
  const allowed = new Set(['face', 'split', 'cutaway']);
  if (!allowed.has(layout)) throw new Error('layout must be "face", "split" or "cutaway"');
  return { type: 'scene.layout', sceneId: sid(sceneId, 'sceneId'), layout };
};

export const cmdStyleSet = (cardStyle) => {
  const allowed = new Set(['auto', 'blue', 'pink', 'neo']);
  if (!allowed.has(cardStyle)) throw new Error('cardStyle must be "auto", "blue", "pink" or "neo"');
  return { type: 'style.set', cardStyle };
};

export const cmdCaptionsSet = (opts) => {
  const o = { type: 'captions.set', ...opts };
  if (Object.keys(o).length < 2) throw new Error('captions.set needs at least one field');
  return o;
};

export const cmdCaptionPosition = (x, y, scale) => {
  const o = { type: 'caption.position', x: inRange(x, 0, 1, 'x'), y: inRange(y, 0, 1, 'y') };
  if (scale !== undefined) o.scale = inRange(scale, 0.5, 1.5, 'scale');
  return o;
};

export const cmdMotionControl = (sceneId, opts = {}) => {
  const o = { type: 'motion.control', sceneId: sid(sceneId, 'sceneId') };
  if (opts.x !== undefined) o.x = inRange(opts.x, 0, 1, 'x');
  if (opts.y !== undefined) o.y = inRange(opts.y, 0, 1, 'y');
  if (opts.scale !== undefined) o.scale = inRange(opts.scale, 0.5, 1.5, 'scale');
  if (opts.opacity !== undefined) o.opacity = inRange(opts.opacity, 0.2, 1, 'opacity');
  if (opts.keyframes !== undefined) o.keyframes = opts.keyframes;
  if (Object.keys(o).length < 3) throw new Error('motion.control needs at least one motion field besides sceneId');
  return o;
};

export const cmdMusicSet = (opts) => {
  const o = { type: 'music.set', ...opts };
  if (Object.keys(o).length < 2) throw new Error('music.set needs at least one field');
  return o;
};

export const cmdSfxSet = (opts) => {
  const o = { type: 'sfx.set', ...opts };
  if (Object.keys(o).length < 2) throw new Error('sfx.set needs at least one field');
  return o;
};

export const cmdPresetApply = (editSettings, cardStyle) => {
  const o = { type: 'preset.apply', editSettings };
  if (cardStyle !== undefined) {
    const allowed = new Set(['auto', 'blue', 'pink', 'neo']);
    if (!allowed.has(cardStyle)) throw new Error('cardStyle must be "auto", "blue", "pink" or "neo"');
    o.cardStyle = cardStyle;
  }
  return o;
};

export const cmdAssetRelink = (assetId, replacementAssetId) => ({
  type: 'asset.relink',
  assetId: sid(assetId, 'assetId'),
  replacementAssetId: sid(replacementAssetId, 'replacementAssetId'),
});

export const cmdCaptionOverride = (cueIndex, startMs, endMs, text) => {
  if (endMs <= startMs) throw new Error('A caption override must end after it starts');
  return {
    type: 'caption.override',
    cueIndex: inRange(cueIndex, 0, 1999, 'cueIndex'),
    startMs: inRange(startMs, 0, 36000000, 'startMs'),
    endMs: inRange(endMs, 1, 36000000, 'endMs'),
    text: String(text),
  };
};

export const cmdVoicePick = (unitId, seed) => ({
  type: 'voice.pick',
  unitId: sid(unitId, 'unitId'),
  seed: inRange(seed, 0, 2147483647, 'seed'),
});

export const cmdTrimAtWord = (sceneIndex, wordIndex, side, confirmDropLine) => {
  const sides = new Set(['start', 'end']);
  if (!sides.has(side)) throw new Error('side must be "start" or "end"');
  const o = {
    type: 'trim.atWord',
    sceneIndex: inRange(sceneIndex, 0, 200, 'sceneIndex'),
    wordIndex: inRange(wordIndex, 0, 12000, 'wordIndex'),
    side,
  };
  if (confirmDropLine !== undefined) o.confirmDropLine = Boolean(confirmDropLine);
  return o;
};

// ── Fetch wrappers (browser only; use api() from core/dom.js) ─────────────────────────────────
// These are imported by the route module; pure command builders above can be tested without a browser.

/**
 * Load the editor draft for a video id.
 * @param {Function} apiFn - the app's api(method, path) helper
 * @param {string} id
 */
export async function loadDraft(apiFn, id) {
  return apiFn('GET', `/api/content/${encodeURIComponent(id)}/editor`);
}

/**
 * Send one editor command.
 * @param {Function} apiFn
 * @param {string} id
 * @param {number} rev - the current draft revision
 * @param {object} command - a command object from the builders above
 */
export async function sendCommand(apiFn, id, rev, command) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/command`, { rev, command });
}

export async function undoDraft(apiFn, id, rev) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/undo`, { rev });
}

export async function redoDraft(apiFn, id, rev) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/redo`, { rev });
}

export async function resetDraft(apiFn, id, rev) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/reset`, { rev });
}

export async function applyDraft(apiFn, id, rev) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/apply`, { rev });
}

export async function restoreDraftVersion(apiFn, id, rev, versionId) {
  return apiFn('POST', `/api/content/${encodeURIComponent(id)}/editor/restore`, { rev, versionId });
}
