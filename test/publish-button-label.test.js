// The Publish dialog's button said "Schedule" even with "Publish now" ticked (5 Nov 2026), and the toast said "Publishing
// scheduled" for a post that goes out at once. The words now follow the tick.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { publishButtonText, publishDoneText } from '../public/js/publish-spacing.js';

test('the button says Publish now when "Publish now" is ticked, Schedule otherwise', () => {
  assert.equal(publishButtonText(true), 'Publish now');
  assert.equal(publishButtonText(false), 'Schedule');
});

test('the done message says Publishing started for "now", Publishing scheduled otherwise', () => {
  assert.equal(publishDoneText(true), 'Publishing started');
  assert.equal(publishDoneText(false), 'Publishing scheduled');
});

test('anything that is not exactly true counts as "not now" (an unticked box is false, a missing one is undefined)', () => {
  for (const v of [false, undefined, null, 0, '']) {
    assert.equal(publishButtonText(v), 'Schedule');
    assert.equal(publishDoneText(v), 'Publishing scheduled');
  }
});

test('the Publish dialog uses the helpers: the tick changes the button and greys out date and time; the toast follows the tick', () => {
  const src = readFileSync(new URL('../public/js/views/studio.js', import.meta.url), 'utf8');
  const start = src.indexOf("modal('Publish approved version'");
  const end = src.indexOf('function openManual', start);
  assert.ok(start > 0 && end > start, 'found the Publish dialog');
  const dialog = src.slice(start, end);
  assert.match(src, /import \{[^}]*publishButtonText[^}]*publishDoneText[^}]*\} from '\.\.\/publish-spacing\.js'/, 'the helpers are imported');
  assert.match(dialog, /publishButtonText\(/, 'the button text comes from the helper');
  assert.match(dialog, /\.disabled\s*=/, 'date and time are disabled while "Publish now" is ticked');
  assert.match(dialog, /publishDoneText\(/, 'the toast text comes from the helper');
  assert.ok(!/'Publishing scheduled'/.test(dialog), 'the dialog no longer hard-codes the scheduled toast');
});
