// Shared fixture for the editor 2c tests: a recording made from two takes (lines engine, camera mode), its draft, and
// a joined-clip plan written out by hand (15 s, four lines in three points) for the tests that stub the planner.
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { paths } from '../src/config.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { applyPresenter } from '../src/content/presenter.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { newId, nowIso } from '../src/core/util.js';

export const LINES = ['Claude ne police ko ek fake tip bhej di.', 'July 18 ko test mein ye hua. Aur kisi ko pata nahi chala.', 'Comment mein batao aap kya karte ho.'];
export const SCENE_IDS = ['hook', 'ctx', 'cta'];

const addAsset = (db, contentId, { kind, file, name, sha, meta }) => {
  const id = newId('ast');
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, content_id, created_at, meta_json) VALUES (?, ?, ?, ?, ?, 'user_upload', 'owned', '[]', 1, ?, ?, ?)", id, kind, file, name, sha, contentId, nowIso(), JSON.stringify(meta));
  return id;
};

/** A package for SCENE_IDS with LINES as narration; `mode` 'camera' (from takes) or 'none'. */
function packageFor(settings, { mode, assetId, lines, layouts = {} }) {
  const base = packageFromIdea(getIdea('token-basics'), settings);
  const scenes = LINES.map((narration, i) => {
    const { beats: _b, delivery: _d, ...s } = base.scenes[i];
    return { ...s, id: SCENE_IDS[i], role: ['hook', 'context', 'cta'][i], narration, claimIds: [], ...(layouts[SCENE_IDS[i]] ? { layout: layouts[SCENE_IDS[i]] } : {}) };
  });
  const pkg = { ...base, scenes, claims: [], hooks: base.hooks.map((h) => ({ ...h, text: LINES[0] })) };
  const withPlan = lines ? { ...pkg, takePlan: { madeAt: nowIso(), by: 'test', engine: 'lines', points: [], ...(Array.isArray(lines) ? { lines } : {}) } } : pkg;
  return mode === 'camera' ? applyPresenter(withPlan, { mode: 'camera', assetId, layout: 'face', background: 'original' }) : withPlan;
}

/**
 * { db, settings, item, takeA, takeB, rev }: a video made from two takes (files are stand-ins unless `files` gives
 * real ones: { a, b } with { file, words, sha }). `mode`: 'camera' (default) or 'none'; `lines`: a lines-engine plan (a list: with these sentences);
 * `layouts`: { [sceneId]: 'split' | 'face' } a point's own layout.
 */
export function windowFixture({ mode = 'camera', lines = true, files = null, settingsPatch = {}, layouts = {} } = {}) {
  const db = freshDb('editor-window');
  const settings = settingsFor(db, { production: { voice: { provider: 'upload' } }, aiEdit: { engine: 'lines' }, ...settingsPatch });
  const item = createContentItem(db, { title: 'Window', series: 'ai-in-30', pillar: 'news' });
  fs.mkdirSync(paths.uploads, { recursive: true });
  const standIn = (name) => { const f = path.join(paths.uploads, `${newId('take')}-${name}.mp4`); fs.writeFileSync(f, 'take'); return f; };
  const a = files?.a ?? { file: standIn('a'), words: [], sha: 'sha-take-a' };
  const b = files?.b ?? { file: standIn('b'), words: [], sha: 'sha-take-b' };
  const takeA = addAsset(db, item.id, { kind: 'take_video', file: a.file, name: 'take-A.mp4', sha: a.sha, meta: { transcript: { source: 'test', method: 'asr', clock: 'file', words: a.words.length ? a.words : [{ text: 'x', start: 0, end: 0.2 }] }, takeLook: { seconds: 20, offset: 0, lufs: -20 } } });
  const takeB = addAsset(db, item.id, { kind: 'take_video', file: b.file, name: 'take-B.mp4', sha: b.sha, meta: { transcript: { source: 'test', method: 'asr', clock: 'file', words: b.words.length ? b.words : [{ text: 'x', start: 0, end: 0.2 }] }, takeLook: { seconds: 10, offset: 0, lufs: -20 } } });
  const joined = addAsset(db, item.id, { kind: 'presenter_video', file: standIn('joined'), name: 'takes joined.mp4', sha: 'sha-joined', meta: { joinedFrom: { engine: 'lines', tight: true } } });
  addVersion(db, item.id, packageFor(settings, { mode, assetId: joined, lines, layouts }), { createdBy: 'test' });
  const rev = getEditorDraft(db, item.id).rev;
  return { db, settings, item, takeA, takeB, rev };
}

const seg = (takeId, f0, f1, lineId) => ({ takeId, in: f0 / 30, out: f1 / 30, f0, f1, frames: f1 - f0, lineId, sceneId: lineId.split(':')[0] });
const said = (text, t0, t1) => {
  const ws = text.replace(/[.,]/g, '').split(' ');
  const step = (t1 - t0) / ws.length;
  return ws.map((w, i) => ({ text: w, start: Math.round((t0 + i * step) * 1000) / 1000, end: Math.round((t0 + i * step + step * 0.8) * 1000) / 1000 }));
};

/** A joined-clip plan as buildEdit returns it: 15 s, hook:1 0.2-2.8, ctx:1 3.2-7.8, ctx:2 8.2-11.8, cta:1 12.2-14.8. */
export function handEdit(takeA, takeB) {
  const spans = [['hook:1', LINES[0], 0.2, 2.8], ['ctx:1', 'July 18 ko test mein ye hua.', 3.2, 7.8], ['ctx:2', 'Aur kisi ko pata nahi chala.', 8.2, 11.8], ['cta:1', LINES[2], 12.2, 14.8]];
  return {
    segments: [seg(takeA, 15, 105, 'hook:1'), seg(takeA, 150, 300, 'ctx:1'), seg(takeB, 30, 150, 'ctx:2'), seg(takeA, 400, 490, 'cta:1')],
    words: spans.flatMap(([, text, s, e]) => said(text, s, e)),
    lines: spans.map(([id, text, start, end]) => ({ id, sceneId: id.split(':')[0], text, start, end })),
    markers: [3, 12],
    cuts: [3, 8, 12],
    seconds: 15,
    speed: 1,
    pieces: [],
  };
}
