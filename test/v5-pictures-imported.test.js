// An imported design: why it is fixed, one press for a copy he can change, its checks once more, and Approve that waits while the checks are not done.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { problemWords } from '../public/v5/features/pictures/imported.model.js';
import { createImported, importedView } from '../public/v5/features/pictures/imported.js';
import { decide } from '../public/v5/features/pictures/picture.decide.model.js';
import { pictureModel, pollMs } from '../public/v5/features/pictures/picture.model.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const M = MORE.imported;
const lost = () => Object.assign(new Error('no reply'), { status: 0, code: 'offline' });
const post = (extra = {}) => ({ id: 'ip_a', title: 'Made up', state: 'review', importStatus: 'saved_unchecked', importChecks: 'failed', checking: false, spec: { slides: [{ type: 'cover' }] }, slideFiles: [{ type: 'cover', jpg: '/files/media/p/1.jpg' }], ...extra });

function rig({ copy = 'ip_copy', checks = null } = {}) {
  const seen = [];
  const flow = createImported({
    calls: {
      copyToTemplate: async () => { seen.push('copy'); if (copy instanceof Error) throw copy; return copy; },
      runChecks: async () => { seen.push('check'); if (checks) throw checks; },
    },
    reload: async () => { seen.push('read'); },
    go: (id) => seen.push(`go ${id}`),
  });
  return { flow, seen };
}

test('one press makes one copy and opens it; a lost reply says it may be pressed again', async () => {
  const { flow, seen } = rig();
  await Promise.all([flow.copy(), flow.copy()]);
  assert.deepEqual(seen, ['copy', 'go ip_copy']);
  const missed = rig({ copy: lost() });
  await missed.flow.copy();
  assert.equal(missed.flow.state().say, M.copyUnsure);
  assert.equal(missed.flow.state().busy, '');
  const refused = rig({ copy: Object.assign(new Error('No text to edit'), { status: 409 }) });
  await refused.flow.copy();
  assert.match(refused.flow.state().say, /No text to edit/);
});

test('the checks run again and the post is read again; a refusal is said', async () => {
  const { flow, seen } = rig();
  await flow.check();
  assert.deepEqual(seen, ['check', 'read']);
  const refused = rig({ checks: Object.assign(new Error('The checks are already running'), { status: 409 }) });
  await refused.flow.check();
  assert.match(refused.flow.state().say, /already running/);
});

test('the view: a checked design has only the copy; an unchecked one says what is wrong, escaped, and offers the checks', () => {
  const checked = String(importedView(post({ importStatus: 'verified', importChecks: 'passed' })));
  assert.ok(checked.includes('data-imp="copy"'));
  assert.ok(!checked.includes('data-imp="check"'));
  const open = String(importedView(post({ generation: { import: { problems: ['Picture @<b>one</b>: the photo is missing or changed after it was saved.', '2', '3', '4', '5', '6'] } } })));
  assert.ok(open.includes('&lt;b&gt;one'), 'escaped, not dropped');
  assert.ok(open.includes('data-imp="check"'));
  assert.ok(!open.includes('<b>one'));
  assert.ok(open.includes('and 1 more'));
  assert.match(String(importedView(post({ checking: true }))), /data-imp="check" data-focus="imp-check" disabled/);
});

test('Approve waits for the checks, and the page asks again while they run', () => {
  const d = post();
  assert.equal(decide(d, pictureModel(d)).main.disabled, true);
  assert.equal(decide(d, pictureModel(d)).main.reason, M.blockedFailed);
  assert.equal(pollMs(post({ checking: true })), 3000);
  assert.equal(pollMs(post()), null);
});

const SERVER_SAYS = Object.freeze([
  ['The saved slides are missing (2 of 3).', 'Only 2 of 3 saved slides are there.'],
  ['Slide 2: the picture is missing or changed after it was saved.', 'Slide 2: its saved picture is gone or changed.'],
  ['Picture @chart: the photo is missing or changed after it was saved.', 'The photo “chart” is gone or changed.'],
]);

test('a failed check is said in plain sentences with what to do, never in the server’s words', () => {
  // the three sentences are the server's own (src/imageposts/import-save.js savedProblems)
  const source = fs.readFileSync(new URL('../src/imageposts/import-save.js', import.meta.url), 'utf8');
  for (const part of ['The saved slides are missing (', ': the picture is missing or changed after it was saved.', ': the photo is missing or changed after it was saved.']) assert.ok(source.includes(part), part);
  for (const [server, plain] of SERVER_SAYS) {
    assert.equal(problemWords(server), plain);
    const view = String(importedView(post({ generation: { import: { problems: [server] } } })));
    assert.ok(view.includes(plain), plain);
    assert.ok(!view.includes(server));
  }
  assert.equal(problemWords('My own note'), null);
  assert.ok(String(importedView(post({ generation: { import: { problems: ['Something new'] } } }))).includes(M.problem.other));
  assert.match(M.failed, /Make a copy.*import it again/);
});

test('under the post the same trouble is not said twice, and Approve says what to do when the check failed', () => {
  const failed = post({ lastError: SERVER_SAYS[1][0] });
  assert.equal(pictureModel(failed).why, null, 'it is listed with the design');
  assert.equal(pictureModel(post({ importStatus: 'verified', importChecks: 'passed', lastError: SERVER_SAYS[1][0] })).why, SERVER_SAYS[1][1]);
  assert.equal(pictureModel(post({ lastError: 'A note of another kind' })).why, 'A note of another kind');
  assert.equal(decide(failed, pictureModel(failed)).main.reason, M.blockedFailed);
  const pending = post({ importChecks: 'pending' });
  assert.equal(decide(pending, pictureModel(pending)).main.reason, M.blocked);
});
