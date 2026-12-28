// One pause rule for a video made from his recording, from its first join to its last (F14: after one late cut every pause
// of the video changed, because the rule followed whether a clip was joined already). Made-up words and sound only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addVersion } from '../src/content/store.js';
import { withJoinedClip } from '../src/content/editor-source.js';
import { applyEditorDraft, commandEditorDraft, getEditorDraft, restoreEditorVersion } from '../src/content/edit-drafts.js';
import { packageSchema } from '../src/content/package-schema.js';
import { pauseRuleOf, withPauseRule } from '../src/content/pause-rule.js';
import { pauseModes } from '../src/content/story-plan.js';
import { windowRequest } from '../src/content/editor-window-preview.js';
import { joinPlannedTakes } from '../src/content/takes-job.js';
import { ffmpegVersion } from '../src/media/ffmpeg.js';
import { joinedClip, planned, recordedVideo, saidAs, sentences, takeFile } from './real-clock-helpers.js';
import { windowFixture } from './editor-window-fixture.js';

// Each sentence has a pause of 0.6 s after its second word: long for the short rule (over 0.36 s), not for the long one (over 0.8 s).
const TALK = ['aaj dukaan 0.5 ke kaam', 'roz subah 0.5 printer saaf', 'grahak ko 0.5 paisa wapas', 'invoice yahan 0.5 se nikalta', 'chai garam 0.5 rakhna zaroori',
  'kursi neeche 0.5 mat rakho', 'bijli kal 0.5 nahi thi', 'naya board 0.5 laga diya', 'agle hafte 0.5 phir milenge'];
const [SHORT, LONG] = [0.22, 0.6];
const video = () => recordedVideo([saidAs(sentences(TALK, 1.2))]);

/** Applies an edit as he does: the draft's commands, then Next. */
function edited(v, ...commands) {
  for (const c of commands) commandEditorDraft(v.db, v.id, getEditorDraft(v.db, v.id).rev, c);
  return applyEditorDraft(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev).version;
}
/** A sentence that can go: its point keeps another one. */
function cut(v) {
  const kept = v.version().package.takePlan.lines.filter((l) => l.status === 'kept');
  return edited(v, { type: 'line.decision', lineId: kept.find((l, i) => i && kept.filter((x) => x.sceneId === l.sceneId).length > 1).id, decision: 'drop' });
}
/** The join of a version is done: its clip is there. */
function joined(v, version) {
  v.db.run("UPDATE jobs SET status = 'succeeded'");
  return joinedClip(v, version);
}
/** Another screen (the picture plan) saves a version: it names the clip joined for the one before it. */
const pictures = (v) => addVersion(v.db, v.id, withJoinedClip(v.db, v.version(), { ...v.version().package, cardStyle: 'blue' }), { createdBy: 'test' });
/** The video as the app saved it before the rule was written down. */
function older(v) {
  v.db.run("UPDATE content_versions SET package_json = json_remove(package_json, '$.takePlan.pauseRule') WHERE content_id = ?", v.id);
  v.db.run('DELETE FROM edit_drafts WHERE content_id = ?', v.id);
}

const r3 = (x) => Math.round(x * 1000) / 1000;
/** The pause after the second word of each sentence that is in the video, as the join leaves it (its edges go out to whole frames). */
async function pausesIn(v) {
  const { edit } = await planned(v);
  return edit.lines.map((l) => edit.words.filter((w) => w.start >= l.start && w.end <= l.end)).map((ws) => r3(ws[2].start - ws[1].end));
}
async function assertPauses(v, seconds, when) {
  for (const p of await pausesIn(v)) assert.ok(Math.abs(p - seconds) < 0.07, `${when}: ${p} s, not ${seconds} s`);
}

test('three joins of one recording keep one pause rule, the short one', async () => {
  const v = video();
  const first = cut(v);
  await assertPauses(v, SHORT, 'the first join');
  joined(v, first);
  pictures(v);
  assert.equal(v.version().package.presenter.mode, 'camera');
  await assertPauses(v, SHORT, 'after the picture plan');
  const late = cut(v);
  await assertPauses(v, SHORT, 'after a late cut');
  joined(v, late);
  cut(v);
  await assertPauses(v, SHORT, 'after one more');
});

test('what a late cut does not touch stays the same to the frame, and the video gets shorter', async () => {
  const v = video();
  joined(v, cut(v));
  const before = (await planned(v)).edit;
  pictures(v);
  cut(v);
  const after = (await planned(v)).edit;
  const frames = (edit, lineId) => edit.segments.filter((s) => s.lineId === lineId).map((s) => s.frames);
  const at = before.lines.findIndex((l) => !after.lines.some((x) => x.id === l.id));
  assert.equal(after.lines.length, before.lines.length - 1);
  const apart = before.lines.filter((_, i) => Math.abs(i - at) > 1); // the two beside the cut hold the new pause between them
  assert.ok(apart.length >= 4);
  for (const l of apart) assert.deepEqual(frames(after, l.id), frames(before, l.id), l.text);
  assert.ok(after.seconds < before.seconds, `${before.seconds} s, then ${after.seconds} s`);
});

test('an older video keeps the pauses its clip was joined with: the short ones', async () => {
  const v = video();
  joined(v, cut(v));
  pictures(v);
  older(v);
  assert.equal(cut(v).package.takePlan.pauseRule, 'tight', 'written down with the edit');
  await assertPauses(v, SHORT, 'after a late cut');
});

test('an older video that was joined with the long pauses keeps those, however often it is joined again', async () => {
  const v = video();
  const clip = joined(v, cut(v));
  pictures(v);
  // The app of that time: this late cut was joined with the long pauses, and its package still names the first clip.
  joined(v, cut(v));
  older(v);
  assert.equal(v.version().package.presenter.assetId, clip);
  const again = cut(v);
  assert.equal(again.package.takePlan.pauseRule, 'loose');
  await assertPauses(v, LONG, 'after a further cut');
  joined(v, again);
  cut(v);
  await assertPauses(v, LONG, 'and one more');
});

test('the same video joined again from the Takes page keeps the rule Edit goes by', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 300_000 }, async () => {
  const said = saidAs(sentences(TALK, 1.2));
  const v = recordedVideo([said], { files: [await takeFile(said)], settings: { hardware: { x264Preset: 'ultrafast' } } });
  joined(v, cut(v));
  pictures(v);
  joined(v, cut(v)); // with the long pauses, as the app of that time did; the package still names the first clip
  older(v);
  assert.equal(pauseRuleOf(v.db, v.version().package, v.version()), 'loose');
  const { assetId } = await joinPlannedTakes({ db: v.db, settings: v.settings, contentId: v.id });
  assert.equal(JSON.parse(v.db.get('SELECT meta_json FROM assets WHERE id = ?', assetId).meta_json).joinedFrom.pauseRule, 'loose');
});

test('an older version that is restored brings its own rule back', async () => {
  const v = video();
  const first = cut(v);
  joined(v, first);
  pictures(v);
  joined(v, cut(v));
  older(v);
  restoreEditorVersion(v.db, v.settings, v.id, getEditorDraft(v.db, v.id).rev, first.id);
  v.db.run("UPDATE jobs SET status = 'succeeded'");
  assert.equal(cut(v).package.takePlan.pauseRule, 'tight');
  await assertPauses(v, SHORT, 'after a cut of the restored one');
});

test('the section preview plans an older draft with the rule its next join will have', () => {
  const v = video();
  joined(v, cut(v));
  pictures(v);
  older(v);
  const rule = () => windowRequest(v.db, v.settings, v.id, { rev: getEditorDraft(v.db, v.id).rev, from: 0, length: 8 }).pkg.takePlan.pauseRule;
  assert.equal(rule(), 'tight');
  joined(v, cut(v));
  older(v);
  assert.equal(rule(), 'loose');
});

test('a change that needs no new join writes no rule, so the clip stays', () => {
  const v = video();
  const clip = joined(v, cut(v));
  pictures(v);
  older(v);
  const before = v.version().package.takePlan;
  const next = edited(v, { type: 'mix.set', musicDb: -3 });
  assert.deepEqual(next.package.takePlan, before);
  assert.equal(next.package.presenter.assetId, clip);
  assert.equal(v.db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'takes.join' AND status = 'queued'").n, 0);
});

test('his own choice of pauses works on top of the rule', async () => {
  const v = video();
  edited(v, { type: 'pauses.set', face: 0.6 });
  await assertPauses(v, SHORT * 0.6, 'the shortest he can set');
});

test('a new recording has the short rule from the start, and the rule is one of two words', () => {
  const pkg = video().version().package;
  assert.equal(pkg.takePlan.pauseRule, 'tight');
  assert.equal(packageSchema.safeParse({ ...pkg, takePlan: { ...pkg.takePlan, pauseRule: 'other' } }).success, false);
});

test('a video with a script stays as it was: its pauses follow the picture, and no rule is written for it', () => {
  const pauses = (mode) => {
    const f = windowFixture({ mode });
    const { package: pkg } = getEditorDraft(f.db, f.item.id).project;
    assert.equal(pauseRuleOf(f.db, pkg), null);
    assert.equal(withPauseRule(f.db, pkg), pkg);
    return [...new Set(Object.values(pauseModes(f.db, f.settings, pkg)))];
  };
  assert.deepEqual(pauses('none'), ['broll'], 'no clip yet: the short ones');
  assert.deepEqual(pauses('camera'), ['face'], 'his clip fills the screen: the long ones');
});
