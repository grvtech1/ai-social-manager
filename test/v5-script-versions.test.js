// UI3, Script screen, "Earlier versions": the pure part. The words two texts share, the lines two scripts share, who changed what and when,
// the question before a version comes back, and the markup of the pile. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { againstLines, likeness, marked, missing } from '../public/v5/features/script/diff.model.js';
import { OLD_QUIET, backQuestion, backResult, besideNow, oldScript, pileOf, questionIsOld, shutReason, videoOf, whatChanged, whenText, whoMade } from '../public/v5/features/script/versions.model.js';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { loadScript, scriptApi } from '../public/v5/features/script/script.api.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { versionsView } from '../public/v5/features/script/versions.view.js';
import { OLD as O } from '../public/v5/strings/en.script-tries.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const AT = '2026-12-26T15:44:00.000Z';
const ROWS = [
  { id: 'ver_fixture01', version_no: 4, created_by: 'owner', change_note: 'One line changed by hand', created_at: AT },
  { id: 'ver_1', version_no: 1, created_by: 'ai:gemini/x', change_note: 'Script drafted', created_at: '2026-12-24T08:00:00.000Z' },
  { id: 'ver_3', version_no: 3, created_by: 'ai:openrouter/y', change_note: 'AI muqabla: A chuna (bina naam dekhe; B bhi the)', created_at: '2026-12-25T08:00:00.000Z' },
  { id: 'ver_2', version_no: 2, created_by: 'storyboard', change_note: 'Storyboard (rules)', created_at: '2026-12-24T09:00:00.000Z' },
];
const DETAIL = {
  item: { id: 'cnt_1', state: 'scripted' }, versions: ROWS, working: false, finishedVideo: false, keepsFinishedReel: false,
  approvals: [{ version_id: 'ver_3', decision: 'approved', revoked_at: AT }, { version_id: 'ver_2', decision: 'rejected' }],
  version: { package: { scenes: [{ id: 's1', visual: { type: 'hook' } }, { id: 's3', visual: { type: 'media' } }] } },
};
const stateOf = (over = {}, approval = {}) => fromLooks(DATA, { ...approval, video: videoOf({ ...DETAIL, ...over }) });
const flat = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

test('two texts: the shared words stay plain, the others are marked, run by run; a capital or a comma is not a difference', () => {
  assert.deepEqual(marked('Kal 3 naye tools aaye hain.', 'Kal 5 naye tools aaye'), [
    { text: 'Kal', same: true }, { text: '3', same: false }, { text: 'naye tools aaye', same: true }, { text: 'hain.', same: false },
  ]);
  assert.deepEqual(marked('Yeh, free hai!', 'yeh free hai').map((p) => p.same), [true]);
  assert.deepEqual(missing('Yeh free nahi hai', 'Yeh free hai'), ['nahi']);
  assert.deepEqual(marked('', 'x'), []);
});

test('figures are never the same word when they differ in a mark inside or a sign: 2.5 is not 25, -5 is not 5', () => {
  assert.deepEqual(missing('2.5 lakh', '25 lakh'), ['2.5']);
  assert.deepEqual(missing('-5 din', '5 din'), ['-5']);
  assert.deepEqual(missing('(5 din)', '5 din'), []);
});

test('two scripts: a line is found again by its words, wherever it stands; another line is new; how much they share is 0 to 1', () => {
  assert.equal(likeness('ek do teen', 'Ek, do teen.'), 1);
  assert.equal(likeness('ek do', 'teen char'), 0);
  const got = againstLines(['Pehli line yahan hai.', 'Yeh doosri line badli hai.', 'Bilkul alag baat.'], ['Yeh doosri line hai.', 'Pehli line yahan hai.']);
  assert.deepEqual(got.map((l) => l.kind), ['same', 'near', 'new']);
  assert.deepEqual(got[1].parts.filter((p) => !p.same).map((p) => p.text), ['badli']);
  assert.ok(got[2].parts.every((p) => p.same), 'a new line is not one long marker stroke');
  assert.deepEqual(againstLines(['x'], []).map((l) => l.kind), ['new']);
});

test('the first script of a video is called that, not "something was changed"; a note of its own still wins', () => {
  const first = (change_note) => pileOf(stateOf({ approvals: [], versions: [ROWS[0], { id: 'ver_1', version_no: 1, created_by: 'system', change_note, created_at: AT }] })).older[0].what;
  assert.equal(first(null), 'The first script.');
  assert.equal(first('Cut from take-12.mp4'), 'The first script.');
  assert.equal(first('Script drafted'), O.what.first);
});

test('what was done stands out, what comes next is plain text after it; one sentence alone stands out whole', () => {
  const said = (message) => String(versionsView(stateOf(), { ...OLD_QUIET, message }, { id: 'cnt_1' })).match(/<p class="say" role="status"[^>]*>(.*?)<\/p>/s)[1];
  assert.equal(said('Version 1 is back in use. The app is making a quick preview.'), '<b>Version 1 is back in use.</b> The app is making a quick preview.');
  assert.equal(said('Version 1 is back in use.'), '<b>Version 1 is back in use.</b>');
  assert.equal(said('Version 2 <x>. Next'), '<b>Version 2 &lt;x&gt;.</b> Next');
});

test('who made a version: his own hand, an AI model, or a step of the app', () => {
  for (const by of ['owner', 'user', 'manual']) assert.equal(whoMade(by), 'you', by);
  for (const by of ['ai:gemini/flash', 'ai-scene:openrouter/x']) assert.equal(whoMade(by), 'ai', by);
  for (const by of ['system', 'storyboard', 'takes', 'fullai', 'import', 'auto-dm', '', null]) assert.equal(whoMade(by), 'app', String(by));
});

test('what changed is said in plain words; no model name, no Hinglish note of the app; an unknown note is shown as written, never a file name', () => {
  const said = {
    'Script drafted': O.what.first,
    'Regenerated: Use simpler words.': 'A new script was written. You asked: "Use simpler words."',
    'One line changed by hand': O.what.line,
    'Scene 3 rewritten (AI muqabla: B chuna, bina naam dekhe; A bhi the): make it short': 'Line 3 was written again by the AI.',
    'AI muqabla: A chuna (bina naam dekhe; B bhi the)': O.what.picked,
    'Editor draft applied': O.what.edit,
    'Restored version 12': 'Version 12 was brought back.',
    'Hook changed to option 2': 'You picked hook 2.',
    'App picked hook 1: in scene 1 it passes the QC hook checks (hook 3 warned on x).': 'The app picked hook 1.',
    'Storyboard (rules)': O.what.pictures,
    'Storyboard approved': O.what.picturesOk,
    'Caption edited on the Post screen': 'Caption edited on the Post screen',
    'Cut from take-12.mp4': O.what.other,
    '': O.what.other,
  };
  for (const [note, words] of Object.entries(said)) assert.equal(whatChanged(note), words, note);
  assert.equal(whatChanged(null), O.what.other);
  assert.ok(whatChanged(`Regenerated: ${'a '.repeat(400)}`).length < 260, 'a long request is cut');
});

test('when: the day and the clock, the year only when it is another one, nothing for a time that cannot be read', () => {
  const now = new Date('2026-12-27T00:00:00.000Z');
  assert.equal(whenText(AT, { timeZone: 'Asia/Kolkata', now }), '26 Dec, 9:14 pm');
  assert.equal(whenText('2025-01-02T03:04:00.000Z', { timeZone: 'UTC', now }), '2 Jan 2025, 3:04 am');
  assert.equal(whenText('nope'), '');
  assert.equal(whenText(null), '');
});

test('the video page: newest version first, his decisions beside them, his own clips by line; no page, no pile', () => {
  const v = videoOf(DETAIL);
  assert.deepEqual(v.versions.map((r) => r.no), [4, 3, 2, 1]);
  assert.deepEqual(v.versions.map((r) => [r.hadOk, r.refused]), [[false, false], [true, false], [false, true], [false, false]]);
  assert.deepEqual(v.ownClips, ['s3']);
  assert.equal(ROWS[0].id, 'ver_fixture01', 'the answer itself is not sorted');
  assert.equal(videoOf(null), null);
  assert.equal(videoOf({}), null);
  assert.deepEqual(videoOf({ item: {} }), { state: '', working: false, finished: false, ownClips: [], versions: [] });
  assert.equal(pileOf(fromLooks(DATA)), null, 'the page could not be read');
  assert.equal(pileOf(stateOf({ versions: [ROWS[0]] })), null, 'one version: nothing older');
  assert.deepEqual(pileOf(stateOf()).older.map((r) => r.no), [3, 2, 1]);
});

test('loadScript hands the video page on; an unreadable page gives no pile and no guess', async () => {
  const api = (detail) => async (method, path) => (path.includes('/looks') ? DATA : detail);
  assert.equal((await loadScript(api(DETAIL), 'cnt_1')).video.versions.length, 4);
  assert.equal((await loadScript(api(null), 'cnt_1')).video, null);
});

test('the calls: one version is read, and it comes back through the Edit draft, with the strict bodies the server takes', async () => {
  const calls = [];
  const a = scriptApi(async (...c) => { calls.push(c.filter((x) => x !== undefined)); });
  await a.version('cnt_1', 'ver_1');
  await a.draft('cnt_1');
  await a.draftReset('cnt_1', 3);
  await a.restore('a/b', { rev: 4, versionId: 'ver_1' });
  assert.deepEqual(calls, [
    ['GET', '/api/content/cnt_1/versions/ver_1'],
    ['GET', '/api/content/cnt_1/editor'],
    ['POST', '/api/content/cnt_1/editor/reset', { rev: 3 }],
    ['POST', '/api/content/a%2Fb/editor/restore', { rev: 4, versionId: 'ver_1' }],
  ]);
});

const oldOf = (lines) => oldScript({ id: 'ver_3', package: { scenes: lines.map((narration, i) => ({ id: `s${i + 1}`, narration })) } });
const NOW = DATA.lines.map((l) => l.narration);

test('an old script beside the one now: marked by its words; the lines of now that it does not have are counted; the same words are said to be the same', () => {
  const state = stateOf();
  assert.deepEqual(besideNow(oldOf(NOW), state), { lines: NOW.map((text) => ({ kind: 'same', parts: [{ text, same: true }] })), gone: 0, same: true });
  const some = besideNow(oldOf([NOW[0], NOW[1].replace('Tasks', 'Actions'), 'Ek bilkul alag line thi yahan pe.']), state);
  assert.deepEqual(some.lines.map((l) => l.kind), ['same', 'near', 'new']);
  assert.equal(some.gone, NOW.length - 2);
  assert.equal(some.same, false);
  assert.deepEqual(oldScript({}).lines, []);
});

test('the question names the version and its day, and the OK or the post it takes back only when there is one', () => {
  const row = pileOf(stateOf()).older[0];
  const plain = backQuestion(stateOf(), row);
  assert.equal(plain.title, 'Bring back version 3?');
  assert.doesNotMatch(plain.why, /OK|post/);
  const strong = backQuestion(stateOf({}, { approved: true, scheduled: true }), row);
  assert.ok(strong.why.endsWith(`${O.confirm.approved}${O.confirm.scheduled}`));
});

test('a question grows old: another version in use, or an OK or a post it did not name; an OK that went away does not', () => {
  const asked = { versionId: 'ver_fixture01', approval: { approved: false, scheduled: false } };
  assert.equal(questionIsOld(asked, stateOf()), false);
  assert.equal(questionIsOld(asked, stateOf({}, { approved: true })), true);
  assert.equal(questionIsOld({ ...asked, approval: { approved: true, scheduled: false } }, stateOf({}, { approved: true, scheduled: true })), true);
  assert.equal(questionIsOld({ ...asked, approval: { approved: true, scheduled: true } }, stateOf()), false);
  assert.equal(questionIsOld({ ...asked, versionId: 'ver_9' }, stateOf()), true);
});

test('after it: what the app does now, and what was taken back, in the words of the question', () => {
  const asked = { approval: { approved: true, scheduled: true } };
  const say = (answer, over, a = { approval: { approved: false, scheduled: false } }) => backResult(answer, { no: 3, asked: a, state: stateOf(over) });
  assert.equal(say({ job: {} }), `Version 3 is back in use.${O.preview}`);
  assert.equal(say({ waitingFor: 'your recording' }), 'Version 3 is back in use. The video is not made yet. It waits for your recording.');
  assert.equal(say({ rejoining: true }), `Version 3 is back in use.${O.sound}`);
  assert.equal(say({ job: {} }, { keepsFinishedReel: true }), `Version 3 is back in use.${O.file}`);
  assert.equal(say(null), 'Version 3 is back in use.', 'a lost reply: no promise about what comes next');
  assert.ok(say({ job: {} }, {}, asked).endsWith(`${O.okBack}${O.postStopped}`));
});

test('the pile put away: one sheet with the count, the last change and one button; no pile without an older version', () => {
  const s = flat(versionsView(stateOf(), OLD_QUIET, { id: 'cnt_1' }));
  assert.match(s, /^Earlier versions 3 older versions are kept here\. Last change: You, 26 Dec( 2026)?, .* Show them$/);
  assert.equal(versionsView(stateOf({ versions: [ROWS[0]] }), OLD_QUIET, { id: 'cnt_1' }), '');
  assert.match(flat(versionsView(stateOf({ versions: ROWS.slice(0, 2) }), OLD_QUIET, { id: 'cnt_1' })), /1 older version is kept here/);
  assert.match(String(scriptView(stateOf(), {}, { id: 'cnt_1' })), /class="oldv"/, 'the page draws it, also with no ui at all');
});

test('spread out: when, who, what changed; the one in use says so and has no Look; his decisions are stamped; more than seven older ones fold', () => {
  const open = { ...OLD_QUIET, open: true };
  const markup = String(versionsView(stateOf(), open, { id: 'cnt_1' }));
  assert.equal((markup.match(/data-old-look=/g) ?? []).length, 3);
  assert.doesNotMatch(markup, /data-old-look="ver_fixture01"/);
  const s = flat(markup);
  for (const words of [O.now, O.hadOk, O.refused, O.what.picked, O.what.pictures, 'The app', 'AI']) assert.ok(s.includes(words), words);
  assert.doesNotMatch(s, /gemini|openrouter|muqabla/i);
  const many = { versions: Array.from({ length: 12 }, (_, i) => ({ ...ROWS[0], id: i === 11 ? 'ver_fixture01' : `v_${i}`, version_no: i + 1 })) };
  assert.match(flat(versionsView(stateOf(many), open, { id: 'cnt_1' })), /Show all 11/);
  assert.doesNotMatch(flat(versionsView(stateOf(many), { ...open, all: true }, { id: 'cnt_1' })), /Show all/);
});

const looking = (over = {}) => ({ ...OLD_QUIET, open: true, id: 'ver_3', script: oldOf([NOW[0], NOW[1].replace('Tasks', 'Actions'), 'Ek <b>alag</b> line thi yahan pe.']), ...over });

test('Look lays the old script open under its line: read only, differences marked, his words escaped, and one way to bring it back', () => {
  const markup = String(versionsView(stateOf(), looking(), { id: 'cnt_1' }));
  assert.match(markup, /<mark>Actions\.<\/mark>/);
  assert.match(markup, /&lt;b&gt;alag&lt;\/b&gt;/);
  assert.match(markup, /<li class="new">/);
  assert.match(markup, /lang="hi-Latn"/);
  assert.match(markup, /data-old="back"/);
  const s = flat(markup);
  for (const words of [O.readOnly, O.key, O.keyBar, fmtGone(NOW.length - 2)]) assert.ok(s.includes(words), words);
  assert.match(flat(versionsView(stateOf(), looking({ script: oldOf(NOW) }), { id: 'cnt_1' })), /The words are the same as now/);
  assert.match(flat(versionsView(stateOf(), looking({ script: oldOf([]) }), { id: 'cnt_1' })), /no lines to show/);
});
const fmtGone = (n) => O.goneMany.replace('{n}', n);

test('a posted, cancelled or phone-opened video: the old script can be read, the way back is not offered, and it says why', () => {
  for (const state of ['published', 'uploading', 'cancelled']) {
    const markup = String(versionsView(stateOf({ item: { state } }), looking(), { id: 'cnt_1' }));
    assert.doesNotMatch(markup, /data-old="back"/, state);
    assert.ok(flat(markup).includes(O.shut[state]), state);
  }
  assert.equal(shutReason(stateOf()), '');
  const phone = versionsView(fromLooks({ ...DATA, canWrite: false }, { video: videoOf(DETAIL) }), looking(), { id: 'cnt_1' });
  assert.doesNotMatch(String(phone), /data-old="back"/);
  assert.match(flat(phone), /Change this at the laptop/);
});

test('the question and a refusal: both answers, off while it works; unsaved changes in Edit get a link to Edit', () => {
  const asking = String(versionsView(stateOf(), looking({ step: 'warn' }), { id: 'cnt_1' }));
  assert.match(asking, /data-old="confirm"/);
  assert.match(asking, /data-old="cancel"/);
  assert.match(asking, /data-hold="old"/);
  const busy = String(versionsView(stateOf(), looking({ step: 'warn', busy: 'back' }), { id: 'cnt_1' }));
  assert.match(busy, /data-old="confirm" disabled/);
  assert.match(busy, /data-old="cancel" disabled/);
  const refused = String(versionsView(stateOf(), looking({ step: 'warn', error: O.unsaved, toEdit: true }), { id: 'cnt_1' }));
  assert.match(refused, /href="#\/edit\/cnt_1"/);
  assert.match(refused, /role="alert">You have changes in Edit/);
});
