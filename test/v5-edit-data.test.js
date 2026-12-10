// App v5 P1C (PR C4): the Edit screen's state from the API answers (public/v5/features/edit/edit.data.js). Pure and
// immutable: which state the screen is in (no take, waiting, not lines, ready), the draft, the take, the pause rules,
// approval and scheduled posts, the render block, whether the AI pass runs on open, the captions choice and the chips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenState, withDraft, applyStep, readiness, captionChoice } from '../public/v5/features/edit/edit.data.js';
import { platformRows } from '../public/v5/features/post/post.model.js';
import { PKG, TAKE, TAKE_ID, WORDS, deepFreeze } from './v5-edit-fixture.js';

const LINES_VERSION = { id: 'ver_2', created_by: 'system', change_note: 'Lines from your recording' };
const freshPkg = deepFreeze({ ...PKG, takePlan: { engine: 'lines', lines: PKG.takePlan.lines }, editSettings: {} });

function answers({ rev = 2, pkg = freshPkg, versionPkg = pkg, words = WORDS, takes = [{ id: TAKE_ID, url: TAKE.url, seconds: 12 }], history = [], dirty = false, stale = false, reason = 'Your edit is ready', versions = [LINES_VERSION], approvals = [], posts = [], preflight = { checks: [] } } = {}) {
  return deepFreeze({
    detail: { item: { id: 'cnt_1', title: 'My <recording>', language: 'hinglish', state_reason: reason, current_version_id: 'ver_2', targetPlatforms: ['instagram', 'youtube'] }, version: { id: 'ver_2', package: versionPkg }, versions, approvals, posts, render: null, urls: {} },
    accounts: { instagram: { status: 'connected' }, youtube: { status: 'connected' } },
    settings: { publishing: { platforms: ['instagram', 'youtube', 'facebook'] } },
    posts: [],
    editor: { rev, baseVersionId: 'ver_2', project: { package: pkg }, canUndo: history.length > 0, canRedo: false, dirty, stale, history, takes: takes.length ? [{ id: TAKE_ID, name: 'rec.mp4', seconds: 12, clock: 'file', words }] : [] },
    takes: { takes, pauses: { face: 1.4, broll: 1 }, speed: 1 },
    preflight,
  });
}

test('ready: the draft, the main take with its words and URL, the pause rules at his scale, the title', () => {
  const s = screenState(answers());
  assert.equal(s.mode, 'ready');
  assert.equal(s.id, 'cnt_1');
  assert.equal(s.title, 'My <recording>');
  assert.equal(s.lang, 'hi-Latn');
  assert.deepEqual([s.draft.rev, s.draft.dirty, s.draft.stale], [2, false, false]);
  assert.equal(s.take.id, TAKE_ID);
  assert.equal(s.take.url, TAKE.url);
  assert.equal(s.take.seconds, 12);
  assert.equal(s.take.words.length, WORDS.length);
  assert.ok(Math.abs(s.rules.long - 1.12) < 1e-9, 'pause scale 1.4');
  assert.equal(s.recording, true);
  assert.ok(Object.isFrozen(s));
});

test('the states: no take, waiting for words (with the server reason), not split into lines', () => {
  assert.equal(screenState(answers({ takes: [] })).mode, 'noTake');
  const waiting = screenState(answers({ words: [], reason: 'Turn on Kaggle in Setup to transcribe your recording.' }));
  assert.equal(waiting.mode, 'waiting');
  assert.equal(waiting.reason, 'Turn on Kaggle in Setup to transcribe your recording.');
  const noLines = deepFreeze({ ...freshPkg, takePlan: { engine: 'points', points: [] } });
  assert.equal(screenState(answers({ pkg: noLines })).mode, 'waiting', 'a recording without lines yet is still being made');
  const script = deepFreeze({ ...noLines, generation: { method: 'ai', provider: 'openai' } });
  assert.equal(screenState(answers({ pkg: script })).mode, 'notLines');
});

test('a stale draft (made on an older version) opens on the current version, so the list and the screen agree and Reset is offered', () => {
  // cnt_0mvxn1o7lf800c70017: the draft was made on the first script version (no lines); the current version is split into lines.
  const ai = { method: 'ai', provider: 'openrouter' };
  const oldPkg = deepFreeze({ ...freshPkg, generation: ai, takePlan: undefined });
  const current = deepFreeze({ ...freshPkg, generation: ai });
  const s = screenState(answers({ pkg: oldPkg, versionPkg: current, stale: true }));
  assert.equal(s.mode, 'ready', 'not the dead-end "not split into sentences" page');
  assert.equal(s.draft.stale, true, 'the older-version band with Reset shows');
  assert.equal(s.pkg, current);
  assert.equal(s.aiCanRun, false);
  assert.equal(screenState(answers({ pkg: oldPkg, versionPkg: current, stale: false })).mode, 'notLines', 'a current draft is still read as it is');
  assert.equal(screenState(answers({ pkg: oldPkg, versionPkg: oldPkg, stale: true })).mode, 'notLines', 'the current version is not lines either');
  // The stale draft's own history, dirty flag and undo steps are not the current version's: none of it shows.
  const old = screenState(answers({ pkg: oldPkg, versionPkg: current, stale: true, dirty: true, rev: 4, history: [{ by: 'ai', why: 'x', applied: true, kind: 'ai-pass' }, { by: 'owner', applied: true }] }));
  assert.deepEqual([old.aiApplied, old.aiAny, old.draft.history.length, old.draft.dirty, old.draft.canUndo, old.draft.canRedo], [false, false, 0, false, false, false]);
  assert.deepEqual([old.draft.rev, old.draft.stale], [4, true], 'Reset still needs the rev');
  assert.equal(screenState(answers({ rev: 4, history: [{ by: 'ai', why: 'x', applied: true, kind: 'ai-pass' }] })).aiApplied, true, 'a current draft keeps its history');
});

test('a video with lines on two takes shows the main take (most kept lines) and its lines only; nothing breaks', () => {
  const other = 'ast_other';
  const moved = freshPkg.takePlan.lines.slice(0, 1).map((l) => ({ ...l, id: 'lo1', takeId: other }));
  const two = deepFreeze({ ...freshPkg, takePlan: { ...freshPkg.takePlan, lines: [...freshPkg.takePlan.lines, ...moved] } });
  const s = screenState(answers({ pkg: two }));
  assert.equal(s.mode, 'ready');
  assert.equal(s.take.id, TAKE_ID, 'the take with the most kept lines');
  assert.equal(s.pkg.takePlan.lines.filter((l) => l.takeId === other).length, 1, 'the other take lines stay in the plan');
});

test('autoRun: the AI first pass runs on open only on the fresh lines version with a never-written draft (rev 0)', () => {
  assert.equal(screenState(answers({ rev: 0 })).autoRun, true);
  assert.equal(screenState(answers({ rev: 0, history: [{ by: 'owner', why: '', applied: true }] })).autoRun, false, 'he already edited');
  assert.equal(screenState(answers({ rev: 0, dirty: true })).autoRun, false);
  assert.equal(screenState(answers({ rev: 0, pkg: PKG })).autoRun, false, 'cuts or inserts exist already');
  assert.equal(screenState(answers({ rev: 0, versions: [{ id: 'ver_2', created_by: 'owner', change_note: 'Editor draft applied' }] })).autoRun, false, 'his own applied edit');
  assert.equal(screenState(answers({ rev: 0, words: [] })).autoRun, false, 'not ready');
});

test('after a Reset (empty history, rev moved on) the AI pass does not run again on open; "Run AI edit" is offered instead', () => {
  const afterReset = screenState(answers({ rev: 3 }));
  assert.equal(afterReset.autoRun, false, 'his Reset is not undone by a new AI pass');
  assert.equal(afterReset.aiCanRun, true);
  assert.equal(screenState(answers({ rev: 3, dirty: true })).aiCanRun, false, 'the server runs the pass only on a clean draft');
  assert.equal(screenState(answers({ rev: 3, stale: true })).aiCanRun, false);
  assert.equal(screenState(answers({ rev: 3, pkg: PKG })).aiCanRun, false, 'cuts or inserts exist already');
  assert.equal(screenState(answers({ rev: 3, history: [{ by: 'ai', why: 'x', applied: true, kind: 'ai-pass' }] })).aiCanRun, false, 'the AI edit is in');
  const script = deepFreeze({ ...freshPkg, generation: { method: 'ai', provider: 'openai' } });
  assert.equal(screenState(answers({ rev: 3, pkg: script })).aiCanRun, false, 'only a video from his recording');
});

test('"Run AI edit" only when a sentence is kept and the take has words (the server says "no lines yet" otherwise)', () => {
  const allDropped = deepFreeze({ ...freshPkg, takePlan: { ...freshPkg.takePlan, lines: freshPkg.takePlan.lines.map((l) => ({ ...l, status: 'dropped' })) } });
  const s = screenState(answers({ rev: 3, pkg: allDropped }));
  assert.equal(s.mode, 'ready', 'the edit still opens');
  assert.equal(s.aiCanRun, false);
  assert.equal(s.autoRun, false);
  const noTakeId = deepFreeze({ ...freshPkg, takePlan: { ...freshPkg.takePlan, lines: [...freshPkg.takePlan.lines.map((l) => ({ ...l, status: 'dropped' })), { ...freshPkg.takePlan.lines[0], id: 'lx', takeId: null }] } });
  assert.equal(screenState(answers({ rev: 3, pkg: noTakeId })).aiCanRun, false, 'a kept line needs its take');
  assert.equal(screenState(answers({ rev: 3 })).aiCanRun, true);
});

test('aiApplied / aiAny from the history kinds; a later "ai-undo" took it back; editExists from the server reason', () => {
  const ai = { by: 'ai', kind: 'ai-pass', why: 'AI first pass', applied: true };
  assert.equal(screenState(answers({ history: [ai] })).aiApplied, true);
  const undone = screenState(answers({ history: [{ ...ai, applied: false }] }));
  assert.deepEqual([undone.aiApplied, undone.aiAny], [false, true]);
  const inverse = screenState(answers({ history: [ai, { by: 'owner', applied: true }, { by: 'owner', kind: 'ai-undo', applied: true }] }));
  assert.deepEqual([inverse.aiApplied, inverse.aiAny], [false, true], 'taken back by its inverse');
  const redoable = screenState(answers({ history: [ai, { by: 'owner', kind: 'ai-undo', applied: false }] }));
  assert.equal(redoable.aiApplied, true, 'the inverse was undone: the AI edit is back');
  assert.equal(screenState(answers({ history: [{ by: 'ai', why: 'AI first pass', applied: true }] })).aiApplied, false, 'no kind: not the pass');
  assert.equal(screenState(answers({ reason: 'Your edit already exists, so your lines were not made again.' })).editExists, true);
  assert.equal(screenState(answers()).editExists, false);
});

test('approved and scheduled; the render block from the preflight disk check', () => {
  const now = new Date().toISOString();
  const approvals = [{ id: 'apr_1', decision: 'approved', revoked_at: null, version_id: 'ver_2', render_id: null, created_at: now }];
  assert.equal(screenState(answers()).approved, false);
  assert.equal(screenState(answers({ approvals })).approved, true);
  assert.equal(screenState(answers({ posts: [{ id: 'p1', state: 'scheduled', platform: 'youtube', version_id: 'ver_2' }] })).scheduled, true);
  assert.equal(screenState(answers({ posts: [{ id: 'p1', state: 'published', platform: 'youtube' }] })).scheduled, false);
  const blocked = screenState(answers({ preflight: { checks: [{ id: 'disk', level: 'block', message: 'Only 1.9 GB free on C:.' }] } }));
  assert.equal(blocked.renderBlock, 'Only 1.9 GB free on C:.');
  assert.equal(screenState(answers({ preflight: null })).renderBlock, '');
});

test('applyStep: a changed draft on an approved or scheduled video asks first; otherwise it goes', () => {
  assert.equal(applyStep({ dirty: true, approved: true, scheduled: false, confirmed: false }), 'warn');
  assert.equal(applyStep({ dirty: true, approved: false, scheduled: true, confirmed: false }), 'warn');
  assert.equal(applyStep({ dirty: true, approved: true, scheduled: true, confirmed: true }), 'go');
  assert.equal(applyStep({ dirty: false, approved: true, scheduled: true, confirmed: false }), 'go', 'nothing changed: nothing is revoked');
  assert.equal(applyStep({ dirty: true, approved: false, scheduled: false, confirmed: false }), 'go');
});

test('withDraft: a new state with the draft and package of a command answer (the takes stay)', () => {
  const s = screenState(answers());
  const next = withDraft(s, { rev: 3, project: { package: PKG }, dirty: true, stale: false, canUndo: true, canRedo: false, history: [{ by: 'owner', applied: true }] });
  assert.equal(next.draft.rev, 3);
  assert.equal(next.pkg, PKG);
  assert.equal(next.take.words.length, WORDS.length);
  assert.equal(s.draft.rev, 2, 'the old state is unchanged');
});

test('captionChoice: Clean = no highlight, Bold yellow = the highlighter; any other style is neither', () => {
  assert.equal(captionChoice({ editSettings: { captions: { highlightStyle: 'none' } } }), 'clean');
  assert.equal(captionChoice({ editSettings: { captions: { highlightStyle: 'highlighter' } } }), 'bold');
  assert.equal(captionChoice({}), '');
});

test('readiness: the ready platforms in one chip, each blocked one as "needs a fix"; switched-off ones are left out', () => {
  const rows = platformRows({ targets: ['instagram', 'youtube'], enabled: ['instagram', 'youtube', 'facebook'], accounts: { instagram: { status: 'connected' }, youtube: { status: 'connected' } }, media: { durationS: 54 } });
  assert.deepEqual(readiness(rows), { ready: 'Instagram and YouTube ready', fixes: [{ text: 'Facebook needs a fix', why: rows[2].reason }] });
  const off = platformRows({ targets: ['youtube'], enabled: ['youtube'], accounts: { youtube: { status: 'connected' } }, media: {} });
  assert.deepEqual(readiness(off), { ready: 'YouTube ready', fixes: [] });
});
