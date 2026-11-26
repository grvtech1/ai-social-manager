// v2 Videos fix (9 Nov), group 2: the everyday actions of a video live ON the video page (they were inside the old page, behind "More tools").
// The owner: "these buttons should be OUTSIDE, they are INSIDE; they must be EASY TO USE, not complex, and BETTER." This is the table of
// which actions a video shows at each stage and state: at most two buttons next to "Edit video" (+ the status box's own button + More = 4),
// the rare ones in the More menu, nothing that cannot apply (the server's own rules: src/content/states.js, src/web/phone.js).
// Dependency-free (node built-ins + the fake DOM, which lib.js needs when it loads).
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v2-videos-actions.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const core = await import('../public/v2/shared/status-model.js');
const model = await import('../public/v2/features/videos/actions.model.js');
const view = await import('../public/v2/features/videos/actions.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const ROOT = path.resolve(import.meta.dirname, '..');
const NOW = Date.parse('2026-11-09T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

/** One video in a given shape: the core's Video (stage) and the detail answer (version, render, approval) the page has. */
function shape(state, { posts = [], jobs = [], version = true, render = false, approved = false, language = 'en' } = {}) {
  const item = { id: 'c1', title: 'A video', state, language, current_version_id: version ? 'v1' : null, approved_version_id: approved ? 'v1' : null, updated_at: iso(NOW) };
  const video = core.toVideo(item, { posts: posts.map((p, i) => ({ id: `p${i}`, content_id: 'c1', version_id: 'v1', updated_at: iso(NOW), ...p })), jobs: jobs.map((type, i) => ({ id: `j${i}`, type, status: 'running', payload: { contentId: 'c1' } })) });
  const d = { item, version: version ? { id: 'v1', version_no: 1 } : null, render: render ? { id: 'r1' } : null };
  return { d, video };
}
const acts = (s, laptop = true) => model.videoActions(model.actionInput(s.d, s.video, { laptop }));
const published = { platform: 'youtube', state: 'published', published_at: iso(NOW - 3_600_000) };
const MEDIA = ['upload', 'aiclips', 'image', 'compare'];

// state -> what shows (laptop). row: the buttons next to Edit video; menu: More, in this order. Cancel is always last.
const TABLE = [
  ['record (scripted)', shape('scripted'), ['regenerate', 'reject'], [...MEDIA, 'variant', 'feedback', 'moreTools', 'cancel'], ['script']],
  ['rejected', shape('rejected'), ['regenerate'], [...MEDIA, 'variant', 'feedback', 'moreTools', 'cancel'], ['script']],
  ['review', shape('review_required', { render: true }), ['regenerate', 'reject'], [...MEDIA, 'variant', 'feedback', 'moreTools', 'cancel'], ['qc', 'render', 'script']],
  ['ready (approved)', shape('approved', { render: true, approved: true }), ['regenerate'], ['variant', 'export', 'manual', 'feedback', 'moreTools', 'cancel'], ['qc', 'render', 'script']],
  ['scheduled', shape('scheduled', { render: true, approved: true, posts: [{ platform: 'youtube', state: 'scheduled', scheduled_at: iso(NOW + 86_400_000) }] }), [], ['variant', 'export', 'manual', 'regenerate', 'feedback', 'moreTools', 'cancel'], ['qc', 'render', 'script']],
  ['published (live)', shape('published', { render: true, approved: true, posts: [published] }), [], ['variant', 'export', 'feedback', 'moreTools'], []],
  ['live with a failed upload', shape('failed', { render: true, approved: true, posts: [published, { platform: 'instagram', state: 'failed', last_error: 'x' }] }), [], ['variant', 'export', 'manual', 'feedback', 'moreTools'], []],
  ['failed render (fix)', shape('failed'), [], [...MEDIA, 'variant', 'regenerate', 'feedback', 'moreTools', 'cancel'], ['render', 'script']],
  ['uploading (publishing)', shape('uploading', { render: true, approved: true, posts: [{ platform: 'youtube', state: 'uploading' }] }), [], ['moreTools'], []],
  ['writing (the app is at work)', shape('scripted', { jobs: ['content.script'] }), [], ['moreTools', 'cancel'], []],
  ['editing (the app is at work)', shape('review_required', { render: true, jobs: ['content.render'] }), [], ['moreTools', 'cancel'], []],
  ['idea (no script yet)', shape('idea', { version: false }), [], ['moreTools', 'cancel'], []],
  ['cancelled', shape('cancelled'), [], [], []],
];

for (const [name, s, row, menu, remake] of TABLE) {
  test(`actions at ${name}: row ${JSON.stringify(row)}, More ${JSON.stringify(menu)}`, () => {
    const a = acts(s);
    assert.deepEqual([...a.row], row, 'the buttons next to Edit video');
    assert.deepEqual([...a.menu], menu, 'the More menu, in order');
    assert.deepEqual([...model.remakeOptions(model.actionInput(s.d, s.video))], remake, 'what Regenerate can make again');
    assert.ok(a.row.length + 2 <= 4, 'never more than four buttons next to Edit video: the row, the status button and More');
    assert.equal(new Set([...a.row, ...a.menu]).size, a.row.length + a.menu.length, 'no action twice');
    assert.deepEqual([...a.locked], [], 'nothing is locked on the laptop');
    if (a.menu.includes('cancel')) assert.equal(a.menu.at(-1), 'cancel', 'the destructive one is last');
    assert.ok(Object.isFrozen(a));
  });
}

test('the server rules hold: Reject only where src/content/states.js allows "rejected", Cancel never on a live or uploading video', () => {
  for (const [name, s] of TABLE) {
    const a = acts(s);
    const all = [...a.row, ...a.menu];
    if (all.includes('reject')) assert.ok(['idea', 'researched', 'scripted', 'review_required'].includes(s.d.item.state), `${name}: Reject would be refused`);
    if (all.includes('cancel')) assert.ok(!['published', 'uploading', 'cancelled'].includes(s.d.item.state) && core.stage(s.video) !== 'live', `${name}: Cancel would be refused or would hide a live video`);
    if (all.includes('regenerate')) assert.ok(['scripted', 'rejected', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'expired'].includes(s.d.item.state), `${name}: a new script is not allowed from ${s.d.item.state}`);
  }
});

test('a Hinglish video has no "Make a Hinglish version"', () => {
  assert.equal(acts(shape('review_required', { render: true, language: 'hinglish' })).menu.includes('variant'), false);
});

test('on the phone AI clips is shown locked with its reason (src/web/phone.js: /ai-clips is laptop only); everything else stays', () => {
  const s = shape('review_required', { render: true });
  const phone = acts(s, false);
  assert.deepEqual([...phone.locked], ['aiclips']);
  assert.deepEqual([...phone.menu], [...acts(s).menu], 'the same entries: the locked one says why instead of starting');
  assert.deepEqual([...phone.row], ['regenerate', 'reject'], 'Regenerate and Reject are allowed from the phone (not in PHONE_BLOCKED)');
  const blocked = fs.readFileSync(path.join(ROOT, 'src', 'web', 'phone.js'), 'utf8');
  assert.match(blocked, /\/ai-clips\$\/, 'write'\]/, 'the server refuses AI clips from the phone');
  for (const route of ['reject', 'cancel', 'regenerate', 'reschedule', 'export', 'variant', 'manual-post']) assert.doesNotMatch(blocked, new RegExp(`\\/${route}\\$`), `${route} is not refused from the phone`);
});

// ---------- the markup next to Edit video ----------
const S = (x) => String(x);
test('actionsHtml: the row buttons in plain words, the More slot, and no "More tools" link any more', () => {
  const m = { id: 'c1', actions: acts(shape('review_required', { render: true })) };
  const out = S(view.actionsHtml(m));
  assert.match(out, /^<div class="vd-acts" role="group" aria-label="Actions for this video">/);
  assert.match(out, /<button class="btn" type="button" data-action="act-regenerate">Regenerate…<\/button>/);
  assert.match(out, /<button class="btn" type="button" data-action="act-reject">Reject…<\/button>/);
  assert.match(out, /<span class="vd-menu" data-slot="menu"><\/span>/);
  assert.doesNotMatch(out, /More tools|\/tools"/);
  assert.equal(S(view.actionsHtml({ id: 'c1', actions: acts(shape('cancelled')) })), '', 'nothing to do: no row at all');
  const detail = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'features', 'videos', 'detail.view.js'), 'utf8');
  assert.doesNotMatch(detail, /moreToolsLink|T\.detail\.moreTools/, 'the quiet link to the old page is gone from the video page');
});

test('menuItems: plain labels, Cancel marked as danger, the locked one says "only on the laptop"', () => {
  const items = view.menuItems(acts(shape('review_required', { render: true }), false));
  assert.deepEqual(items.map((i) => i.id), ['upload', 'aiclips', 'image', 'compare', 'variant', 'feedback', 'moreTools', 'cancel']);
  assert.equal(items.find((i) => i.id === 'aiclips').label, STRINGS.videos.acts.menu.aiclipsPhone);
  assert.equal(items.find((i) => i.id === 'cancel').danger, true);
  assert.equal(items.filter((i) => i.danger).length, 1);
  for (const i of items) assert.doesNotMatch(i.label, /\b(?:karo|nahi|abhi|kholo|dekho|wala)\b/i);
});

test('the strings of the actions are plain English, and every destructive dialog says what will happen in one sentence', () => {
  const A = STRINGS.videos.acts;
  for (const key of ['reject', 'cancel']) {
    assert.equal(A[key].say.split(/(?<=\.)\s/).length <= 2, true, `${key}: a short sentence`);
    assert.match(A[key].confirm, /video/i, `${key}: the button names what it does`);
    assert.equal(A[key].keep, 'Keep it', `${key}: the way out says "keep", never a second "Cancel"`);
  }
  assert.match(A.cancel.say, /cannot be undone/i, 'no Undo exists on the server, and the dialog says so');
});

test('v1 studio.js lends its AI image and manual post dialogs (exported, nothing else changed)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'studio.js'), 'utf8');
  assert.match(src, /^export async function openImageGen\(item, refresh\)/m);
  // the optional third argument preselects the platform of a post waiting for his check
  assert.match(src, /^export function openManual\(item, refresh, \{ platform = null \} = \{\}\)/m);
});
