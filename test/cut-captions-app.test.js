// A cut word through the app: the join's plan marks it, the render's caption list and the section preview's leave it
// out, a clip joined before this works it out from its take plan, and a video without word cuts stays as it was.
// Sound, join and render are stood in; words are made up.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, nowIso, parseJson } from '../src/core/util.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { planStoryJoin } from '../src/content/story-plan.js';
import { joinedCaptionWords } from '../src/content/caption-words.js';
import { fingerprintFixes, renderSettings } from '../src/media/render.js';
import { buildCloudBundle } from '../src/cloud/bundle.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { windowFixture, LINES } from './editor-window-fixture.js';

const r3 = (x) => Math.round(x * 1000) / 1000;

/** One take saying the three points, 0.4 s a word, a pause between sentences. */
function said() {
  let t = 0.5;
  return LINES.join(' ').split(' ').map((text) => {
    const w = { text, start: r3(t), end: r3(t + 0.4) };
    t += /[.?!]$/.test(text) ? 1.2 : 0.5;
    return w;
  });
}
const WORDS = said();
const at = (text) => WORDS.findIndex((w) => w.text === text);
const CUT = ['fake', 'ye'];
const cutsOf = (takeId) => [{ takeId, ranges: CUT.map((text) => ({ firstWord: at(text), lastWord: at(text), from: WORDS[at(text)].start, to: WORDS[at(text)].end })) }];

/** 10 ms levels: his voice on each word, the room between. */
const LEVELS = (() => {
  const levels = new Float64Array(Math.ceil(WORDS.at(-1).end + 2) * 100).fill(-60);
  for (const w of WORDS) levels.fill(-20, Math.round(w.start * 100), Math.round(w.end * 100));
  return levels;
})();
const stubbedPlan = (args) => planStoryJoin({ ...args, levelsOf: async () => LEVELS, shiftOf: async () => 0 });

function fixture({ cut = true } = {}) {
  const standIn = (name) => { fs.mkdirSync(paths.uploads, { recursive: true }); const f = path.join(paths.uploads, `${newId('take')}-${name}.mp4`); fs.writeFileSync(f, 'take'); return f; };
  const f = windowFixture({ files: { a: { file: standIn('a'), words: WORDS, sha: 'sha-a' }, b: { file: standIn('b'), words: [{ text: 'x', start: 0, end: 1 }], sha: 'sha-b' } } });
  if (cut) {
    const pkg = currentVersion(f.db, f.item.id).package;
    addVersion(f.db, f.item.id, { ...pkg, takePlan: { ...pkg.takePlan, wordCuts: cutsOf(f.takeA) } }, { createdBy: 'test' });
    f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id); // the draft of the version before
  }
  return { ...f, rev: getEditorDraft(f.db, f.item.id).rev };
}

async function preview(f) {
  const seen = {};
  const deps = {
    plan: stubbedPlan,
    match: async () => ({}),
    join: async (args) => { fs.writeFileSync(args.out, 'window join'); return { file: args.out, seconds: 5, matched: {}, batches: 1 }; },
    render: async (args) => {
      Object.assign(seen, { pkg: args.packageHint, joinedFrom: parseJson(args.presenterOverride.meta_json, {}).joinedFrom, words: parseJson(args.presenterOverride.meta_json, {}).transcript.words });
      const renderId = newId('rnd');
      const dir = path.join(paths.media, args.contentId, renderId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'final.mp4'), 'preview');
      f.db.run("INSERT INTO renders (id, content_id, version_id, status, dir, video_path, duration_s, created_at) VALUES (?, ?, 'ver_stub', 'range_preview', ?, ?, 5, ?)", renderId, args.contentId, dir, path.join(dir, 'final.mp4'), nowIso());
      return { renderId, reused: false, durationSeconds: 5 };
    },
  };
  await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev: f.rev, from: 0, length: 10, deps });
  return seen;
}

const textOf = (list) => list.map((w) => w.text).join(' ');

test('section preview: a cut word is neither in the sound words nor in the caption list', async () => {
  const f = fixture();
  const seen = await preview(f);
  const captions = textOf(joinedCaptionWords({ db: f.db, pkg: seen.pkg, joinedFrom: seen.joinedFrom, words: seen.words }).words.flat());
  for (const word of CUT) {
    assert.ok(!seen.words.some((w) => w.text === word), `"${word}" is not in the sound`);
    assert.ok(!captions.split(' ').includes(word), `"${word}" is not in: ${captions}`);
  }
  assert.ok(captions.startsWith('Claude ne police ko ek tip bhej di.'), captions);
  assert.ok(captions.includes('July 18 ko test mein hua.'), captions);
});

test('section preview: without word cuts no line is marked and the captions are the script', async () => {
  const f = fixture({ cut: false });
  const seen = await preview(f);
  assert.ok(seen.joinedFrom.lines.every((l) => !('unsaid' in l)));
  const { words, everyWord, cut } = joinedCaptionWords({ db: f.db, pkg: seen.pkg, joinedFrom: seen.joinedFrom, words: seen.words });
  assert.ok(textOf(words.flat()).startsWith(`${LINES[0]} July 18 ko test mein ye hua.`));
  assert.deepEqual([everyWord, cut], [null, false]);
});

/** The full join's plan of the cut video, and its clip as the meta keeps it. */
async function fullJoin(f) {
  const pkg = currentVersion(f.db, f.item.id).package;
  const takeRows = Object.fromEntries(f.db.all("SELECT * FROM assets WHERE kind = 'take_video' AND content_id = ?", f.item.id).map((a) => [a.id, { ...a, meta: parseJson(a.meta_json, {}) }]));
  const { story, edit, shifts, geometry } = await stubbedPlan({ db: f.db, settings: f.settings, pkg, takeRows, transcriptOf: () => ({ words: WORDS }), log: () => {} });
  return { pkg, story, joinedFrom: { engine: 'lines', segments: geometry.segments, shifts, lines: edit.lines }, words: edit.words };
}

test('full join: every line of a cut video says what is not said, and the render reads it', async () => {
  const f = fixture();
  const { pkg, joinedFrom, words } = await fullJoin(f);
  assert.ok(joinedFrom.lines.every((l) => Array.isArray(l.unsaid)));
  assert.deepEqual(joinedFrom.lines.flatMap((l) => l.unsaid.map((u) => u.word)), CUT);
  const out = joinedCaptionWords({ db: f.db, pkg, joinedFrom, words });
  assert.ok(!textOf(out.words.flat()).split(' ').some((w) => CUT.includes(w)));
  // Effects and the cold open count the narration's words: for them every script word keeps its place.
  assert.deepEqual(textOf(out.everyWord.flat()), LINES.join(' '));
});

test('a clip joined before this works the cut words out from the version\'s take plan', async () => {
  const f = fixture();
  const { pkg, story, joinedFrom, words } = await fullJoin(f);
  const old = { ...joinedFrom, lines: joinedFrom.lines.map(({ unsaid: _u, ...l }) => l) };
  const planned = { ...pkg, takePlan: { ...pkg.takePlan, lines: story.lines } };
  const out = joinedCaptionWords({ db: f.db, pkg: planned, joinedFrom: old, words });
  const shown = textOf(out.words.flat()).split(' ');
  assert.ok(!shown.some((w) => CUT.includes(w)), shown.join(' '));
  assert.deepEqual(out.lines.flatMap((l) => l.unsaid.map((u) => u.word)), CUT);
});

/** A video whose presenter is a clip joined before the marks: its lines say nothing about cut words. */
async function oldClip({ cut = true } = {}) {
  const f = fixture({ cut });
  const { story, joinedFrom, words } = await fullJoin(f);
  const lines = joinedFrom.lines.map(({ unsaid: _u, ...l }) => l);
  const assetId = currentVersion(f.db, f.item.id).package.presenter.assetId;
  f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', JSON.stringify({ joinedFrom: { ...joinedFrom, lines } }), assetId);
  const pkg = currentVersion(f.db, f.item.id).package;
  addVersion(f.db, f.item.id, { ...pkg, takePlan: { ...pkg.takePlan, lines: story.lines } }, { createdBy: 'test' });
  return { ...f, assetId, words };
}
const fixesOf = (f, pkg) => fingerprintFixes(f.db, f.settings, pkg, 'face');
const heldIn = (f, fixes) => renderSettings(f.settings, null, null, null, null, null, false, null, null, fixes);

test('full render: a video with word cuts is never reused from before the captions left them out', async () => {
  const cut = await oldClip();
  const fixes = fixesOf(cut, currentVersion(cut.db, cut.item.id).package);
  assert.equal(fixes.cutWords, true);
  assert.equal(heldIn(cut, fixes).cutWords, 1, 'and it is part of what the fingerprint is made of');
  const whole = await oldClip({ cut: false });
  const none = fixesOf(whole, currentVersion(whole.db, whole.item.id).package);
  assert.ok(!('cutWords' in none));
  assert.ok(!('cutWords' in heldIn(whole, none)), 'every other render keeps its fingerprint');
});

test('cloud render: the cut words are marked before the take plan stays behind, and the fingerprint is the same', async () => {
  for (const cut of [true, false]) {
    const f = await oldClip({ cut });
    const local = fixesOf(f, currentVersion(f.db, f.item.id).package);
    const dir = fs.mkdtempSync(path.join(paths.tmp, 'cut-cloud-'));
    await buildCloudBundle({ db: f.db, settings: f.settings, contentIds: [f.item.id], dir });
    const [job] = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')).jobs;
    fs.rmSync(dir, { recursive: true, force: true });
    const pkg = parseJson(job.version.package_json, {});
    const asset = job.assets.find((a) => a.id === f.assetId);
    const { joinedFrom } = parseJson(asset.meta_json, {});
    assert.equal(pkg.takePlan, undefined);
    // As the cloud machine reads it: the bundle's package and notes, no take plan.
    f.db.run('UPDATE assets SET meta_json = ? WHERE id = ?', asset.meta_json, f.assetId);
    const out = joinedCaptionWords({ db: f.db, pkg, joinedFrom, words: f.words });
    const shownWords = textOf(out.words.flat()).split(' ');
    assert.equal(CUT.some((w) => shownWords.includes(w)), !cut, shownWords.join(' '));
    assert.deepEqual(fixesOf(f, pkg), local);
    if (!cut) assert.ok(joinedFrom.lines.every((l) => Object.keys(l).join() === 'id,sceneId,start,end'), 'as before without cuts');
  }
});
