// One single picture instead of slides: only with the design tools, the Classic look and a slide that fits; its short description; and, once approved, saved
// in a folder instead of posted. Fake app only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SINGLE_TYPES, altView, createAlt, createSingle, singleProblem, singleRow, slideRef } from '../public/v5/features/pictures/single.js';
import { decide } from '../public/v5/features/pictures/picture.decide.model.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { createFlow } from '../public/v5/features/pictures/picture.flow.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';
import { SINGLE_TYPES as SERVER_TYPES } from '../src/imageposts/spec.js';

const S = MORE.single;
const doc = { slides: [{ id: 's1', type: 'cover' }, { type: 'prompt' }] };
const post = (extra = {}) => ({ id: 'ip_a', title: 'Made up', state: 'review', template: 'classic', undoSteps: 0, spec: doc, ...extra });
const single = (extra = {}) => post({ spec: { format: 'single', altText: 'A made up chart', caption: 'Words', hashtags: ['#one'], slides: [{ type: 'cover' }] }, slideFiles: [{ type: 'cover', jpg: '/files/media/p/1.jpg' }], ...extra });

test('the slide types are the server’s; which slide can be one picture and how it is named', () => {
  assert.deepEqual([...SINGLE_TYPES], [...SERVER_TYPES]);
  assert.equal(singleProblem(post(), doc, 0), '');
  assert.equal(singleProblem(post(), doc, 1), S.notType);
  assert.equal(singleProblem(post({ template: 'quiz' }), doc, 0), S.notClassic);
  assert.equal(slideRef(doc, 0), 's1');
  assert.equal(slideRef(doc, 1), 'legacy-2');
  assert.ok(String(singleRow(post({ undoSteps: undefined }), doc, 0, { busy: false, say: '' })).includes(S.off));
  assert.equal(singleRow(post({ undoSteps: undefined, template: 'quiz' }), doc, 0, {}), '');
  assert.equal(singleRow(single(), doc, 0, {}), '');
});

test('making it: his words are saved and the post read first, one request for a double press, then the new post opens', async () => {
  const seen = [];
  const flow = createSingle({
    calls: { single: async (ref) => { seen.push(`single ${ref}`); return 'ip_new'; } },
    editor: { saveNow: async () => { seen.push('save'); return true; }, doc: () => doc },
    reload: async () => { seen.push('read'); }, raw: () => post(), go: (id) => seen.push(`go ${id}`),
  });
  await Promise.all([flow.make(0), flow.make(0)]);
  assert.deepEqual(seen, ['save', 'read', 'single s1', 'go ip_new']);
});

function rig({ view = { can: true, locked: false }, saved = true, save = null } = {}) {
  const app = { raw: single(), sent: [], kept: '' };
  const flow = createAlt({
    calls: { saveAlt: async (body) => { app.sent.push(body); if (save) throw save; app.raw = single({ spec: { ...app.raw.spec, altText: body.altText } }); } },
    editor: { saveNow: async () => saved, view: () => view },
    reload: async () => {}, raw: () => app.raw, kept: { read: () => app.kept, keep: (t) => { app.kept = t; } },
  });
  return { app, flow };
}

test('the description goes with the caption the app holds; typed and not saved, Approve waits and the words are kept', async () => {
  const { app, flow } = rig();
  assert.equal(flow.block(), '');
  flow.typed('Another description');
  assert.equal(flow.block(), S.altUnsaved);
  assert.equal(app.kept, 'Another description');
  await flow.save();
  assert.deepEqual(app.sent, [{ caption: 'Words', hashtags: ['#one'], altText: 'Another description' }]);
  assert.equal(flow.block(), '');
  assert.equal(app.kept, '');
});

test('the description is not sent when it is empty, his other words are not saved, or the post was approved elsewhere; the words stay', async () => {
  for (const [options, text, why] of [[{}, '  ', S.altEmpty], [{ saved: false }, 'New', MORE.photo.notSaved], [{ view: { can: true, locked: true } }, 'New', S.altMoved]]) {
    const { app, flow } = rig(options);
    flow.typed(text);
    await flow.save();
    assert.equal(app.sent.length, 0);
    assert.equal(flow.state().say, why);
    assert.equal(flow.state().text, text);
  }
});

test('the box: beside a single only, escaped, read only while it is approved', () => {
  const open = String(altView(single({ spec: { format: 'single', altText: '<b>x</b>', slides: [] } }), { text: null, busy: false, say: '' }, { can: true, locked: false }));
  assert.ok(open.includes('id="pic-alt"'));
  assert.ok(!open.includes('<b>x'));
  assert.ok(!String(altView(single({ state: 'approved' }), { text: null, say: '' }, { can: true, locked: true })).includes('<textarea'));
  assert.equal(altView(post(), { text: null }, { can: true }), '');
});

test('an approved single is saved, not posted; the folder is named', async () => {
  const d = single({ state: 'approved' });
  const c = decide(d, pictureModel(d));
  assert.equal(c.main.key, 'export');
  assert.equal(c.sentence, S.ready);
  assert.equal(decide(single({ state: 'approved', undoSteps: undefined }), pictureModel(d)).main, null); // the design tools off: no grey button
  const flow = createFlow({ calls: { exportSingle: async () => ({ dir: 'made-up-folder' }) }, detail: () => d, reload: async () => {} });
  await flow.press('export');
  assert.match(flow.state().done, /made-up-folder/);
});

/** A description box whose save is held until release(). */
function held() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const app = { raw: single(), sent: [], kept: '' };
  const flow = createAlt({
    calls: { saveAlt: async (body) => { app.sent.push(body); await gate; app.raw = single({ spec: { ...app.raw.spec, altText: body.altText } }); } },
    editor: { saveNow: async () => true, view: () => ({ can: true, locked: false }) },
    reload: async () => {}, raw: () => app.raw, kept: { read: () => app.kept, keep: (t) => { app.kept = t; } },
  });
  return { app, flow, release };
}

test('words typed while the description saves are not thrown away: they stay in the box, unsaved, and Approve waits', async () => {
  const { app, flow, release } = held();
  flow.typed('A first description');
  const saving = flow.save();
  flow.typed('A first description, and more');
  release();
  await saving;
  assert.equal(app.sent[0].altText, 'A first description', 'what was in the box when he pressed');
  assert.equal(flow.state().text, 'A first description, and more');
  assert.equal(app.kept, 'A first description, and more', 'still kept in this browser');
  assert.equal(flow.block(), S.altUnsaved);
  assert.equal(flow.state().say, S.altSavedPart);
  assert.equal(flow.state().busy, false);
  await flow.save();
  assert.equal(app.sent[1].altText, 'A first description, and more');
  assert.equal(flow.state().say, S.altSaved);
  assert.equal(app.kept, '');
});

test('going back to the old description while the new one saves is still an unsaved change', async () => {
  const { app, flow, release } = held();
  flow.typed('New words');
  const saving = flow.save();
  flow.typed('A made up chart');
  release();
  await saving;
  assert.equal(app.kept, 'A made up chart');
  assert.equal(flow.block(), S.altUnsaved);
});
