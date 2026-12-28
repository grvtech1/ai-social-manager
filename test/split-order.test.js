// Half screen, either way round (18 Oct, his choice per video): "faceTop" (you on top, the clip below, as before)
// or "clipTop" (the clip on top in the clear band under the platform's top icons, you below with your face above
// the line where the platform's caption, name and buttons start). Geometry, the lift into your window, the
// stacking and the slide-in, checked on numbers and on the pixels of real encodes.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { splitFrameOf } from '../src/media/render.js';
import { sceneSvg, splitFrame } from '../src/media/slides.js';
import { pageFrameFor } from '../src/media/page-motion.js';
import { createMotionCard } from '../src/media/motion-cards.js';
import { styleOfSettings } from '../src/media/card-style.js';
import { composeFace, splitLift, stackSplit, SLIDE } from '../src/media/split.js';
import { visualSchema } from '../src/content/package-schema.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { applyPresenter } from '../src/content/presenter.js';
import { defaultSettings, freshDb, settingsFor } from './helpers.js';

const noFfmpeg = !ffmpegVersion() && 'FFmpeg not installed';
const SETTINGS = {
  production: { safeArea: { top: 220, bottom: 470, left: 72, right: 150 }, captions: { fontSize: 68 } },
  presenter: { presenterHeight: 820, splitOrder: 'faceTop' },
};

test('splitFrame: you on top is as before; the clip on top sits under the top icons and you below, face above the caption line', () => {
  const a = splitFrame(SETTINGS);
  assert.deepEqual([a.order, a.presH, a.clipH, a.seamY, a.presY, a.clipY, a.top, a.bottom, a.captionTop, a.captionBottom, a.faceAt], ['faceTop', 820, 1100, 820, 0, 820, 88, 574, 754, 886, 0.56]);
  const b = splitFrame(SETTINGS, 'clipTop');
  assert.deepEqual([b.order, b.seamY, b.presY, b.clipY], ['clipTop', 1100, 1100, 0]);
  // The clip's content keeps clear of the top icons (220 px) and of the caption on the seam.
  assert.ok(b.top >= 220, `content starts at ${b.top}`);
  assert.ok(b.bottom + 40 <= b.captionTop, `content ends at ${b.bottom}, the seam caption starts at ${b.captionTop}`);
  assert.deepEqual([b.captionTop, b.captionBottom], [1100 - 66, 1100 + 66]);
  // More clear room for a page or a headline than in the clip half below (486 px there).
  assert.ok(b.bottom - b.top > (a.bottom - a.top) + 150, `${b.bottom - b.top} px against ${a.bottom - a.top} px`);
  // Your face centre (and your chin ~120 px under it) above the line where the platform's caption starts.
  const faceRow = b.presY + b.faceAt * b.presH;
  assert.ok(faceRow + 120 <= 1920 - 470 + 1, `face centre at ${faceRow}`);
  assert.ok(faceRow - 200 > b.captionBottom - 80, 'and the top of your head under the seam caption');
  // The Setup default decides when no order is given.
  assert.equal(splitFrame({ ...SETTINGS, presenter: { ...SETTINGS.presenter, splitOrder: 'clipTop' } }).order, 'clipTop');
});

test('splitFrame, the clip on top and his head measured: his whole head has room between the seam and the caption line of the platform', () => {
  // as shares of his picture: hair and chin of a head that fills a third of it, of a small one and of one that comes close
  for (const [name, headTop, faceY, neck, seam] of [['a third', 534, 768, 1119, 840], ['small', 600, 740, 900, 1100], ['close', 400, 760, 1200, 702]]) {
    const f = splitFrame(SETTINGS, 'clipTop', { headTop: headTop / 1920, faceY: faceY / 1920, neck: neck / 1920 });
    assert.deepEqual([f.seamY, f.clipH, f.presY, f.presH, f.canvas.h], [seam, seam, seam, 1920 - seam, seam], name);
    const row = (y) => f.presY + f.faceAt * f.presH + y - faceY; // of his picture, in the frame
    assert.ok(row(headTop) >= f.seamY + 23, `${name}: his hair at ${row(headTop)}, the seam at ${f.seamY}`);
    if (name !== 'close') assert.ok(row(neck) <= 1920 - 470, `${name}: his chin at ${row(neck)}`);
    assert.ok(f.captionBottom < f.seamY && f.bottom + 40 <= f.captionTop && f.top === 236, `${name}: the caption is over the seam, the clip's content over the caption`);
    assert.ok(f.bottom - f.top >= 300, `${name}: ${f.bottom - f.top} rows for the clip`);
  }
  const head = { headTop: 0.28, faceY: 0.4, neck: 0.58 };
  assert.deepEqual(splitFrame(SETTINGS, 'faceTop', head), splitFrame(SETTINGS, 'faceTop'), 'you on top: as before');
  assert.deepEqual(splitFrame(SETTINGS, 'clipTop', null), splitFrame(SETTINGS, 'clipTop'), 'nobody measured him: as before');
});

/** The two halves of a split video with the clip on top whose points have these cards; his head fills `rows` of his picture (null: not measured). */
function halvesWith(cards, rows, { scan = { width: 1080, height: 1920 }, settings = defaultSettings(), motion = [] } = {}) {
  const head = rows && { headTop: 480 / 1920, faceY: (480 + rows / 2) / 1920, neck: (480 + rows) / 1920 };
  const db = { get: (_sql, id) => (id === 'ast_him' ? { id, meta_json: JSON.stringify({ ...(head ? { head } : {}), takeFace: { ...scan, rows: [] } }) } : undefined) };
  return splitFrameOf(db, settings, { presenter: { layout: 'split', splitOrder: 'clipTop', assetId: 'ast_him' }, sources: [{ id: 'src1', publisher: 'example.com' }],
    scenes: [...cards.map((visual, i) => ({ id: `s${i}`, visual })), ...motion.map((m, i) => ({ id: `m${i}`, visual: CARDS.title, broll: { kind: 'motion', motion: m } }))] });
}
const words = (n) => 'Paste your notes and ask for the three main points in simple words'.split(' ').slice(0, n).join(' ');
const sides = { leftLabel: 'Before', leftText: `${words(13)}. ${words(9)}`, rightLabel: 'After', rightText: `${words(13)}. ${words(9)}` };
const CARDS = {
  title: { type: 'title', headline: 'How AI reads your text', kicker: 'Basics' },
  bullets: { type: 'bullets', heading: 'What to do now', items: [words(8), words(9), words(7), words(8)] },
  flow: { type: 'flow', heading: 'How it works', steps: [words(4), words(5), words(3), words(4)] },
  compare: { type: 'compare', heading: 'Old and new', ...sides },
  prompt: { type: 'prompt', label: 'Say this', text: `${words(13)}. ${words(13)}. ${words(13)}` },
};

test('the clip on top and a close head: a card that fitted before still fits, and his head gets the room that is left', () => {
  const settings = defaultSettings();
  const fits = (visual, frame) => sceneSvg({ visual, settings, frame }).overflow.length === 0;
  const table = {};
  for (const [name, card] of Object.entries(CARDS)) assert.deepEqual(visualSchema.parse(card), card, `${name}: a card as the app has it`);
  for (const rows of [500, 585, 624, 650, 700, 748, 900]) {
    const bare = halvesWith([], rows).seamY;
    for (const [name, card] of Object.entries(CARDS)) {
      assert.ok(fits(card, halvesWith([card], null)), `${name} fitted before`);
      const frame = halvesWith([CARDS.title, card], rows);
      (table[rows] ??= []).push(frame.seamY);
      assert.ok(fits(card, frame), `${name} over a head of ${rows} rows: the seam at ${frame.seamY}`);
      assert.ok(frame.seamY >= bare && frame.seamY <= 1100, `${name}, ${rows}: ${frame.seamY}`);
      assert.equal(frame.seamY === bare, fits(card, halvesWith([], rows)), `${name}, ${rows}: only as low as the card needs`);
    }
  }
  assert.equal(halvesWith([CARDS.title, CARDS.prompt], 585).seamY, halvesWith([], 585).seamY, 'cards with room: his whole head');
  // title, bullets, flow, compare, prompt: as the rule before cardFits had them, which drew each card
  assert.deepEqual(table, {
    500: [926, 926, 926, 976, 926], 585: [840, 840, 850, 970, 840], 624: [802, 802, 852, 972, 802], 650: [776, 806, 856, 976, 806],
    700: [726, 806, 856, 976, 806], 748: [712, 802, 852, 972, 802], 900: [712, 802, 852, 972, 802],
  });
});

test('the seam is chosen by measuring the cards: nothing is drawn for it', () => {
  const drawn = mock.method(Resvg.prototype, 'render');
  try {
    const cards = Array.from({ length: 8 }, (_, i) => ({ ...CARDS.bullets, heading: `What to do now ${i}` }));
    // his head of 655 rows gives seams no other test asks for: a kept layer would hide a drawing
    assert.equal(halvesWith(cards, 655).seamY, 810);
    assert.equal(drawn.mock.callCount(), 0);
  } finally {
    drawn.mock.restore();
  }
});

test('a motion card asks for its room too, and is not drawn for it', () => {
  const quote = { type: 'quote', text: `${words(13)}. ${words(13)}`, who: 'Someone', sourceId: 'src1' };
  const settings = defaultSettings();
  const notes = (frame) => createMotionCard({ spec: { ...quote, chip: 'example.com' }, duration: 6, frame: pageFrameFor(settings, { full: false, splitF: frame }), style: styleOfSettings(settings) }).notes;
  const drawn = mock.method(Resvg.prototype, 'render');
  try {
    const bare = halvesWith([], 748);
    assert.equal(notes(bare).length, 1, 'too long for the room his head leaves');
    const frame = halvesWith([], 748, { motion: [quote] });
    assert.deepEqual(notes(frame), []);
    assert.ok(frame.seamY > bare.seamY && frame.seamY <= 802, `the seam at ${frame.seamY}`);
    assert.equal(drawn.mock.callCount(), 0);
  } finally {
    drawn.mock.restore();
  }
});

test('the clip on top and a recording of his own that is wide: it is cut to the height of his part, so the seam stays', () => {
  const plain = halvesWith([], null);
  assert.deepEqual(halvesWith([], 585, { scan: { width: 1920, height: 1080 } }), plain);
  assert.notEqual(halvesWith([], 585).seamY, plain.seamY);
});

test('pageFrameFor: a page card in a clip half on top gets the clear band under the top icons', () => {
  const below = pageFrameFor(SETTINGS, { full: false });
  const above = pageFrameFor(SETTINGS, { full: false, order: 'clipTop' });
  assert.equal(below.safe.y, 88);
  assert.ok(above.safe.y >= 220 && above.safe.y + above.safe.h <= 1100 - 66, JSON.stringify(above.safe));
  assert.ok(above.safe.h > below.safe.h);
});

test('splitLift: into the bottom window your frame moves down, never more than the clip half covers', () => {
  const stand = { cropY: 0, shift: 0 }; // where he filmed himself
  // A phone clip, face 42 % down (806 px): the bottom window starts at 1020 and holds the face 30 % down (270 px).
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: 900, stand, windowAt: 0.3, order: 'clipTop' }), 484);
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.05, presH: 900, stand, windowAt: 0.3, order: 'clipTop' }), 1020, 'at most the clip half');
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: 900, stand }), 302, 'you on top: as before');
  // moved down for what stands above him, he has that much less to go down and that much more to go up
  const lower = { cropY: 0, shift: 200 };
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: 900, stand: lower, windowAt: 0.3, order: 'clipTop' }), 284);
  assert.equal(splitLift({ iw: 1080, ih: 1920, faceY: 0.42, presH: 900, stand: lower }), 502);
});

async function rgbAt(file, t, x, y) {
  const raw = path.join(path.dirname(file), `px-${t}-${x}-${y}.rgb`);
  await ffmpeg(['-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-vf', `crop=16:16:${x - 8}:${y - 8},format=rgb24`, '-f', 'rawvideo', raw]);
  const b = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  return [0, 1, 2].map((c) => {
    let s = 0;
    for (let i = c; i < b.length; i += 3) s += b[i];
    return Math.round(s / (b.length / 3));
  });
}
const near = (rgb, want, tol = 40) => rgb.every((v, i) => Math.abs(v - want[i]) <= tol);
const RED = [255, 0, 0];
const YELLOW = [255, 255, 0];
const GREEN = [0, 255, 0];
const BLUE = [0, 0, 255];

test('stackSplit: the clip half goes over you when the clip is on top', { skip: noFfmpeg, timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-order-'));
  try {
    const frame = splitFrame(SETTINGS, 'clipTop');
    const presenterFile = path.join(dir, 'presenter.mp4');
    const clip = path.join(dir, 'clip_0.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=red:s=1080x${frame.presH}:r=30:d=1`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', presenterFile]);
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=blue:s=1080x${frame.clipH}:r=30:d=1`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', clip]);
    const out = await stackSplit({ dir, presenterFile, clipFiles: [clip], settings: SETTINGS, frame, total: 1 });
    assert.ok(near(await rgbAt(out, 0.5, 540, 400), BLUE), 'the clip on top');
    assert.ok(near(await rgbAt(out, 0.5, 540, 1500), RED), 'you below');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a split point with the clip on top: the clip half comes down from the top, your frame moves down into the bottom window, no blend', { skip: noFfmpeg, timeout: 180_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-order2-'));
  try {
    const PRES = 900;
    const CLIP = 1920 - PRES;
    // Your full frame: red above the middle, yellow below. The split picture: blue clip half on top, green window below.
    const presenterFile = path.join(dir, 'presenter.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=1080x1920:r=30:d=5,drawbox=x=0:y=960:w=1080:h=960:color=yellow:t=fill', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', presenterFile]);
    const splitFile = path.join(dir, 'split.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', `color=c=blue:s=1080x1920:r=30:d=5,drawbox=x=0:y=${CLIP}:w=1080:h=${PRES}:color=0x00ff00:t=fill`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '12', splitFile]);
    const out = await composeFace({ dir, presenterFile, overlays: [], total: 5, splitFile, splitWindows: [[1, 3]], splitPresH: PRES, splitLift: 300, splitOrder: 'clipTop' });
    assert.ok(near(await rgbAt(out, 0.5, 540, 300), RED) && near(await rgbAt(out, 0.5, 540, 1700), YELLOW), 'before: your frame only');
    const mid = 1 + SLIDE / 2;
    // Half way (eased 0.5): the clip half's lower edge is at 1020 × 0.5 = 510; your frame has moved down 150 px.
    assert.ok(near(await rgbAt(out, mid, 540, 300), BLUE), 'the clip half is coming down');
    assert.ok(near(await rgbAt(out, mid, 540, 700), RED, 20), 'under it, your frame (moved down)');
    assert.ok(near(await rgbAt(out, mid, 540, 1080), RED, 20) && near(await rgbAt(out, mid, 540, 1150), YELLOW, 20), 'your yellow rows from 960 now start at 1110');
    assert.ok(near(await rgbAt(out, mid, 540, 1500), YELLOW, 20), 'no window fading in over your moving frame');
    assert.ok(near(await rgbAt(out, 1 + SLIDE + 0.07, 540, 1500), GREEN, 20), 'then your window, whole, in one cut');
    assert.ok(near(await rgbAt(out, 2, 540, 300), BLUE) && near(await rgbAt(out, 2, 540, 1500), GREEN));
    assert.ok(near(await rgbAt(out, 3 - SLIDE / 2, 540, 300), BLUE) && near(await rgbAt(out, 3 - SLIDE / 2, 540, 1500), YELLOW, 20), 'leaving the same way');
    assert.ok(near(await rgbAt(out, 3.5, 540, 300), RED) && near(await rgbAt(out, 3.5, 540, 1700), YELLOW), 'after: your frame only');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function scriptPackage(settings) {
  const { packageFromIdea } = await import('../src/scripting/template.js');
  const { getIdea } = await import('../src/research/ideas.js');
  const idea = getIdea('counter-arguments');
  return { idea, pkg: packageFromIdea(idea, settings) };
}

test('applyPresenter keeps the video\'s half-screen choice when the presenter changes', async () => {
  const db = freshDb();
  try {
    const { pkg: base } = await scriptPackage(settingsFor(db, {}));
    const pkg = { ...base, presenter: { mode: 'camera', assetId: 'a1', focusY: 0.4, splitOrder: 'clipTop' } };
    const next = applyPresenter(pkg, { mode: 'camera', assetId: 'a2', focusY: 0.45 });
    assert.equal(next.presenter.splitOrder, 'clipTop');
    assert.equal(applyPresenter(pkg, { mode: 'camera', assetId: 'a2', splitOrder: 'faceTop' }).presenter.splitOrder, 'faceTop');
  } finally {
    db.close();
  }
});

test('setSplitOrder: a new version with this video\'s choice, recorded as his decision; anything else is refused', async () => {
  const { createContentItem, addVersion, currentVersion } = await import('../src/content/store.js');
  const { setSplitOrder } = await import('../src/content/presenter-actions.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, {});
    const { idea, pkg } = await scriptPackage(settings);
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    assert.throws(() => setSplitOrder(db, settings, item.id, 'clipTop'), /no presenter/, 'no presenter: nothing to arrange');
    addVersion(db, item.id, { ...pkg, presenter: { mode: 'camera', assetId: null, focusY: 0.4 } }, { createdBy: 'owner' });
    const before = currentVersion(db, item.id).version_no;
    const r = setSplitOrder(db, settings, item.id, 'clipTop');
    assert.equal(r.splitOrder, 'clipTop');
    const v = currentVersion(db, item.id);
    assert.equal(v.version_no, before + 1);
    assert.equal(v.package.presenter.splitOrder, 'clipTop');
    assert.equal(db.get("SELECT COUNT(*) AS n FROM edit_decisions WHERE content_id = ? AND kind = 'layout.split_order'", item.id).n, 1);
    assert.throws(() => setSplitOrder(db, settings, item.id, 'sideways'), /on top/);
    assert.deepEqual(setSplitOrder(db, settings, item.id, 'clipTop'), { unchanged: true, splitOrder: 'clipTop' });
  } finally {
    db.close();
  }
});

test('renders a split video with the clip on top for real: the clip plays in the top half, you below, captions on the seam', { skip: noFfmpeg, timeout: 420_000 }, async () => {
  const { paths } = await import('../src/config.js');
  const { addVersion, createContentItem } = await import('../src/content/store.js');
  const { setBroll, withDisclosures } = await import('../src/content/presenter.js');
  const { renderContent } = await import('../src/media/render.js');
  const { runQc } = await import('../src/qc/run.js');
  const { newId, nowIso, sha256File } = await import('../src/core/util.js');
  const db = freshDb();
  try {
    const settings = settingsFor(db, { production: { motion: 'none', voice: { provider: 'sapi' } }, hardware: { x264Preset: 'ultrafast' }, review: { humanOnly: false } });
    fs.mkdirSync(paths.uploads, { recursive: true });
    const add = async (kind, file, extra = {}) => {
      const id = newId('ast');
      db.run(`INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, voice_consent, illustrative, privacy_checked, content_id, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'owned', 1, 0, 1, ?, ?)`, id, kind, file, path.basename(file), await sha256File(file), extra.origin ?? 'user_upload', '', '', null, nowIso());
      return id;
    };
    // A dark grey photo of "you" and a bright yellow clip: where each lands is read off the picture.
    const photo = path.join(paths.uploads, `face-${Date.now()}.png`);
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0x303840:s=900x1200', '-frames:v', '1', photo]);
    const clip = path.join(paths.uploads, `clip-${Date.now()}.mp4`);
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xeeee22:s=720x1280:r=24:d=2', '-pix_fmt', 'yuv420p', clip]);
    const photoId = await add('presenter_photo', photo);
    const clipId = await add('ai_video', clip, { origin: 'generated' });
    const { idea, pkg: base } = await scriptPackage(settings);
    let pkg = applyPresenter(base, { mode: 'photo', assetId: photoId, splitOrder: 'clipTop' });
    pkg = withDisclosures(setBroll(pkg, pkg.scenes[1].id, { kind: 'ai', assetId: clipId, prompt: 'test' }), { syntheticVideo: true });
    const item = createContentItem(db, { title: idea.title, series: idea.series, pillar: idea.pillar });
    addVersion(db, item.id, pkg, { createdBy: 'template' });
    await renderContent({ db, secrets: null, settings, contentId: item.id });
    const r = db.get("SELECT * FROM renders WHERE content_id = ? AND status = 'succeeded'", item.id);
    const t = JSON.parse(r.timings_json);
    assert.deepEqual([t.layout, t.splitOrder], ['split', 'clipTop']);
    const frame = splitFrame(settings, 'clipTop');
    const s = t.scenes[1];
    const mid = (s.start + s.end) / 2;
    const top = await rgbAt(r.video_path, mid, 540, Math.round(frame.clipH / 2));
    const below = await rgbAt(r.video_path, mid, 540, frame.presY + 400);
    assert.ok(top[0] > 170 && top[1] > 170 && top[2] < 120, `the yellow clip plays in the top half (${top})`);
    assert.ok(below.every((v) => v < 110), `you (the dark photo) below (${below})`);
    const ass = fs.readFileSync(r.ass_path, 'utf8');
    assert.match(ass, new RegExp(`,${1920 - frame.captionBottom},1\n`), 'the captions sit on the seam between the clip and you');
    const qc = await runQc({ db, settings, contentId: item.id, recheck: false });
    assert.notEqual(qc.result, 'fail', JSON.stringify(qc));
  } finally {
    db.close();
  }
});
