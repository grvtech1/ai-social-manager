// An imported design: why it is fixed, one press for a copy he can change, its checks once more, and Approve that waits while the checks are not done.
import test from 'node:test';
import assert from 'node:assert/strict';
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
  const open = String(importedView(post({ generation: { import: { problems: ['<b>one</b>', '2', '3', '4', '5', '6'] } } })));
  assert.ok(open.includes('data-imp="check"'));
  assert.ok(!open.includes('<b>one'));
  assert.ok(open.includes('and 1 more'));
  assert.match(String(importedView(post({ checking: true }))), /data-imp="check" data-focus="imp-check" disabled/);
});

test('Approve waits for the checks, and the page asks again while they run', () => {
  const d = post();
  assert.equal(decide(d, pictureModel(d)).main.disabled, true);
  assert.equal(decide(d, pictureModel(d)).main.reason, M.blocked);
  assert.equal(pollMs(post({ checking: true })), 3000);
  assert.equal(pollMs(post()), null);
});
