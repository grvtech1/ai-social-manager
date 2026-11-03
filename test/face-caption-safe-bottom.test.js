// Face-first captions need a smaller bottom safe area than every other layout. In a face-first video the speaker fills
// the frame, so a caption that must stay above the default 470 px zone (y < 1450) has no clear band under the neck and
// jumps above the head. Until now the owner set safeArea.bottom to 200 for one render and restored 470 by hand
// (hotfix 4ee2e40 never merged). This file pins the proper fix:
//   - the cap is a named constant; Setup's safeArea.bottom (470) stays the default for everything else;
//   - only a face-first render whose face was measured is capped; every other layout renders byte-identical to main;
//   - face-first captions never go below the cap line (y = 1920 - cap) and never across the face band;
//   - no face data: the current behaviour, with a warning, never a crash.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { buildAss, CAPTION_OUTLINE, CAPTION_SHADOW } from '../src/media/captions.js';
import { buildKineticAss } from '../src/moves/captions-kinetic.js';
import { FACE_FULL_AT, H, layoutFrame, splitFrame } from '../src/media/slides.js';
import { FACE_CAPTION_SAFE_BOTTOM, captionZoneViolations, captionZoneWarning, faceCaptionZone } from '../src/media/face-caption-zone.js';
import { renderSettings } from '../src/media/render.js';
import { sha256File } from '../src/core/util.js';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const LINE = H - FACE_CAPTION_SAFE_BOTTOM; // the lowest the INK of a face-first caption may reach: y = 1720
// A caption's outline and shadow reach below the box the builder places (measured on a real frame: up to 6 px), so the box
// is kept that much above the line: its safe-area value is the cap plus the outline and the shadow.
const EDGE = CAPTION_OUTLINE + CAPTION_SHADOW;
const BOX_SAFE_BOTTOM = FACE_CAPTION_SAFE_BOTTOM + EDGE;
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const faceCue = (text, { faceTop = 740, faceBottom = 1385 } = {}) => ({ start: 0, end: 2, text, faceTop, faceBottom, upperBandOccupied: false });
const zoned = (settings = defaultSettings()) => faceCaptionZone(settings, { face: true, faceMeasured: true });

// ── the zone: a named cap, applied to face-first with a measured face only ───────────────────────────────────────────

test('the cap is a named constant, smaller than the default safe area; the default setting stays 470', () => {
  assert.equal(FACE_CAPTION_SAFE_BOTTOM, 200);
  assert.equal(defaultSettings().production.safeArea.bottom, 470, 'Setup keeps its own value: no more editing it per video');
  assert.ok(FACE_CAPTION_SAFE_BOTTOM < defaultSettings().production.safeArea.bottom);
});

test('face-first with a measured face: the bottom safe area is capped on a copy, never on the given settings', () => {
  const settings = defaultSettings();
  const before = structuredClone(settings);
  const zone = zoned(settings);
  assert.equal(zone.capped, true);
  assert.equal(zone.safeBottom, BOX_SAFE_BOTTOM, 'the cap plus the outline and the shadow');
  assert.equal(zone.settings.production.safeArea.bottom, BOX_SAFE_BOTTOM);
  assert.notEqual(zone.settings, settings, 'a new object');
  assert.deepEqual(settings, before, 'the settings given are untouched (immutable)');
  assert.equal(settings.production.safeArea.bottom, 470);
  // Everything else is as it was: only the bottom of the safe area moved.
  assert.deepEqual({ ...zone.settings.production.safeArea, bottom: 470 }, settings.production.safeArea);
  assert.equal(zone.reason, 'capped');
  assert.deepEqual(zone.settings.production.captions, settings.production.captions);
  assert.deepEqual(zone.settings.brand, settings.brand);
});

test('not face-first: the very same settings object comes back (every other layout renders as before)', () => {
  const settings = defaultSettings();
  const zone = faceCaptionZone(settings, { face: false, faceMeasured: true });
  assert.equal(zone.settings, settings);
  assert.equal(zone.capped, false);
  assert.equal(zone.safeBottom, 470);
  assert.equal(zone.reason, 'not-face-first');
});

test('face-first but the face could not be measured: no cap, the current behaviour is kept', () => {
  const settings = defaultSettings();
  const zone = faceCaptionZone(settings, { face: true, faceMeasured: false });
  assert.equal(zone.settings, settings);
  assert.equal(zone.capped, false);
  assert.equal(zone.safeBottom, 470);
  assert.equal(zone.reason, 'face-not-measured');
});

test('the cap never raises the zone: a safe area already at or under it is kept', () => {
  for (const bottom of [0, 120, 200, BOX_SAFE_BOTTOM]) {
    const settings = defaultSettings();
    settings.production.safeArea.bottom = bottom;
    const zone = zoned(settings);
    assert.equal(zone.settings, settings, `bottom ${bottom}`);
    assert.equal(zone.safeBottom, bottom);
    assert.equal(zone.capped, false);
    assert.equal(zone.reason, 'already-within-cap');
  }
  const tall = defaultSettings();
  tall.production.safeArea.bottom = 800; // the most Setup allows
  assert.equal(zoned(tall).safeBottom, BOX_SAFE_BOTTOM);
  tall.production.safeArea.bottom = BOX_SAFE_BOTTOM + 1;
  assert.equal(zoned(tall).safeBottom, BOX_SAFE_BOTTOM, 'one px over is capped');
});

test('a cap larger than the frame, or one that makes no sense, changes nothing and never throws', () => {
  const settings = defaultSettings();
  for (const cap of [H, H + 5000, Infinity]) {
    const zone = faceCaptionZone(settings, { face: true, faceMeasured: true, cap });
    assert.equal(zone.settings, settings, `cap ${cap}`);
    assert.equal(zone.safeBottom, 470);
  }
  for (const cap of [NaN, -1, '200', null, {}]) {
    const zone = faceCaptionZone(settings, { face: true, faceMeasured: true, cap });
    assert.equal(zone.settings, settings, `cap ${String(cap)}`);
    assert.equal(zone.reason, 'invalid-cap');
  }
});

// ── golden: every other layout renders byte-identical to main ────────────────────────────────────────────────────────
// The expected values were taken from main (7ec64de) before this change.

const GOLD_CUES = [{ start: 0, end: 1.2, text: 'Clear words' }, { start: 1.2, end: 2.6, text: 'Internationalisation matters' }];

test('golden: a full-frame (non face-first) video builds the same ASS as main', () => {
  const settings = defaultSettings();
  const direct = buildAss(GOLD_CUES, { settings, frame: layoutFrame(settings) });
  const zone = faceCaptionZone(settings, { face: false, faceMeasured: true });
  const viaZone = buildAss(GOLD_CUES, { settings: zone.settings, frame: layoutFrame(zone.settings) });
  assert.equal(viaZone.ass, direct.ass);
  assert.equal(sha(viaZone.ass), 'bb25b3fdfc06083a17597176fbb5f9272f4aef13c2989e7d86737b35cc0c1205');
  assert.match(viaZone.ass, /Style: Caption,Inter ExtraBold,76,&H00FFFFFF,&H003FD2FF,&H00000000,&H64000000,0,0,0,0,100,100,1,0,1,7,3,2,72,150,470,1\n/);
  assert.deepEqual(viaZone.placements.map((p) => p.bottom), [1450, 1450], 'captions end at y = 1920 - 470');
});

test('golden: a split video\'s seam caption builds the same ASS as main', () => {
  const settings = defaultSettings();
  settings.production.captions.maxLines = 1;
  const seam = [{ start: 0, end: 1.5, text: 'On the seam', marginV: 960 }];
  const zone = faceCaptionZone(settings, { face: false, faceMeasured: true });
  const { ass } = buildAss(seam, { settings: zone.settings, frame: splitFrame(zone.settings) });
  assert.equal(sha(ass), '660c41514b9a1ed079027b1852cc2122d102ba0d19a8deb7cf1b06b2b06c0d73');
  assert.match(ass, /,72,150,1028,1\n/);
});

test('golden: face-first with no face data keeps the full 470 px zone, like main', () => {
  const settings = defaultSettings();
  const zone = faceCaptionZone(settings, { face: true, faceMeasured: false });
  const { ass, placements } = buildAss(GOLD_CUES, { settings: zone.settings, frame: layoutFrame(zone.settings) });
  assert.equal(sha(ass), 'bb25b3fdfc06083a17597176fbb5f9272f4aef13c2989e7d86737b35cc0c1205');
  assert.deepEqual(placements.map((p) => p.bottom), [1450, 1450]);
});

// ── face-first captions through the app's own caption builder ───────────────────────────────────────────────────────

test('the bug: with the default 470 a low neck sends a face-first caption above the head; capped, it sits under the neck', () => {
  const settings = defaultSettings();
  const cue = faceCue('Clear words', { faceTop: 740, faceBottom: 1385 });
  const before = buildAss([cue], { settings, frame: layoutFrame(settings) });
  assert.deepEqual(before.fallbacks.map((f) => f.mode), ['above-head'], 'main: no room under the neck inside y < 1450');
  assert.ok(before.placements[0].bottom < 740, 'main: the caption is above the head');

  const zone = zoned(settings);
  const after = buildAss([cue], { settings: zone.settings, frame: layoutFrame(zone.settings) });
  assert.deepEqual(after.fallbacks, [], 'capped: no fallback');
  const p = after.placements[0];
  assert.ok(p.bottom + EDGE <= LINE, `ends at ${p.bottom} (+${EDGE} outline and shadow), the line is ${LINE}`);
  assert.ok(p.bottom - p.height >= 1385, `starts at ${p.bottom - p.height}, the neck is 1385`);
  assert.deepEqual(captionZoneViolations(after.placements, { safeBottom: zone.safeBottom }), []);
});

test('one line and two lines: both end on or above y = 1720 and start below the neck', () => {
  const zone = zoned();
  const frame = layoutFrame(zone.settings);
  const one = buildAss([faceCue('Clear words')], { settings: zone.settings, frame }).placements[0];
  const two = buildAss([faceCue('Internationalisation matters')], { settings: zone.settings, frame }).placements[0];
  assert.ok(two.height > one.height * 1.6, `two lines (${two.height}) are about twice one line (${one.height})`);
  for (const p of [one, two]) {
    assert.ok(p.bottom + EDGE <= LINE, `bottom ${p.bottom} (+${EDGE} outline and shadow) against the line ${LINE}`);
    assert.ok(p.bottom - p.height >= 1385, `top ${p.bottom - p.height}`);
  }
});

test('a long word that fits is placed under the neck; one that cannot fit is reported, never pushed below the line', () => {
  const zone = zoned();
  const frame = layoutFrame(zone.settings);
  const long = buildAss([faceCue('Cryptocurrency exchanges')], { settings: zone.settings, frame });
  assert.deepEqual(long.issues, []);
  assert.ok(long.placements[0].bottom <= LINE);
  const absurd = buildAss([faceCue('Supercalifragilisticexpialidocious')], { settings: zone.settings, frame });
  assert.ok(absurd.issues.some((i) => /does not fit|wider than/.test(i.reason)), 'named, not silently clipped');
  assert.ok(absurd.placements[0].bottom <= LINE);
});

test('sweep: for every neck height, 1 line, 2 lines and a long word never end below the line or cross the face', () => {
  const zone = zoned();
  const frame = layoutFrame(zone.settings);
  const modes = new Set();
  let checked = 0;
  for (let neck = 900; neck <= 1700; neck += 40) {
    for (const text of ['Clear words', 'Internationalisation matters', 'Cryptocurrency exchanges']) {
      const r = buildAss([faceCue(text, { faceTop: 740, faceBottom: neck })], { settings: zone.settings, frame });
      const headers = r.fallbacks.filter((f) => f.mode === 'header').map((f) => f.index);
      for (const f of r.fallbacks) modes.add(f.mode);
      assert.deepEqual(captionZoneViolations(r.placements, { safeBottom: zone.safeBottom, headerIndexes: headers }), [], `neck ${neck}, "${text}"`);
      checked += 1;
    }
  }
  assert.equal(checked, 21 * 3);
  assert.ok(modes.has('above-head'), 'the sweep reaches necks too low for any caption below them');
});

test('a neck too low for any caption under it: the caption goes above the head, still not below the line, no throw', () => {
  const zone = zoned();
  const r = buildAss([faceCue('Clear words', { faceTop: 740, faceBottom: 1700 })], { settings: zone.settings, frame: layoutFrame(zone.settings) });
  assert.deepEqual(r.fallbacks.map((f) => f.mode), ['above-head']);
  assert.ok(r.placements[0].bottom <= 740);
});

test('kinetic captions follow the same cap', () => {
  const zone = zoned();
  zone.settings.production.captions.style = 'kinetic';
  const r = buildKineticAss([faceCue('Clear words here')], { settings: zone.settings, frame: layoutFrame(zone.settings), accent: '#22D3EE' });
  assert.ok(r.placements.length >= 1);
  assert.deepEqual(captionZoneViolations(r.placements, { safeBottom: zone.safeBottom }), []);
  assert.ok(r.placements.every((p) => p.bottom > 1450), 'lower than the default zone allows');
});

test('mixed layouts: a split point keeps its seam caption, a face point gets the capped zone', () => {
  const zone = zoned();
  const frame = layoutFrame(zone.settings);
  const seam = { start: 0, end: 1.5, text: 'On the seam', marginV: 960 };
  const r = buildAss([seam, faceCue('Clear words')], { settings: zone.settings, frame });
  assert.equal(r.placements[0].bottom, 960, 'the seam is the seam');
  assert.ok(r.placements[1].bottom <= LINE && r.placements[1].bottom > 1450);
  assert.deepEqual(captionZoneViolations(r.placements, { safeBottom: zone.safeBottom }), []);
});

test('captionZoneViolations names a box below the line or across the face, and leaves header-band captions to the line check', () => {
  const ok = { index: 0, bottom: 1700, height: 120, faceTop: 700, faceBottom: 1400 };
  assert.deepEqual(captionZoneViolations([ok], { safeBottom: 200 }), []);
  const low = { index: 1, bottom: 1800, height: 120, faceTop: 700, faceBottom: 1400 };
  assert.deepEqual(captionZoneViolations([low], { safeBottom: 200 }).map((v) => v.kind), ['below-safe-line']);
  const across = { index: 2, bottom: 1500, height: 200, faceTop: 700, faceBottom: 1400 };
  assert.deepEqual(captionZoneViolations([across], { safeBottom: 200 }).map((v) => v.kind), ['over-face']);
  const header = { index: 3, bottom: 400, height: 200, faceTop: 300, faceBottom: 1400 };
  assert.deepEqual(captionZoneViolations([header], { safeBottom: 200, headerIndexes: [3] }), [], 'the picture is moved under a header');
  assert.deepEqual(captionZoneViolations([{ index: 4, bottom: 900, height: 124 }], { safeBottom: 200 }), [], 'no face data: only the line is checked');
});

test('captionZoneWarning: silent when every caption is in place, else says how many and what (for the render log)', () => {
  const fine = [{ index: 0, bottom: 1700, height: 120, faceTop: 700, faceBottom: 1400 }];
  assert.equal(captionZoneWarning(fine, { safeBottom: 210 }), null);
  assert.equal(captionZoneWarning([], { safeBottom: 210 }), null);
  const bad = [{ index: 0, bottom: 1800, height: 120 }, { index: 1, bottom: 1500, height: 200, faceTop: 700, faceBottom: 1400 }, { index: 2, bottom: 1810, height: 120 }];
  const message = captionZoneWarning(bad, { safeBottom: 210 });
  assert.match(message, /^captions: 3 cue\(s\) end below y = 1710 or cross your face \(below-safe-line, over-face\); check them in the exact render$/);
  // A caption in the reserved header band is only held to the line.
  assert.equal(captionZoneWarning([{ index: 5, bottom: 400, height: 200, faceTop: 300, faceBottom: 1400 }], { safeBottom: 210, headerIndexes: [5] }), null);
});

// ── the render fingerprint: a face-first video re-renders once; every other video keeps its fingerprint ──────────────

const pkgWith = (layout) => ({ scenes: [], presenter: { mode: 'camera', assetId: 'ast_x', layout } });

test('fingerprint: a face-first video records the cap; split videos and other zones keep their fingerprint', () => {
  const settings = defaultSettings();
  assert.equal(renderSettings(settings, null, pkgWith('face')).faceCaptionSafeBottom, BOX_SAFE_BOTTOM);
  assert.ok(!('faceCaptionSafeBottom' in renderSettings(settings, null, pkgWith('split'))), 'split: byte-identical to before');
  assert.ok(!('faceCaptionSafeBottom' in renderSettings(settings, null)), 'no presenter: byte-identical to before');
  const slim = defaultSettings();
  slim.production.safeArea.bottom = 150;
  assert.ok(!('faceCaptionSafeBottom' in renderSettings(slim, null, pkgWith('face'))), 'the cap changes nothing here');
  const otherCap = renderSettings(settings, null, pkgWith('face'));
  const tall = defaultSettings();
  tall.production.safeArea.bottom = 600;
  assert.equal(renderSettings(tall, null, pkgWith('face')).faceCaptionSafeBottom, otherCap.faceCaptionSafeBottom, 'the cap, not the setting it replaced');
});

// ── a real render: the wiring in renderContent ─────────────────────────────────────────────────────────────────────

const PERSON = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-person-worker.mjs');
const BOX = path.join(import.meta.dirname, 'fixtures', 'fake-rvm-worker.mjs');
const STAND_IN = { ASM_MATTE_ENGINE: 'rvm', ASM_PYTHON: process.execPath };

function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}

/** Render a face-first video (a 4 s camera clip, depth look) with the given stand-in cut-out; returns timings, log and the ASS. */
async function renderFaceFirst(db, settings, { script, tone }) {
  const { createContentItem, addVersion } = await import('../src/content/store.js');
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const { applyPresenter } = await import('../src/content/presenter.js');
  const { renderContent } = await import('../src/media/render.js');
  const { nowIso } = await import('../src/core/util.js');
  ensureDataDirs();
  // Each render has its own clip: the studio cache is keyed by the clip, and the two cut-outs differ.
  const clip = path.join(paths.uploads, `face-zone-${tone}.mp4`);
  await ffmpeg(['-f', 'lavfi', '-i', `sine=frequency=${tone}:duration=4`, '-filter_complex', `color=c=0xC8C8C8:s=720x1280:r=30:d=4,format=rgb24,drawbox=x=180:y=320:w=360:h=640:color=0x9C7462:t=fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`, '-map', '[v]', '-map', '0:a', '-c:v', 'libx264', '-crf', '8', '-c:a', 'aac', '-shortest', clip]);
  const item = createContentItem(db, { title: `Face zone ${tone}`, series: 'ai-in-30', pillar: 'tutorial' });
  const assetId = `ast_face_zone_${tone}`;
  db.run("INSERT INTO assets (id,kind,path,original_name,sha256,origin,usage_rights,voice_consent,privacy_checked,content_id,created_at) VALUES (?,'presenter_video',?,'camera.mp4',?,'user_upload','owned',1,1,?,?)", assetId, clip, await sha256File(clip), item.id, nowIso());
  addVersion(db, item.id, applyPresenter(packageFromIdea(getIdea('token-basics'), settings), { mode: 'camera', assetId, layout: 'face', background: 'original', look: 'depth', focusY: FACE_FULL_AT }), { createdBy: 'test' }); // the face is where face-first wants it: the picture is not pushed down
  const lines = [];
  const { renderId } = await withEnv({ ...STAND_IN, ASM_MATTE_RVM_SCRIPT: script }, () => renderContent({ db, secrets: null, settings, contentId: item.id, log: (m, _d, level) => lines.push(`${level ?? 'info'}: ${String(m)}`) }));
  const render = db.get('SELECT * FROM renders WHERE id = ?', renderId);
  return { render, timings: JSON.parse(render.timings_json), lines, ass: fs.readFileSync(path.join(render.dir, 'captions.ass'), 'utf8') };
}

const styleMarginV = (ass) => Number(ass.match(/^Style: Caption,(?:[^,]*,){20}(\d+),/m)[1]);
/** Where each caption event ends (y of its bottom edge): its own \pos, else its own MarginV, else the style's. */
const captionBottoms = (ass) => [...ass.matchAll(/^Dialogue: (?:[^,]*,){7}(\d+),[^,]*,(.*)$/gm)].map(([, marginV, text]) => {
  const pos = text.match(/\\pos\((-?[\d.]+),(-?[\d.]+)\)/);
  return pos ? Number(pos[2]) : H - (Number(marginV) || styleMarginV(ass));
});

test('a face-first render with a measured face: captions end between the neck and y = 1720, the setting stays 470', { skip: noFfmpeg, timeout: 600_000 }, async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
    assert.equal(settings.production.safeArea.bottom, 470);
    const { timings, lines, ass } = await renderFaceFirst(db, settings, { script: PERSON, tone: 330 });
    assert.equal(timings.captionClearance.status, 'measured', lines.join('\n'));
    assert.equal(timings.captionClearance.captionSafeBottom, BOX_SAFE_BOTTOM);
    const { faceTop, faceBottom } = timings.captionClearance;
    const ys = captionBottoms(ass);
    const where = `${JSON.stringify(timings.captionClearance)} caption bottoms ${[...new Set(ys)]}\n${lines.join('\n')}`;
    assert.ok(ys.length > 0, `captions are positioned: ${where}`);
    for (const y of ys) {
      assert.ok(y + EDGE <= LINE, `a caption ends at ${y} (+${EDGE} outline and shadow), below the line ${LINE}: ${where}`);
      assert.ok(y - 100 >= faceBottom, `a caption (at least 100 px tall) from ${y - 100} starts above the neck ${faceBottom}: ${where}`);
      assert.ok(y > 1450, `${y}: not squeezed into the default zone: ${where}`);
    }
    assert.ok(faceBottom > faceTop, where);
    assert.ok(!lines.some((l) => /fallback|could not be measured|below the face-caption line/.test(l)), lines.join('\n'));
  } finally {
    db.close();
  }
});

test('a face-first render whose face cannot be measured: the default zone, a warning, no crash', { skip: noFfmpeg, timeout: 600_000 }, async () => {
  const db = freshDb();
  try {
    const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'upload' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: true } });
    const { timings, lines, ass } = await renderFaceFirst(db, settings, { script: BOX, tone: 440 });
    assert.equal(timings.captionClearance.status, 'unknown');
    assert.equal(timings.captionClearance.captionSafeBottom, 470);
    assert.equal(styleMarginV(ass), 470, 'the style is the default 470, not 200');
    assert.ok(captionBottoms(ass).length > 0 && captionBottoms(ass).every((y) => y === 1450), "every caption ends at y = 1920 - 470");
    assert.ok(lines.some((l) => /^warn: captions: face clearance could not be measured.*470/.test(l)), lines.join('\n'));
  } finally {
    db.close();
  }
});
