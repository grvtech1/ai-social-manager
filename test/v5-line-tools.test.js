// UI3, one line on Make: the AI clip's words with its minutes, his own file, and other tries of the voice. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { boxWords, clipInfoOf, flowWords } from '../public/v5/features/make/clip-words.model.js';
import { createClipWords } from '../public/v5/features/make/clip-words.actions.js';
import { selectionsOf, triesOf } from '../public/v5/features/make/tries.model.js';
import { triesFootView, triesHeadView, triesListView } from '../public/v5/features/make/tries.view.js';
import { createTries } from '../public/v5/features/make/tries.actions.js';
import { createLineFile } from '../public/v5/features/make/line-file.actions.js';
import { footView } from '../public/v5/features/make/line-file.view.js';
import { listKey } from '../public/v5/features/make/tries.view.js';
import { createDrafts } from '../public/v5/core/drafts.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const withClip = () => make((m) => {
  m.lines[1].look = 'clip';
  m.availability.clip = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = m.shots.filter((s) => s.lineId !== m.lines[1].lineId);
  return m;
});
const L2 = make().lines[1].lineId;
const WRITTEN = 'Two hands move paper cards on a desk.';
const NOTE = `SHOT: ${WRITTEN}\nTIMING: 5 seconds.\nCAMERA: still.`;
const clipsAnswer = (over = {}) => ({ points: [{ sceneId: L2, shot: WRITTEN, gpuMinutes: 4 }], engine: { label: 'Model One' }, setupMinutes: 14, account: { configured: true, minutes: 100, budgetMinutes: 1500 }, ...over });
const presenterAnswer = (over = {}) => ({ scenes: [{ id: L2, role: 'point', clip: 'visual', visualType: 'bullets', veoPrompt: NOTE }], veo: { flowUrl: 'https://labs.google/fx/tools/flow' }, ...over });
const info = (clips = clipsAnswer(), presenter = presenterAnswer()) => clipInfoOf(withClip().versionId, clips, presenter);
const view = (ui) => String(detailView(withClip(), withClip().lines[1], ui));

test('the box holds the words of the script until he changes them', () => {
  assert.match(view({ clipInfo: info() }), new RegExp(`<textarea[^>]*>${WRITTEN}</textarea>`));
  assert.match(view({ clipInfo: info(), shotTexts: { [L2]: 'My other words' } }), />My other words<\/textarea>/);
  assert.match(view({ clipInfo: info(), shotTexts: { [L2]: '' } }), /data-shottext="[^"]+"[^>]*><\/textarea>/);
  assert.equal(boxWords(null, L2, undefined), '');
});

test('the minutes of the shot and what is left of the week stand with the button, and the model with its one setting', () => {
  const said = textOf(view({ clipInfo: info() }));
  assert.match(said, /About 18 minutes/);
  assert.match(said, /1400 of 1500 minutes are left this week/);
  assert.match(said, /Model One/);
  assert.match(view({ clipInfo: info() }), /href="#\/settings\/system"/);
});

test('a number the app does not have is not shown', () => {
  const said = textOf(view({ clipInfo: info(clipsAnswer({ points: [], account: { configured: true } })) }));
  assert.match(said, /could not be read/);
  assert.doesNotMatch(said, /minutes are left|About \d/);
  assert.match(textOf(view({ clipInfo: info(clipsAnswer({ account: { configured: false } })) })), /needs your free Kaggle account/);
});

test('Open Flow goes only to Flow', () => {
  assert.match(view({ clipInfo: info() }), /href="https:\/\/labs\.google\/fx\/tools\/flow" target="_blank" rel="noopener"/);
  assert.doesNotMatch(view({ clipInfo: info(clipsAnswer(), presenterAnswer({ veo: { flowUrl: 'javascript:alert(1)' } })) }), /Open Flow/);
});

test('the words for Flow: the full note while they are the script\'s, his words in its shot line when he changed them', () => {
  assert.equal(flowWords(info(), L2, undefined), NOTE);
  assert.equal(flowWords(info(), L2, 'A red mug on a shelf'), NOTE.replace(WRITTEN, 'A red mug on a shelf'));
  assert.equal(flowWords(info(), L2, '  '), '');
  assert.equal(flowWords(info(clipsAnswer({ points: [] })), L2, undefined), '', 'nothing written: a note that asks for a shot is not copied');
});

test('copying says so, and a refused copy shows the words to take by hand', async () => {
  const box = { ui: { selected: L2, clipInfo: info() } };
  const ctx = { get state() { return withClip(); }, get ui() { return box.ui; }, set: (p) => { box.ui = { ...box.ui, ...p }; }, draw: () => {}, alive: () => true, api: async () => ({}) };
  const copied = [];
  await createClipWords(ctx, { copyText: async (w) => copied.push(w) }).copy();
  assert.deepEqual(copied, [NOTE]);
  assert.match(textOf(view(box.ui)), /Copied/);
  await createClipWords(ctx, { copyText: async () => { throw new Error('no'); } }).copy();
  assert.match(view(box.ui), /<textarea class="mk-ta" rows="4" readonly/);
});

// ---- other tries of the voice ----
const take = (id, heard) => ({ id, url: `/files/uploads/${id}.wav`, seconds: 2, seed: 7, diagnostics: { asrScore: 0.91, heard } });
const triesAnswer = () => ({ versionId: 'ver_makefixture01', available: true, units: [
  { id: 'u1', sceneId: 's1', text: 'First sentence.', selectedCandidateId: 'c1', candidates: [take('c1', 'First sentence'), take('c2', 'Fist sentence')] },
  { id: 'u2', sceneId: 's1', text: 'Only one try.', selectedCandidateId: 'c3', candidates: [take('c3', 'Only one try')] },
] });

test('only sentences with more than one try are listed, with what was heard and never a score', () => {
  const data = triesOf(triesAnswer());
  assert.deepEqual(data.units.map((u) => [u.id, u.n, u.takes.length]), [['u1', 1, 2]]);
  const markup = String(triesListView(make(), { data, open: true }));
  assert.match(textOf(markup), /Heard: Fist sentence/);
  assert.doesNotMatch(markup, /0\.91|asrScore/);
  assert.equal((markup.match(/<audio controls preload="none"/g) ?? []).length, 2);
});

test('a voice that keeps no tries draws nothing', () => {
  assert.equal(triesOf({ available: false, reason: 'x', units: [] }), null);
  assert.equal(String(triesHeadView(make(), { data: null })) + String(triesListView(make(), { data: null, open: true })) + String(triesFootView(make(), { data: null, open: true })), '');
});

test('only a changed sentence is sent', () => {
  const data = triesOf(triesAnswer());
  assert.deepEqual(selectionsOf(data, { u1: 'c1' }), []);
  assert.deepEqual(selectionsOf(data, { u1: 'c2', u2: 'c9' }), [{ unitId: 'u1', candidateId: 'c2' }]);
});

/** reads: what the server says when the screen is read again (null = the same as before), or a function that throws. */
function screen(state, api, reads = null) {
  let current = state;
  const box = { ui: { selected: state.lines[1].lineId } };
  const calls = [];
  const ctx = {
    id: 'cnt_makefixture01',
    get state() { return current; },
    get ui() { return box.ui; },
    set: (p) => { box.ui = { ...box.ui, ...p }; },
    draw: () => {}, $: () => null, alive: () => true,
    api: async (method, path, body) => { calls.push([method, path, body]); return api(method, path, body); },
    refresh: async () => { current = typeof reads === 'function' ? reads() : reads ?? current; },
    refresher: { wrote() {} }, poller: { resume() {}, kick() {} }, refreshAfterChange: async () => {},
  };
  return { ctx, box, calls, writes: () => calls.filter((c) => c[0] !== 'GET') };
}
const approved = () => make((m) => { m.item.approved = true; return m; });

test('Use these: an approved video is asked first; the yes sends every change in one call', async () => {
  const s = screen(approved(), async (method) => (method === 'GET' ? triesAnswer() : { versionId: 'v2' }));
  const tries = createTries(s.ctx);
  await tries.wanted();
  tries.pick('u1', 'c2');
  await tries.use();
  assert.equal(s.box.ui.tries.ask, true);
  assert.equal(s.writes().length, 0);
  await tries.use(true);
  assert.deepEqual(s.writes(), [['POST', '/api/content/cnt_makefixture01/voice-candidates/select', { versionId: 'ver_makefixture01', selections: [{ unitId: 'u1', candidateId: 'c2' }] }]]);
  assert.match(s.box.ui.tries.done, /small preview/);
});

test('a refusal (changes on Edit not saved) is shown in the server\'s words and the choice stays', async () => {
  const s = screen(make(), async (method) => {
    if (method === 'GET') return triesAnswer();
    throw Object.assign(new Error('Apply or reset your saved editor draft before choosing narration'), { status: 409 });
  });
  const tries = createTries(s.ctx);
  await tries.wanted();
  tries.pick('u1', 'c2');
  await tries.use();
  assert.match(s.box.ui.tries.error, /editor draft/);
  assert.deepEqual(s.box.ui.tries.picks, { u1: 'c2' });
});

// ---- his own file ----
const assets = [{ id: 'a_rec', kind: 'screen_recording', original_name: 'demo.mp4', url: '/files/uploads/a.mp4' }, { id: 'a_pic', kind: 'screenshot', original_name: 'page.png', url: '/files/uploads/a.png' }];
const fileApi = async (method, path) => {
  if (path.endsWith('/presenter')) return presenterAnswer();
  if (path.startsWith('/api/assets')) return assets;
  if (path.endsWith('/editor')) return { dirty: false, stale: false, rev: 1 };
  if (method === 'GET') return { version: { id: 'ver_makefixture01', package: { scenes: [{ id: L2, visual: { type: 'bullets' } }], disclosures: {}, platforms: {} } } };
  return { versionNo: 2 };
};
const tick = () => new Promise((r) => setImmediate(r));
/** The sends of the video itself: putting a clean Edit draft on the new version is not one. */
const sent = (s) => s.writes().filter((c) => !c[1].endsWith('/editor/reset'));
const opened = async (state, assetId, api = fileApi, drafts = null, reads = null) => {
  const s = screen(state, api, reads);
  s.ctx.drafts = drafts;
  const file = createLineFile(s.ctx);
  file.open(L2);
  await tick();
  file.pick(assetId);
  return { ...s, file };
};

test('opening and choosing writes nothing', async () => {
  const s = await opened(make(), 'a_rec');
  assert.equal(s.box.ui.file.phase, 'ready');
  assert.equal(s.writes().length, 0);
});

test('a video goes in by one call with its start and end', async () => {
  const s = await opened(make(), 'a_rec');
  s.file.field('start', '1');
  s.file.field('end', '4');
  await s.file.send();
  assert.deepEqual(sent(s), [['POST', '/api/content/cnt_makefixture01/clips', { sceneId: L2, kind: 'recording', assetId: 'a_rec', versionId: 'ver_makefixture01', clipStart: 1, clipEnd: 4 }]]);
  assert.equal(s.box.ui.file, null);
  assert.match(s.box.ui.fileDone.text, /new version/);
});

test('a picture goes in through the script, on the version he opened', async () => {
  const s = await opened(make(), 'a_pic');
  await s.file.send();
  const [method, path, body] = s.writes()[0];
  assert.equal(`${method} ${path}`, 'PUT /api/content/cnt_makefixture01/package');
  assert.equal(body.expectedVersionId, 'ver_makefixture01');
  assert.deepEqual(body.package.scenes[0].visual, { type: 'media', assetId: 'a_pic', label: 'Real screenshot' });
});

test('a video with his OK is asked first, and only the yes sends', async () => {
  const s = await opened(approved(), 'a_rec');
  await s.file.send();
  assert.equal(s.box.ui.file.ask, true);
  assert.equal(s.writes().length, 0);
  s.file.keep();
  assert.equal(s.writes().length, 0);
  await s.file.send(true);
  assert.equal(sent(s).length, 1);
});

test('a second press while it is being saved sends nothing more', async () => {
  const s = await opened(make(), 'a_rec');
  const both = [s.file.send(), s.file.send()];
  await Promise.all(both);
  assert.equal(sent(s).length, 1);
});

// ---- the six faults of 27 Dec ----
const withDraft = (draft) => async (method, path) => (path.endsWith('/editor') ? draft : fileApi(method, path));
/** A storage that only lives in this test. */
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };

test('changes on Edit that are not saved stop a file from going in, and the way to Edit is there', async () => {
  for (const assetId of ['a_rec', 'a_pic']) {
    const s = await opened(make(), assetId, withDraft({ dirty: true, stale: false, rev: 3 }));
    await s.file.send();
    assert.equal(s.writes().length, 0);
    assert.match(s.box.ui.file.error, /not saved/);
    assert.match(String(footView(s.box.ui.file)), /href="#\/edit\/cnt_makefixture01"/);
  }
});

test('an Edit draft with nothing of his is put on the new version', async () => {
  const s = await opened(make(), 'a_rec', withDraft({ dirty: false, stale: false, rev: 3 }));
  await s.file.send();
  assert.deepEqual(s.writes().map((c) => c[1].split('/').slice(4).join('/')), ['clips', 'editor/reset']);
  assert.deepEqual(s.writes()[1][2], { rev: 3 });
});

test('what he set in the dialog is there again after he left to add a file', async () => {
  const drafts = createDrafts({ storage: memory() });
  const first = await opened(make(), 'a_rec', fileApi, drafts);
  first.file.field('name', 'Illustration');
  first.file.field('start', '1');
  first.file.field('end', '4');
  const back = screen(make(), fileApi); // the link left the screen: nothing was closed
  back.ctx.drafts = drafts;
  createLineFile(back.ctx).open(L2);
  await tick();
  const { assetId, name, start, end } = back.box.ui.file;
  assert.deepEqual({ assetId, name, start, end }, { assetId: 'a_rec', name: 'Illustration', start: '1', end: '4' });
});

test('closing the dialog, or sending the file, drops what was kept', async () => {
  for (const leave of [(f) => f.close(), (f) => f.send()]) {
    const drafts = createDrafts({ storage: memory() });
    const first = await opened(make(), 'a_rec', fileApi, drafts);
    first.file.field('start', '1');
    await leave(first.file);
    const next = screen(make(), fileApi);
    next.ctx.drafts = drafts;
    createLineFile(next.ctx).open(L2);
    await tick();
    assert.equal(next.box.ui.file.assetId, null);
  }
});

test('the try he picked is the one that looks chosen, also after Hide and Show', () => {
  const data = triesOf(triesAnswer());
  const list = (picks) => String(triesListView(make(), { data, open: true, picks }));
  assert.match(list({ u1: 'c2' }), /value="c2" data-trypick="u1" checked/);
  assert.doesNotMatch(list({ u1: 'c2' }), /value="c1" data-trypick="u1" checked/);
  assert.match(list({}), /value="c1" data-trypick="u1" checked/);
  assert.equal(listKey(list({ u1: 'c2' })), listKey(list({})), 'a pick alone does not draw the list again: a sound keeps playing');
});

test('words that could not be read are said so, and read again only on his press', async () => {
  let down = true;
  let reads = 0;
  const box = { ui: { selected: L2 } };
  const api = async (method, path) => {
    reads += 1;
    if (down && path.endsWith('/ai-clips')) throw new Error('down');
    return path.endsWith('/ai-clips') ? clipsAnswer() : presenterAnswer();
  };
  const ctx = { get state() { return withClip(); }, get ui() { return box.ui; }, set: (p) => { box.ui = { ...box.ui, ...p }; }, draw: () => {}, alive: () => true, $: () => null, api };
  const words = createClipWords(ctx);
  await words.wanted();
  await words.wanted();
  assert.equal(reads, 2, 'not asked again on every draw');
  assert.match(textOf(view(box.ui)), /words of this shot could not be read/);
  assert.match(view(box.ui), /data-cw="again"/);
  down = false;
  await words.again();
  assert.equal(reads, 4);
  assert.match(view(box.ui), new RegExp(`>${WRITTEN}</textarea>`));
  assert.doesNotMatch(view(box.ui), /data-cw="again"/);
});

test('a save that fails after the dialog was shut opens it again to say so', async () => {
  const dlg = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const refusing = async (method, path) => {
    if (method === 'POST') throw Object.assign(new Error('The server said no'), { status: 409 });
    return fileApi(method, path);
  };
  const s = screen(make(), refusing);
  s.ctx.$ = (sel) => (sel === '#lf-dlg' ? dlg : null);
  const file = createLineFile(s.ctx);
  file.open(L2);
  await tick();
  file.pick('a_rec');
  const sending = file.send();
  dlg.close(); // Escape, twice
  file.closed();
  file.open(L2); // or he presses the button again while it saves: the same dialog comes back, nothing is forgotten
  assert.equal(s.box.ui.file.busy, true);
  dlg.close();
  await sending;
  assert.equal(dlg.open, true);
  assert.match(s.box.ui.file.error, /said no/);
});

// ---- the OK and the waiting posts, read again before a send (second reader, 27 Dec) ----
const down = () => { throw new Error('The laptop did not answer'); };
const inState = (itemState, ok = false) => make((m) => { m.item.state = itemState; m.item.approved = ok; return m; });
const withDetail = (more, refusal = null) => async (method, path) => {
  if (method === 'PUT' && refusal) throw Object.assign(new Error('The OK changed'), { status: 409, code: refusal });
  const answer = await fileApi(method, path);
  return method === 'GET' && /\/api\/content\/[^/]+$/.test(path) ? { ...answer, ...more } : answer;
};

test('an OK given on the phone while Make stood open: he is asked, for a file and for a try', async () => {
  for (const assetId of ['a_rec', 'a_pic']) {
    const s = await opened(make(), assetId, fileApi, null, approved());
    await s.file.send();
    assert.equal(s.box.ui.file.ask, true);
    assert.equal(s.writes().length, 0);
  }
  const s = screen(make(), async (method) => (method === 'GET' ? triesAnswer() : { versionId: 'v2' }), approved());
  const tries = createTries(s.ctx);
  await tries.wanted();
  tries.pick('u1', 'c2');
  await tries.use();
  assert.equal(s.box.ui.tries.ask, true);
  assert.equal(s.writes().length, 0);
});

test('when the video cannot be read again nothing is sent, and it is said', async () => {
  const s = await opened(make(), 'a_rec', fileApi, null, down);
  await s.file.send();
  assert.equal(s.writes().length, 0);
  assert.match(s.box.ui.file.error, /Nothing was sent\. The laptop did not answer/);
  assert.equal(s.box.ui.file.busy, false);
  const t = screen(make(), async (method) => (method === 'GET' ? triesAnswer() : {}), down);
  const tries = createTries(t.ctx);
  await tries.wanted();
  tries.pick('u1', 'c2');
  await tries.use();
  assert.equal(t.writes().length, 0);
  assert.match(t.box.ui.tries.error, /Nothing was sent/);
});

test('a file that goes in through the script says which OK and posts he knows of; a change there asks him', async () => {
  const none = await opened(make(), 'a_pic');
  await none.file.send();
  const [, , body] = sent(none)[0];
  assert.deepEqual([body.expectedApprovalId, body.expectedWaitingPostIds], [null, []]);

  const waiting = { approvals: [{ id: 'apr_1', decision: 'approved', revoked_at: null }], posts: [{ id: 'pst_1', state: 'scheduled' }, { id: 'pst_0', state: 'cancelled' }] };
  const unseen = await opened(make(), 'a_pic', withDetail(waiting));
  await unseen.file.send();
  assert.equal(unseen.writes().length, 0, 'the screen did not show an OK, the video has one: asked first');
  assert.equal(unseen.box.ui.file.ask, true);
  await unseen.file.send(true);
  const [, , yes] = sent(unseen)[0];
  assert.deepEqual([yes.expectedApprovalId, yes.expectedWaitingPostIds], ['apr_1', ['pst_1']]);

  const raced = await opened(make(), 'a_pic', withDetail({}, 'approval_changed'));
  await raced.file.send();
  assert.equal(raced.box.ui.file.ask, true);
  assert.equal(raced.box.ui.file.error, '');
});

test('a video that is posted or being posted takes no file: the button is off with the reason', async () => {
  for (const itemState of ['uploading', 'published']) {
    const state = inState(itemState);
    assert.equal(state.itemState, itemState);
    const markup = String(detailView(state, state.lines[1], {}));
    assert.match(markup, /data-lf="open" disabled/);
    assert.match(textOf(markup), /posted or being posted/);
    const s = await opened(make(), 'a_rec', fileApi, null, state);
    await s.file.send(true);
    assert.equal(s.writes().length, 0);
    assert.match(s.box.ui.file.error, /posted or being posted/);
  }
});

test('a clip for an approved video is not asked about: the server refuses it and its reason is shown', async () => {
  const refusing = async (method, path) => {
    if (method === 'POST' && path.endsWith('/clips')) throw Object.assign(new Error('This video is approved'), { status: 409, hint: 'Edit the script first.' });
    return fileApi(method, path);
  };
  const s = await opened(inState('approved', true), 'a_rec', refusing);
  await s.file.send();
  assert.equal(s.box.ui.file.ask, false);
  assert.match(s.box.ui.file.error, /This video is approved/);
});
