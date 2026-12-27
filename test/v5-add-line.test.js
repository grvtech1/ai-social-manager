// UI3, Script screen: "Add a line for something I show": where it goes, what is sent, and that nothing is sent before his
// press. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { createScriptController } from '../public/v5/features/script/script.controller.js';
import { clickAction } from '../public/v5/features/script/script.events.js';
import { checkLine, packageWithLine } from '../public/v5/features/script/add-line.model.js';
import { createDrafts } from '../public/v5/core/drafts.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const state = (over = {}, approval = { approved: false, scheduled: false }) => fromLooks({ ...DATA, canWrite: true, lineVoice: 'free', ...over }, approval);
const PACKAGE = () => ({ scenes: [{ id: 's1', role: 'hook' }, { id: 's2', role: 'demo' }, { id: 's3', role: 'takeaway' }, { id: 's4', role: 'cta' }], disclosures: {}, platforms: { instagram: {} } });
const SHOT = { id: 'a_shot', kind: 'screenshot', ai: false, name: 'page.png' };
const DRAWN = { id: 'a_gen', kind: 'generated_image', ai: true, name: 'idea.png' };

test('the new line goes before the closing line, as a demo when it shows a real thing', () => {
  const pkg = PACKAGE();
  const before = JSON.stringify(pkg);
  const next = packageWithLine(pkg, { words: 'Look at this.', file: SHOT, name: 'Real screenshot' }, 1000);
  assert.deepEqual(next.scenes.map((s) => s.role), ['hook', 'demo', 'demo', 'takeaway', 'cta']);
  assert.deepEqual(next.scenes[2], { id: 'mrs', role: 'demo', narration: 'Look at this.', visual: { type: 'media', assetId: 'a_shot', label: 'Real screenshot' }, claimIds: [] });
  assert.equal(JSON.stringify(pkg), before);
});

test('a drawn or AI file explains, is never called a demo, and sets the flags', () => {
  const next = packageWithLine(PACKAGE(), { words: 'An idea.', file: DRAWN, name: 'AI-generated illustration' }, 1000);
  assert.equal(next.scenes[2].role, 'explanation');
  assert.equal(next.disclosures.aiGeneratedVisuals, true);
  assert.equal(next.platforms.instagram.isAiGenerated, true);
});

test('words, a file and its name are all needed, and an AI file cannot be called real', () => {
  assert.equal(checkLine({ words: '', file: SHOT, name: '' }).ok, false);
  assert.equal(checkLine({ words: 'Words here.', file: null, name: '' }).ok, false);
  assert.equal(checkLine({ words: 'Words here.', file: DRAWN, name: 'Real screenshot' }).ok, false);
  assert.deepEqual({ ...checkLine({ words: '  Words   here. ', file: SHOT, name: '' }) }, { ok: true, words: 'Words here.', name: 'Real screenshot' });
});

test('the button is under the lines; a finished file or his own recording has none, a full script says why', () => {
  const view = (s, ui = {}) => String(scriptView(s, ui, { id: 'cnt_1' }));
  assert.match(view(state()), /data-al="open"/);
  for (const lineVoice of ['baked', 'own']) assert.doesNotMatch(view(state({ lineVoice })), /data-al=/);
  const many = Array.from({ length: 10 }, (_, i) => ({ ...DATA.lines[1], lineId: `l${i}`, n: i + 1 }));
  const full = view(state({ lines: many }));
  assert.doesNotMatch(full, /data-al="open"/);
  assert.match(textOf(full), /10 lines at most/);
});

test('a press on the button is an action', () => {
  assert.deepEqual(clickAction({ dataset: { al: 'open' } }), { type: 'addOpen' });
  assert.deepEqual(clickAction({ dataset: { al: 'yes' } }), { type: 'addYes' });
});

// ---- the controller, with a made-up world ----
function world({ approved = false, dirty = false, drafts = null, later = null, detail = {}, refusal = null } = {}) {
  let loads = 0;
  const calls = [];
  const note = (name, answer) => async (...args) => { calls.push([name, ...args]); return answer; };
  const versionId = state().versionId;
  const ctl = createScriptController({
    id: 'cnt_1', drafts, redraw: () => {}, go: () => {}, timers: { set: () => 0, clear: () => {} }, pollMs: 1, maxPolls: 1,
    // later: what a second read says, or a function that throws
    load: async () => {
      loads += 1;
      const now = loads > 1 && later ? (typeof later === 'function' ? later() : later) : { approved };
      return { looks: { ...DATA, canWrite: true, lineVoice: 'free' }, approved: now.approved, scheduled: false, video: null };
    },
    calls: {
      plan: note('plan', {}), runs: note('runs', []),
      files: note('files', [{ id: 'a_shot', kind: 'screenshot', original_name: 'page.png', url: '/files/uploads/a.png' }]),
      detail: note('detail', { version: { id: versionId, package: PACKAGE() }, ...detail }),
      savePackage: async (...args) => {
        calls.push(['savePackage', ...args]);
        if (refusal) throw Object.assign(new Error('The OK changed'), { status: 409, code: refusal });
        return { versionId: 'v2' };
      },
      draft: note('draft', { dirty, stale: false, rev: 1 }),
      draftReset: note('draftReset', {}),
    },
  });
  return { ctl, calls, versionId, sent: () => calls.filter((c) => c[0] === 'savePackage') };
}
const filled = async (w) => {
  await w.ctl.reload();
  await w.ctl.addOpen();
  w.ctl.addType('words', 'Look at this page.');
  w.ctl.addChoose('file', 'a_shot');
};

test('nothing is sent while he fills it in; one press sends the script once, with his note', async () => {
  const w = world();
  await filled(w);
  w.ctl.addType('note', 'Show the page');
  assert.equal(w.sent().length, 0);
  await w.ctl.addSave();
  assert.equal(w.sent().length, 1);
  const [, id, pkg, versionId, said] = w.sent()[0];
  assert.deepEqual([id, versionId, said, pkg.scenes.length], ['cnt_1', w.versionId, 'Show the page', 5]);
  assert.equal(w.ctl.ui.addLine, null);
  assert.match(w.ctl.ui.addMessage, /line is added/);
});

test('with his OK the question comes first; keeping it sends nothing', async () => {
  const w = world({ approved: true });
  await filled(w);
  await w.ctl.addSave();
  assert.equal(w.ctl.ui.addLine.ask, true);
  w.ctl.addKeep();
  assert.equal(w.sent().length, 0);
  await w.ctl.addSave(true);
  assert.equal(w.sent().length, 1);
});

test('changes on Edit that are not saved stop it, and his words stay', async () => {
  const w = world({ dirty: true });
  await filled(w);
  await w.ctl.addSave();
  assert.equal(w.sent().length, 0);
  assert.ok(w.ctl.ui.addLine.error);
  assert.equal(w.ctl.ui.addLine.words, 'Look at this page.');
});

/** A storage that only lives in this test. */
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };

test('his words and note come back after he left to add a file; keeping the script or adding the line drops them', async () => {
  const drafts = createDrafts({ storage: memory() });
  const reopened = async () => {
    const w = world({ drafts });
    await w.ctl.reload();
    await w.ctl.addOpen();
    return w;
  };
  const first = world({ drafts });
  await filled(first);
  first.ctl.addType('note', 'Show the page');
  const back = await reopened(); // the link left the screen: nothing was closed
  assert.deepEqual([back.ctl.ui.addLine.words, back.ctl.ui.addLine.note], ['Look at this page.', 'Show the page']);
  back.ctl.addClose();
  assert.equal((await reopened()).ctl.ui.addLine.words, '');
  const second = world({ drafts });
  await filled(second);
  await second.ctl.addSave();
  assert.equal((await reopened()).ctl.ui.addLine.words, '');
});

test('an OK given elsewhere while Script stood open: he is asked before the line is added', async () => {
  const w = world({ later: { approved: true } });
  await filled(w);
  await w.ctl.addSave();
  assert.equal(w.sent().length, 0);
  assert.equal(w.ctl.ui.addLine.ask, true);
});

test('when the video cannot be read again the line is not sent, and his words stay', async () => {
  const w = world({ later: () => { throw new Error('The laptop did not answer'); } });
  await filled(w);
  await w.ctl.addSave();
  assert.equal(w.sent().length, 0);
  assert.match(w.ctl.ui.addLine.error, /Nothing was sent/);
  assert.equal(w.ctl.ui.addLine.words, 'Look at this page.');
});

test('the line says which OK and posts he knows of; a change there asks him', async () => {
  const plain = world();
  await filled(plain);
  await plain.ctl.addSave();
  assert.deepEqual(plain.sent()[0][5], { approvalId: null, waitingPostIds: [] });

  const waiting = world({ detail: { approvals: [{ id: 'apr_1', decision: 'approved', revoked_at: null }], posts: [{ id: 'pst_1', state: 'pending' }] } });
  await filled(waiting);
  await waiting.ctl.addSave();
  assert.equal(waiting.sent().length, 0);
  assert.equal(waiting.ctl.ui.addLine.ask, true);
  await waiting.ctl.addSave(true);
  assert.deepEqual(waiting.sent()[0][5], { approvalId: 'apr_1', waitingPostIds: ['pst_1'] });

  const raced = world({ refusal: 'approval_changed' });
  await filled(raced);
  await raced.ctl.addSave();
  assert.equal(raced.ctl.ui.addLine.ask, true);
  assert.equal(raced.ctl.ui.addLine.error, '');
});

test('a video that is posted or being posted takes no new line, and says why', async () => {
  for (const itemState of ['uploading', 'published']) {
    const w = world({ detail: { item: { state: itemState } } });
    await w.ctl.reload();
    await w.ctl.addOpen();
    assert.equal(w.ctl.ui.addLine.phase, 'closed');
    assert.match(textOf(scriptView(state(), { addLine: w.ctl.ui.addLine }, { id: 'cnt_1' })), /posted or being posted/);
    await w.ctl.addSave();
    assert.equal(w.sent().length, 0);
  }
});
