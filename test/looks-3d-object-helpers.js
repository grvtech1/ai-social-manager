// Shared by test/looks-3d-object*.test.js (P10 E1): a 3D line of a video that has one captured page, and the shot, master and row calls of it. No engine runs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from '../src/core/util.js';
import { masterShot, remakeShot } from '../src/looks/remake-service.js';
import { withThreeDStates } from '../src/looks/three-d-rows.js';
import { stableReelId } from '../src/jobs/engine-reels.js';
import { OK_CHECKS, SIGNAL_DEPS } from './looks-make-helpers.js';
import { setLook, world3d } from './looks-master-helpers.js';

export const TOOLS = { checks: OK_CHECKS, deps: SIGNAL_DEPS };
const SENTENCE = 'The fridge is at 4 °C | The freezer is at -18 °C today'; // '|' starts a new block (a label with a number on both sides is not clear)
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
const FIRST_LINE = 'The freezer is much colder than the fridge today.'; // long enough for the motion and the hold of an object
const shortFirstLine = (p) => ({ ...p, presenter: { ...p.presenter, layout: 'split' }, scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: FIRST_LINE } : s)) });
const BASE = { purpose: 'Show how cold it is', unit: '°C', source: 'Anthropic, 2026', sourceId: 's1', assetId: 'ast_page', page: 1, stopT: 2 };
export const GAUGE = { ...BASE, type: 'gauge', label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 10, range: [-30, 30] };
export const COMPARE = { ...BASE, type: 'compare', a: { label: 'Fridge', value: 4, text: '4 °C', wordOffset: 4 }, b: { label: 'Freezer', value: -18, text: '-18 °C', wordOffset: 10 } };
export const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function world(t, { ready = true } = {}) {
  const w = world3d(t, { mutate: shortFirstLine });
  setLook(w, 's1', '3d');
  const { textHash } = w.shot('s1');
  const templates = path.join(w.base, 'templates');
  fs.mkdirSync(templates);
  for (const n of ['gauge3d.js', 'compare3d.js']) fs.writeFileSync(path.join(templates, n), `// ${n}\n`);
  fs.mkdirSync(path.join(w.base, 'lib'));
  for (const n of ['object-stop.mjs', 'source-numbers.mjs']) fs.writeFileSync(path.join(w.base, 'lib', n), '');
  const file = path.join(w.base, 'page.png');
  fs.writeFileSync(file, PNG);
  const words = [];
  let block = 0;
  for (const x of SENTENCE.split(' ')) { if (x === '|') block += 1; else words.push([x, words.length * 60, 100, 50, 20, block]); }
  w.db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES ('ast_page', 'page_still', ?, 'page.png', 'aaaa', 'web_capture', 'quoted', '["youtube"]', 0, 0, 1, ?, ?, ?)`,
    file, w.item.id, nowIso(), JSON.stringify({ url: w.pkg.sources[0].url, finalUrl: w.pkg.sources[0].url, css: { w: 900, h: 1400 }, scale: 2, words, pii: [] }));
  const hooks = {}; // a test may act while the crop is made
  const ctx = { ...w.ctx, ...(ready ? { objectTemplates: templates } : {}), objectCropper: async () => { await hooks.crop?.(); return PNG; } };
  const jobOf = (id) => w.db.get('SELECT * FROM jobs WHERE id = ?', id);
  const jobCount = () => w.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'engine.reels'").n;
  const entry = (id) => {
    const payload = JSON.parse(jobOf(id).payload_json);
    const name = path.basename(payload.specFile);
    return { job: { id }, payload, name, spec: JSON.parse(fs.readFileSync(payload.specFile, 'utf8')), reelId: stableReelId(payload.projectDir, name) };
  };
  const remake = async (action, object) => entry((await remakeShot(ctx, w.item.id, 's1', { versionId: w.version.id, action, ...(object ? { object } : {}) }, TOOLS)).data.job.id);
  const master = async () => entry((await masterShot(ctx, w.item.id, 's1', { versionId: w.version.id }, TOOLS)).data.job.id);
  const line = { lineId: 's1', look: '3d', textHash, seconds: 1 };
  const row = () => withThreeDStates(w.db, [{ lineId: 's1', look: '3d', state: 'none' }], { contentId: w.item.id, versionId: w.version.id, lines: [line], minutesFor: () => null, settings: w.settings })[0];
  return { ...w, ctx, hooks, textHash, jobOf, jobCount, remake, master, row, shotsFolder: () => path.join(w.root, '_shots') };
}
