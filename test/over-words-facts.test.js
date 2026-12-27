// A file over his words brings the same honest words as a file on a script line (src/content/line-facts.js): the AI label
// of the platforms and the credit. Taken off again, both are as they were before it came. Made-up files only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFor } from './helpers.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft } from '../src/content/edit-drafts.js';
import { usesAiClips } from '../src/content/line-facts.js';
import { withDisclosures } from '../src/content/presenter.js';
import { contentChecks } from '../src/qc/checks.js';
import { stockCredit } from '../src/media/stock.js';
import { addFile, over, overInsert, overWorld, setOver } from './over-words-fixture.js';

const CLIPS = 'Some video clips are AI-generated and labelled on screen.';
const PICTURES = 'Some images are AI-generated and labelled on screen.';
const clear = (fromWord) => ({ type: 'insert.clear', takeId: 'tk_a', fromWord });
/** His own voice, nothing to declare, and no stock clip behind a line (the made-up package has one without its credit). */
const quiet = (pkg) => withDisclosures({ ...pkg, scenes: pkg.scenes.map(({ broll, ...s }) => s) }, { syntheticVoice: false, illustrativeVisuals: false });

/** One command in Edit, saved as a new version. */
function save(w, ...commands) {
  for (const command of commands) commandEditorDraft(w.db, w.item.id, getEditorDraft(w.db, w.item.id).rev, command);
  applyEditorDraft(w.db, settingsFor(w.db), w.item.id, getEditorDraft(w.db, w.item.id).rev);
  w.db.run('DELETE FROM jobs'); // the join of the version before is done
  return facts(w);
}
const count = (text, line) => text.split('\n').filter((l) => l === line).length;
function facts(w) {
  const p = w.now().package;
  return {
    d: p.disclosures,
    youtube: p.platforms.youtube.containsSyntheticMedia,
    instagram: p.platforms.instagram.isAiGenerated,
    says: (line) => [p.platforms.youtube.description, p.platforms.instagram.caption].map((t) => count(t, line)),
    texts: [p.platforms.youtube.description, p.platforms.instagram.caption],
  };
}

test('an AI clip over his words: the label of both platforms is on and the sentence is there once', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_ai', 'ai_video', { seconds: 8, origin: 'generated' });
  const before = facts(w);
  assert.deepEqual([before.youtube, before.instagram], [false, false]);
  const on = save(w, setOver(4, 8, over('ast_ai')));
  assert.equal(on.d.syntheticVideo, true);
  assert.deepEqual([on.youtube, on.instagram], [true, true]);
  assert.deepEqual(on.says(CLIPS), [1, 1]);
});

test('taken off again: label, facts and texts are as they were before it', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_ai', 'ai_video', { seconds: 8, origin: 'generated' });
  const before = facts(w);
  save(w, setOver(4, 8, over('ast_ai')));
  save(w, setOver(4, 8, over('ast_ai', { place: 'print' }))); // another version with it in between
  const off = save(w, clear(4));
  assert.deepEqual([off.youtube, off.instagram, off.d.syntheticVideo], [false, false, false]);
  assert.deepEqual(off.texts, before.texts);
});

test('a label he had put on by hand before stays when the AI clip goes', () => {
  const w = overWorld({ change: (pkg) => { const p = quiet(pkg); return { ...p, platforms: { ...p.platforms, youtube: { ...p.platforms.youtube, containsSyntheticMedia: true } } }; } });
  addFile(w.db, null, 'ast_ai', 'ai_video', { seconds: 8, origin: 'generated' });
  assert.equal(facts(w).youtube, true);
  save(w, setOver(4, 8, over('ast_ai')));
  const off = save(w, clear(4));
  assert.equal(off.youtube, true, 'as he had it');
  assert.equal(off.instagram, false);
  assert.equal(off.d.syntheticVideo, false);
});

test('an AI clip that is also on a line keeps the label when only the one over his words goes', () => {
  const w = overWorld({ change: (pkg) => withDisclosures({ ...quiet(pkg), scenes: pkg.scenes.map((s) => (s.id === 's5' ? { ...s, broll: { kind: 'ai', assetId: 'ast_ai' } } : s)) }, { syntheticVideo: true }) });
  addFile(w.db, null, 'ast_ai', 'ai_video', { seconds: 8, origin: 'generated' });
  save(w, setOver(4, 8, over('ast_ai')));
  const off = save(w, clear(4));
  assert.deepEqual([off.d.syntheticVideo, off.youtube, off.instagram], [true, true, true]);
});

test('an AI picture over his words is declared as a picture; his own screenshot brings nothing', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_aipic', 'generated_image', { origin: 'generated' });
  const on = save(w, setOver(4, 8, over('ast_aipic')));
  assert.deepEqual([on.d.aiGeneratedVisuals, on.d.syntheticVideo, on.youtube, on.instagram], [true, false, false, true]);
  assert.deepEqual(on.says(PICTURES), [1, 1]);
  const mine = save(w, setOver(4, 8, over('ast_pic')));
  assert.deepEqual([mine.d.aiGeneratedVisuals, mine.instagram], [false, false], 'the AI picture was replaced');
  assert.deepEqual(mine.says(PICTURES), [0, 0]);
});

test('a photo that needs a credit brings it once into both texts, also when it is used twice, and takes it along', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_photo', 'image', { rights: 'cc', license: 'CC BY 4.0', attribution: 'A. Maker' });
  const line = 'Credit: A. Maker (CC BY 4.0)';
  const before = facts(w);
  const on = save(w, setOver(4, 8, over('ast_photo')), setOver(12, 14, over('ast_photo')));
  assert.deepEqual(on.says(line), [1, 1]);
  const one = save(w, clear(4));
  assert.deepEqual(one.says(line), [1, 1], 'the other one still needs it');
  const off = save(w, clear(12));
  assert.deepEqual(off.says(line), [0, 0]);
  assert.deepEqual(off.texts, before.texts);
});

test('a photo the app fetched from Wikimedia Commons brings the credit that came with it, licence once', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_wiki', 'image', { origin: 'wikimedia', rights: 'cc', license: 'CC BY-SA 4.0', attribution: 'Photo: B. Maker, CC BY-SA 4.0 · Wikimedia Commons' });
  addFile(w.db, null, 'ast_photo', 'image', { rights: 'cc', license: 'CC BY 4.0', attribution: 'A. Maker' });
  assert.deepEqual(save(w, setOver(4, 8, over('ast_wiki'))).says('Credit: B. Maker, CC BY-SA 4.0 · Wikimedia Commons'), [1, 1]);
  const both = save(w, setOver(12, 14, over('ast_photo')));
  assert.deepEqual(both.says('Credit: B. Maker, CC BY-SA 4.0 · Wikimedia Commons; A. Maker (CC BY 4.0)'), [1, 1]);
});

test('the credits of five photos are all there: none is cut off', () => {
  const w = overWorld({ change: quiet });
  const names = Array.from({ length: 5 }, (_, k) => `Maker number ${k} with a long name, CC BY-SA 4.0 · Wikimedia Commons`);
  names.forEach((name, k) => addFile(w.db, null, `ast_wiki${k}`, 'image', { origin: 'wikimedia', rights: 'cc', license: 'CC BY-SA 4.0', attribution: `Photo: ${name}` }));
  const got = save(w, ...names.map((_, k) => setOver(3 + k * 3, 4 + k * 3, over(`ast_wiki${k}`))));
  assert.deepEqual(got.says(`Credit: ${names.join('; ')}`), [1, 1]);
});

test('a photo of his own with a name written on it brings no credit', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_mine', 'image', { rights: 'owned', attribution: 'Me' });
  const before = facts(w);
  assert.deepEqual(save(w, setOver(4, 8, over('ast_mine'))).texts, before.texts);
});

test('a photo with a credit shown as a script line brings it as well: one rule for both', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_photo', 'image', { rights: 'licensed', license: 'Bought at a photo shop', attribution: 'A. Maker' });
  addFile(w.db, null, 'ast_px', 'stock_video', { seconds: 5, origin: 'pexels', rights: 'licensed', attribution: 'Video by Jane on Pexels' });
  const pkg = w.now().package;
  const on = { ...pkg, scenes: pkg.scenes.map((s, i) => (i === 2 ? { ...s, visual: { type: 'media', assetId: 'ast_photo', label: 'Illustration' } } : s)) };
  assert.equal(stockCredit(w.db, on), null, 'it is no clip of Pexels');
  const got = save({ ...w }, setOver(4, 8, over('ast_px')));
  assert.equal(got.d.stockFootage, 'Pexels (pexels.com) — Jane');
  assert.deepEqual(got.says('Stock video: Pexels (pexels.com) — Jane'), [1, 1]);
  assert.equal(save(w, clear(4)).d.stockFootage, null);
});

test('Check: an AI clip over his words that no label names fails, a stock clip without its credit warns', () => {
  const w = overWorld({ change: quiet, inserts: [overInsert(4, 8, over('ast_ai'))] });
  addFile(w.db, null, 'ast_ai', 'ai_video', { seconds: 8, origin: 'generated' });
  const pkg = w.now().package;
  assert.equal(usesAiClips(w.db, pkg), true);
  const checks = (p, extra) => contentChecks(p, { settings: w.settings, evidence: [], lineAiVideo: usesAiClips(w.db, p), ...extra });
  assert.equal(checks(pkg).find((c) => c.id === 'disclosure.ai').status, 'fail');
  addFile(w.db, null, 'ast_px', 'stock_video', { seconds: 5, origin: 'pexels', attribution: 'Video by Jane on Pexels' });
  const stock = { ...pkg, editSettings: { ...pkg.editSettings, inserts: [overInsert(4, 8, over('ast_px'))] } };
  assert.equal(checks(stock, { stockShown: Boolean(stockCredit(w.db, stock)) }).find((c) => c.id === 'disclosure.stock').status, 'warn');
  assert.equal(checks(w.version.package.disclosures ? { ...pkg, editSettings: { ...pkg.editSettings, inserts: undefined } } : pkg).some((c) => c.id === 'disclosure.stock'), false);
});

test('a web page over his words is named in both texts, by its publisher and its site; one the script already lists as a source is not named twice', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_page', 'page_still', { origin: 'web_capture', rights: 'quoted', attribution: 'The Example Times — https://www.example-times.org/2026/a-long-story' });
  addFile(w.db, null, 'ast_bare', 'page_still', { origin: 'web_capture', rights: 'quoted', attribution: 'example.org — https://example.org/notes' });
  const before = facts(w);
  const on = save(w, setOver(4, 8, over('ast_page')), setOver(12, 14, over('ast_bare')));
  assert.deepEqual(on.says('Credit: The Example Times (example-times.org); example.org'), [1, 1]);
  assert.deepEqual(save(w, clear(4), clear(12)).texts, before.texts);
  const source = { id: 's1', url: 'https://example-times.org/another', publisher: 'The Example Times', title: 'Another story', publishedAt: null, retrievedAt: null, evidenceId: null, verifiedAt: null, linkTrusted: true };
  const known = overWorld({ change: (pkg) => ({ ...quiet(pkg), sources: [source] }) });
  addFile(known.db, null, 'ast_page', 'page_still', { origin: 'web_capture', rights: 'quoted', attribution: 'The Example Times — https://www.example-times.org/2026/a-long-story' });
  const was = facts(known);
  assert.deepEqual(save(known, setOver(4, 8, over('ast_page'))).texts, was.texts);
});

test('a name with an address in < > brings the name alone: those signs would stop the video in Check', () => {
  const w = overWorld({ change: quiet });
  addFile(w.db, null, 'ast_photo', 'image', { rights: 'cc', license: 'CC BY 4.0', attribution: 'A. Maker <maker@example.com>' });
  assert.deepEqual(save(w, setOver(4, 8, over('ast_photo'))).says('Credit: A. Maker (CC BY 4.0)'), [1, 1]);
});

test('a caption near the limit gives way before its hashtags, not with them', () => {
  const tags = '#one #two #three #four';
  const w = overWorld({ change: (pkg) => { const p = quiet(pkg); return { ...p, platforms: { ...p.platforms, instagram: { ...p.platforms.instagram, caption: `${'word '.repeat(430).trim()}\n\n${tags}` } } }; } });
  addFile(w.db, null, 'ast_photo', 'image', { rights: 'cc', license: 'CC BY 4.0', attribution: 'A maker with a name of some length, so that the caption is too long' });
  const [, caption] = save(w, setOver(4, 8, over('ast_photo'))).texts;
  assert.ok(caption.length <= 2200, String(caption.length));
  assert.ok(caption.includes(`\n\n${tags}\n\nCredit: A maker`), caption.slice(-200));
  assert.match(caption, /^word word .*…\n\n#one/);
});
