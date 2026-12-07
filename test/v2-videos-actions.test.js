// v2 Videos fix (9 Nov), group 2: the everyday actions of a video live ON the video page (they were inside the old page, behind "More tools").
// 7 Dec: the owner said it again: the tools "should be outside, not that much inside of the app". The More menu is gone: every action that
// applies is a visible button, in up to three groups under a short heading ("Make the video", "Script", "This video"); a group with nothing
// in it is not drawn. This is the table of which actions a video shows at each stage and state, and the markup (the server's own rules:
// src/content/states.js, src/web/phone.js). Dependency-free (node built-ins + the fake DOM, which lib.js needs when it loads).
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
const groupsOf = (a) => Object.fromEntries(a.groups.map((g) => [g.id, [...g.ids]]));
const published = { platform: 'youtube', state: 'published', published_at: iso(NOW - 3_600_000) };
const MAKE = ['record', 'fullai', 'upload', 'aiclips', 'image', 'presenter', 'prompter'];

// state -> what shows (laptop), by group, in the order they are drawn. Cancel is always the last button of "This video".
const TABLE = [
  ['record (scripted)', shape('scripted'), { make: MAKE, script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'reject', 'moreTools', 'cancel'] }, ['script']],
  ['rejected', shape('rejected'), { make: MAKE, script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'moreTools', 'cancel'] }, ['script']],
  ['review', shape('review_required', { render: true }), { make: MAKE, script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'reject', 'moreTools', 'cancel'] }, ['qc', 'render', 'script']],
  ['ready (approved)', shape('approved', { render: true, approved: true }), { script: ['regenerate', 'variant'], video: ['export', 'manual', 'feedback', 'moreTools', 'cancel'] }, ['qc', 'render', 'script']],
  ['scheduled', shape('scheduled', { render: true, approved: true, posts: [{ platform: 'youtube', state: 'scheduled', scheduled_at: iso(NOW + 86_400_000) }] }), { script: ['regenerate', 'variant'], video: ['export', 'manual', 'feedback', 'moreTools', 'cancel'] }, ['qc', 'render', 'script']],
  ['published (live)', shape('published', { render: true, approved: true, posts: [published] }), { script: ['variant'], video: ['export', 'feedback', 'moreTools'] }, []],
  ['live with a failed upload', shape('failed', { render: true, approved: true, posts: [published, { platform: 'instagram', state: 'failed', last_error: 'x' }] }), { script: ['variant'], video: ['export', 'manual', 'feedback', 'moreTools'] }, []],
  ['failed render (fix)', shape('failed'), { make: MAKE, script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'moreTools', 'cancel'] }, ['render', 'script']],
  ['uploading (publishing)', shape('uploading', { render: true, approved: true, posts: [{ platform: 'youtube', state: 'uploading' }] }), { video: ['moreTools'] }, []],
  ['writing (the app is at work)', shape('scripted', { jobs: ['content.script'] }), { video: ['moreTools', 'cancel'] }, []],
  ['editing (the app is at work)', shape('review_required', { render: true, jobs: ['content.render'] }), { video: ['moreTools', 'cancel'] }, []],
  ['idea (no script yet)', shape('idea', { version: false }), { video: ['moreTools', 'cancel'] }, []],
  ['cancelled', shape('cancelled'), {}, []],
];

for (const [name, s, groups, remake] of TABLE) {
  test(`actions at ${name}: ${JSON.stringify(groups)}`, () => {
    const a = acts(s);
    assert.deepEqual(groupsOf(a), groups, 'the groups, in the order they are drawn; a group with nothing in it is not drawn');
    assert.deepEqual([...a.ids], Object.values(groups).flat(), 'ids: every action once, in the order of the page');
    assert.deepEqual([...model.remakeOptions(model.actionInput(s.d, s.video))], remake, 'what Regenerate can make again');
    assert.equal(new Set(a.ids).size, a.ids.length, 'no action twice');
    assert.deepEqual([...a.locked], [], 'nothing is locked on the laptop');
    if (a.ids.includes('cancel')) assert.equal(a.ids.at(-1), 'cancel', 'the destructive one is last');
    assert.ok(Object.isFrozen(a) && a.groups.every((g) => Object.isFrozen(g) && Object.isFrozen(g.ids)));
  });
}

test('the groups are always in the order Make the video, Script, This video, and every action has one place', () => {
  const rank = ['make', 'script', 'video'];
  for (const [name, s] of TABLE) {
    const ids = acts(s).groups.map((g) => g.id);
    assert.deepEqual(ids, rank.filter((id) => ids.includes(id)), `${name}: the order of the groups`);
  }
  assert.deepEqual(model.TOOL_IDS, [...MAKE, 'regenerate', 'compare', 'variant', 'export', 'manual', 'feedback', 'reject', 'moreTools', 'cancel']);
  assert.equal(new Set(model.TOOL_IDS).size, model.TOOL_IDS.length);
});

test('the old page rule holds for the tools brought over (public/js/views/studio.js LOCKED_UI): none once approved, scheduled, uploading or published', () => {
  const studio = fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'studio.js'), 'utf8');
  assert.match(studio, /const LOCKED_UI = new Set\(\['approved', 'scheduled', 'uploading', 'published'\]\)/);
  for (const [name, s] of TABLE) {
    const locked = ['approved', 'scheduled', 'uploading', 'published'].includes(s.d.item.state);
    if (locked) assert.deepEqual(groupsOf(acts(s)).make ?? [], [], `${name}: no Record, AI voice, Layout or Teleprompter`);
  }
  for (const [name, s, groups] of TABLE) {
    if (['record (scripted)', 'rejected', 'review', 'failed render (fix)'].includes(name)) assert.deepEqual(groups.make, MAKE, `${name}: all seven`);
  }
});

test('the server rules hold: Reject only where src/content/states.js allows "rejected", Cancel never on a live or uploading video', () => {
  for (const [name, s] of TABLE) {
    const all = [...acts(s).ids];
    if (all.includes('reject')) assert.ok(['idea', 'researched', 'scripted', 'review_required'].includes(s.d.item.state), `${name}: Reject would be refused`);
    if (all.includes('cancel')) assert.ok(!['published', 'uploading', 'cancelled'].includes(s.d.item.state) && core.stage(s.video) !== 'live', `${name}: Cancel would be refused or would hide a live video`);
    if (all.includes('regenerate')) assert.ok(['scripted', 'rejected', 'rendered', 'review_required', 'approved', 'scheduled', 'failed', 'expired'].includes(s.d.item.state), `${name}: a new script is not allowed from ${s.d.item.state}`);
  }
});

test('a Hinglish video has no "Make a Hinglish version"', () => {
  assert.equal(acts(shape('review_required', { render: true, language: 'hinglish' })).ids.includes('variant'), false);
});

test('on the phone AI clips and AI voice video are shown locked with their reason (src/web/phone.js: /ai-clips and /full-ai are laptop only); everything else stays', () => {
  const s = shape('review_required', { render: true });
  const phone = acts(s, false);
  assert.deepEqual([...phone.locked], ['fullai', 'aiclips']);
  assert.deepEqual([...phone.ids], [...acts(s).ids], 'the same entries: the locked ones say why instead of starting');
  assert.deepEqual(groupsOf(phone), groupsOf(acts(s)));
  assert.ok(phone.ids.includes('regenerate') && phone.ids.includes('reject') && phone.ids.includes('record'), 'Regenerate, Reject and Record are allowed from the phone (not in PHONE_BLOCKED)');
  assert.deepEqual([...model.LAPTOP_ONLY], ['aiclips', 'fullai']);
  const blocked = fs.readFileSync(path.join(ROOT, 'src', 'web', 'phone.js'), 'utf8');
  assert.match(blocked, /\/ai-clips\$\/, 'write'\]/, 'the server refuses AI clips from the phone');
  assert.match(blocked, /\/full-ai\$\/, 'write'\]/, 'the server refuses AI voice video from the phone');
  for (const route of ['reject', 'cancel', 'regenerate', 'reschedule', 'export', 'variant', 'manual-post']) assert.doesNotMatch(blocked, new RegExp(`\\/${route}\\$`), `${route} is not refused from the phone`);
});

// ---------- the markup: three labelled groups of small outlined buttons ----------
const S = (x) => String(x);
const A = STRINGS.videos.acts;
/** One button of the panel: small, outlined (the plain btn), an icon of the sprite only where one fits. */
const tool = (id, label, cls = 'btn btn-sm') => new RegExp(`<button class="${cls}" type="button" data-action="act-${id}">(?:<svg class="i" aria-hidden="true" focusable="false"><use href="#i-[a-z-]+"/></svg>)?${label}</button>`);
test('actionsHtml: a labelled group per heading, small outlined buttons in plain words, Cancel last in danger style, no menu', () => {
  const m = { id: 'c1', actions: acts(shape('review_required', { render: true })) };
  const out = S(view.actionsHtml(m));
  assert.match(out, /^<div class="vd-acts">/);
  for (const [id, heading] of [['make', 'Make the video'], ['script', 'Script'], ['video', 'This video']]) {
    assert.match(out, new RegExp(`<div class="vd-acts__g" role="group" aria-labelledby="vd-acts-${id}"><h3 class="vd-acts__h" id="vd-acts-${id}">${heading}</h3><div class="vd-acts__row">`), `${heading}: a group with its own visible heading`);
  }
  assert.match(out, tool('record', 'Record yourself'));
  assert.match(out, tool('fullai', 'AI voice video'));
  assert.match(out, tool('regenerate', 'Regenerate…'));
  assert.match(out, tool('reject', 'Reject…'));
  assert.match(out, new RegExp(`${tool('cancel', 'Cancel video…', 'btn btn-danger btn-sm').source}</div></div></div>$`), 'Cancel is the last button on the page, the same small size, and the only one in danger style');
  assert.doesNotMatch(out, /btn-quiet/, 'outlined buttons, not links');
  assert.equal((out.match(/class="btn btn-sm"/g) ?? []).length, m.actions.ids.length - 1, 'every other tool is a small outlined button');
  assert.deepEqual([...new Set([...out.matchAll(/#i-([a-z-]+)/g)].map((x) => x[1]))].sort(), ['camera', 'image', 'pen', 'plus', 'refresh'], 'icons only where an existing one fits');
  assert.equal((out.match(/btn-danger/g) ?? []).length, 1);
  assert.equal((out.match(/btn-neo|btn-primary/g) ?? []).length, 0, 'no loud button: the status box has the one main button');
  assert.doesNotMatch(out, /pp-menu|data-slot="menu"|aria-haspopup|More tools|\/tools"/);
  const ids = [...out.matchAll(/data-action="act-(\w+)"/g)].map((x) => x[1]);
  assert.deepEqual(ids, [...m.actions.ids], 'the buttons are in the order of the model: the keys follow what is seen');
  assert.equal(S(view.actionsHtml({ id: 'c1', actions: acts(shape('cancelled')) })), '', 'nothing to do: no panel at all');
});

test('actionsHtml: a group with nothing in it is not drawn (a ready video has no "Make the video")', () => {
  const out = S(view.actionsHtml({ id: 'c1', actions: acts(shape('approved', { render: true, approved: true })) }));
  assert.doesNotMatch(out, /Make the video|vd-acts-make/);
  assert.match(out, /vd-acts-script/);
  assert.match(out, /vd-acts-video/);
  const busy = S(view.actionsHtml({ id: 'c1', actions: acts(shape('scripted', { jobs: ['content.script'] })) }));
  assert.doesNotMatch(busy, /vd-acts-make|vd-acts-script/);
  assert.match(busy, /data-action="act-moreTools">Covers, shot sheet, hook check<\/button>/);
});

test('actionsHtml: on the phone a locked tool says "only on the laptop" in its own label', () => {
  const out = S(view.actionsHtml({ id: 'c1', actions: acts(shape('review_required', { render: true }), false) }));
  assert.match(out, /data-action="act-aiclips">AI clips: only on the laptop<\/button>/);
  assert.match(out, /data-action="act-fullai">AI voice video: only on the laptop<\/button>/);
  assert.match(out, tool('record', 'Record yourself'), 'recording works from the phone');
});

test('the labels are plain English, no Hinglish; "…" ends a label only when a dialog follows', () => {
  const T = A.tools;
  assert.deepEqual(Object.keys(A.groups), ['make', 'script', 'video']);
  for (const id of model.TOOL_IDS) assert.equal(typeof T[id], 'string', `${id} has a label`);
  for (const id of model.LAPTOP_ONLY) assert.match(T[`${id}Phone`], /only on the laptop$/, `${id}: the phone label says why`);
  for (const label of [...Object.values(T), ...Object.values(A.groups)]) assert.doesNotMatch(label, /\b(?:karo|nahi|abhi|kholo|dekho|wala|aur)\b/i, label);
  const dialogFollows = ['upload', 'aiclips', 'image', 'presenter', 'prompter', 'regenerate', 'compare', 'variant', 'manual', 'feedback', 'reject', 'cancel'];
  for (const id of model.TOOL_IDS) assert.equal(T[id].endsWith('…'), dialogFollows.includes(id), `${id}: "${T[id]}"`);
  assert.equal(T.moreTools, 'Covers, shot sheet, hook check', 'the old page is called by what is there');
  for (const [key, label] of Object.entries(T)) if (key.endsWith('Phone')) assert.equal(label.endsWith('…'), false, key);
});

test('the strings of the actions are plain English, and every destructive dialog says what will happen in one sentence', () => {
  for (const key of ['reject', 'cancel']) {
    assert.equal(A[key].say.split(/(?<=\.)\s/).length <= 2, true, `${key}: a short sentence`);
    assert.match(A[key].confirm, /video/i, `${key}: the button names what it does`);
    assert.equal(A[key].keep, 'Keep it', `${key}: the way out says "keep", never a second "Cancel"`);
  }
  assert.match(A.cancel.say, /cannot be undone/i, 'no Undo exists on the server, and the dialog says so');
  assert.match(A.phone.fullai, /laptop/i, 'the phone dialog for AI voice video says why');
  assert.doesNotMatch(A.export.after, /in More/, 'there is no More menu to look in');
  assert.match(A.export.after, /I posted it myself/);
});

test('the tools that were in the More menu or on the old page open what they opened before (runAction)', async () => {
  const went = [];
  const base = { id: 'a b/c', go: (h) => went.push(h), item: { id: 'a b/c' } };
  const m = acts(shape('review_required', { render: true }));
  await view.runAction('moreTools', { ...base, actions: m });
  await view.runAction('record', { ...base, actions: m });
  await view.runAction('fullai', { ...base, actions: m });
  assert.deepEqual(went, ['#/videos/a%20b%2Fc/tools', '#/record/a%20b%2Fc', '#/videos/a%20b%2Fc/tools?tab=fullai']);
  const none = await view.runAction('presenter', { ...base, actions: acts(shape('approved', { render: true, approved: true })) });
  assert.equal(none, undefined, 'a tool this video does not offer does nothing');
  assert.equal(went.length, 3);
});

// 7 Dec: a failed video with no voice: the status box above already offers "Make the AI voice" and "Record yourself", so the panel does not.
const noVoiceActs = (laptop = true) => { const s = shape('failed'); return model.videoActions(model.actionInput(s.d, s.video, { laptop, noVoice: true })); };
test('no voice: the panel leaves out Record yourself and AI voice video (the status box has them), and only then', () => {
  const a = noVoiceActs();
  assert.deepEqual(groupsOf(a), { make: ['upload', 'aiclips', 'image', 'presenter', 'prompter'], script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'moreTools', 'cancel'] });
  const out = S(view.actionsHtml({ id: 'c1', actions: a }));
  assert.doesNotMatch(out, /act-record|act-fullai|Record yourself|AI voice video/);
  const s = shape('failed');
  assert.deepEqual(groupsOf(model.videoActions(model.actionInput(s.d, s.video))), { make: MAKE, script: ['regenerate', 'compare', 'variant'], video: ['feedback', 'moreTools', 'cancel'] }, 'any other failure keeps both');
  for (const state of ['scripted', 'review_required']) assert.ok(acts(shape(state, { render: true })).ids.includes('record'), `${state} keeps Record yourself`);
});

test('no voice: the status box button "Make the AI voice" runs although the panel no longer lists it; on the phone it says "only on the laptop"', async () => {
  const went = [];
  const base = { id: 'c1', go: (h) => went.push(h), item: { id: 'c1' }, status: { primary: { action: 'act-fullai' } }, input: { laptop: true } };
  const a = noVoiceActs();
  assert.equal(a.ids.includes('fullai'), false);
  await view.runAction('fullai', { ...base, actions: a });
  assert.deepEqual(went, ['#/videos/c1/tools?tab=fullai']);
  const phone = { ...base, input: { laptop: false }, actions: noVoiceActs(false), doc: globalThis.document, opener: null, toast: () => {} };
  const dialog = view.runAction('fullai', phone); // the dialog "only on the laptop" waits for his OK, so it does not settle
  const waited = await Promise.race([dialog.then(() => 'closed', () => 'closed'), new Promise((r) => setTimeout(() => r('open'), 50))]);
  assert.equal(waited, 'open', 'the phone is told why, it is not sent on');
  assert.equal(went.length, 1, 'the phone does not open the tool the server refuses');
  assert.equal(await view.runAction('fullai', { ...base, status: { primary: { action: 'retry-render' } }, actions: a }), undefined, 'an action neither the panel nor the status box offers does nothing');
});

test('v1 studio.js lends its AI image and manual post dialogs (exported, nothing else changed)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public', 'js', 'views', 'studio.js'), 'utf8');
  assert.match(src, /^export async function openImageGen\(item, refresh\)/m);
  // the optional third argument preselects the platform of a post waiting for his check
  assert.match(src, /^export function openManual\(item, refresh, \{ platform = null \} = \{\}\)/m);
});

test('the detail page leaves the quiet "More tools" link out and draws the panel through actionsHtml', () => {
  const detail = fs.readFileSync(path.join(ROOT, 'public', 'v2', 'features', 'videos', 'detail.view.js'), 'utf8');
  assert.doesNotMatch(detail, /moreToolsLink|T\.detail\.moreTools/, 'the quiet link to the old page is gone from the video page');
  assert.match(detail, /actionsHtml\(m\)/);
});
