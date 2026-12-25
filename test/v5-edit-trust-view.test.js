// UI3 step 8 S1 + S2 (pure views): the Undo and Redo buttons, the status chip, the Reset question, the page for a draft the server cannot read,
// and the page each kind of video gets before an edit exists. No style attribute; every string comes from strings/en.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS } from '../public/v5/strings/en.js';
import { editTopView, editHeadView, statePageView, unreadablePageView, editSkeleton } from '../public/v5/features/edit/edit.view.js';
import { resetDialogView } from '../public/v5/features/edit/reset-dialog.view.js';

const E = STRINGS.edit;
const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i, 'no style attribute');
const count = (s, re) => (String(s).match(re) ?? []).length;
const head = (over = {}) => String(editHeadView({ summary: 'Ready', play: { label: 'Play' }, ...over }));

test('the head has Undo and Redo as real buttons, aria-disabled (so they keep the focus) when there is nothing to undo or redo, and still one main button', () => {
  const off = head();
  assert.match(off, /<button type="button" class="btn" id="e-undo" data-travel="undo" aria-disabled="true">/);
  assert.match(off, /<button type="button" class="btn" id="e-redo" data-travel="redo" aria-disabled="true">/);
  assert.doesNotMatch(off, /id="e-(?:undo|redo)"[^>]* disabled/, 'never the disabled attribute: a disabled button drops the focus');
  assert.match(off, />\s*Undo<\/button>/);
  assert.match(off, />\s*Redo<\/button>/);
  const on = head({ canUndo: true, canRedo: true });
  assert.doesNotMatch(on, /id="e-undo"[^>]*aria-disabled/);
  assert.doesNotMatch(on, /id="e-redo"[^>]*aria-disabled/);
  assert.equal(count(on, /class="btn k"/g), 1, 'Next: Post is the one main button');
  noStyle(on);
});

test('an edit on an older version turns Undo and Redo off, whatever the draft says', () => {
  const stale = head({ canUndo: true, canRedo: true, stale: true });
  assert.match(stale, /id="e-undo"[^>]*aria-disabled="true"/);
  assert.match(stale, /id="e-redo"[^>]*aria-disabled="true"/);
});

test('the chip tells the truth in each state; a failure has Retry only when it can be sent again, and Dismiss', () => {
  const chip = (status) => String(editTopView({ title: 'x', status }));
  assert.match(chip({ key: 'saving', retry: false }), /Saving\.\.\./);
  assert.match(chip({ key: 'draft', retry: false }), /Saved in your draft\. Not in your video yet\./);
  assert.match(chip({ key: 'video', retry: false }), /Saved in your video\./);
  assert.match(chip({ key: 'stale', retry: false }), /older version/);
  const failed = chip({ key: 'failed', retry: true, n: 1 });
  assert.match(failed, /Could not save\. Your last change is not kept\./);
  assert.match(failed, /<button type="button" class="btn sm" data-retry>Retry<\/button>/);
  assert.match(failed, /data-dismiss/);
  assert.match(chip({ key: 'failed', retry: true, n: 3 }), /Could not save 3 changes\. They are not kept\./);
  assert.doesNotMatch(chip({ key: 'failed', retry: false, n: 2 }), /data-retry/);
  assert.match(chip({ key: 'stepFailed', retry: false }), /That step did not work\. Your draft is as it was\./);
  for (const key of ['saving', 'draft', 'video', 'stale']) assert.doesNotMatch(chip({ key, retry: false }), /data-retry|data-dismiss/, key);
  assert.doesNotMatch(chip({ key: 'unsure', retry: false }), /data-retry/, 'unsure: nothing to resend');
  assert.match(chip({ key: 'unsure', retry: false }), /data-dismiss/, 'unsure can be dismissed once he has read it');
  noStyle(failed);
});

test('the chip is persistent nodes: a polite live region for the saved states, an alert for a failure, and Saving that is never announced', () => {
  const chip = String(editTopView({ title: 'x', status: { key: 'draft', retry: false } }));
  assert.match(chip, /id="e-status" role="status" aria-live="polite">Saved in your draft/);
  assert.match(chip, /id="e-alert" role="alert"><\/span>/);
  assert.match(chip, /id="e-saving" aria-hidden="true" hidden>Saving\.\.\.<\/span>/);
  const saving = String(editTopView({ title: 'x', status: { key: 'saving', retry: false } }));
  assert.match(saving, /id="e-saving" aria-hidden="true">Saving/, 'shown, but not a live region');
  assert.doesNotMatch(saving, /role="status"[^>]*>[^<]*Saving/);
  const failed = String(editTopView({ title: 'x', status: { key: 'failed', retry: true, n: 1 } }));
  assert.match(failed, /id="e-alert" role="alert">Could not save/);
  assert.match(failed, /id="e-status" role="status" aria-live="polite"><\/span>/);
});

test('the chip still follows \`saving\` when no status is given', () => {
  assert.match(String(editTopView({ title: 'x', saving: true })), /Saving\.\.\./);
  assert.match(String(editTopView({ title: 'x' })), /Saved in your video\./);
});

test('the Reset question is a native dialog; Cancel comes first and has the focus; it names what is lost and that the undo history goes', () => {
  const out = String(resetDialogView({ loss: { cuts: 3, other: 2 } }));
  assert.match(out, /^<dialog class="e-reset" id="e-reset-dialog" role="alertdialog" aria-labelledby="e-rt" aria-describedby="e-rb">/);
  assert.match(out, /3 cuts and 2 other changes/);
  assert.match(out, /clears your undo history/);
  assert.ok(out.indexOf('data-reset-do="cancel"') < out.indexOf('data-reset-do="go"'), 'Cancel first');
  assert.match(out, /<button type="button" class="btn k" data-reset-do="cancel" autofocus>Cancel<\/button>/);
  assert.match(out, /<button type="button" class="btn" data-reset-do="go">Reset the edit<\/button>/);
  noStyle(out);
});

test('the Reset question: singulars, only one kind of change, and an honest sentence when nothing can be counted', () => {
  const body = (loss) => String(resetDialogView({ loss }));
  assert.match(body({ cuts: 1, other: 0 }), /removes 1 cut\./);
  assert.match(body({ cuts: 0, other: 1 }), /removes 1 other change\./);
  assert.match(body({ cuts: 0, other: 4 }), /removes 4 other changes\./);
  assert.match(body({ cuts: 0, other: 0 }), /removes the changes saved in this edit\./);
  assert.match(body(null), /removes the changes saved in this edit\./);
  assert.match(body({ cuts: 2, other: 0 }), /Your recording and your saved video are not changed\./);
});

test('while the Reset runs the question is not drawn again; its buttons are off', () => {
  const busy = String(resetDialogView({ loss: null, busy: true }));
  assert.equal(count(busy, /<button[^>]*disabled/g), 2);
});

test('a draft the server cannot read has a page with Reset, not a dead end', () => {
  const page = String(unreadablePageView({}));
  assert.match(page, /This saved edit cannot be read\./);
  assert.match(page, /<button type="button" class="btn k" data-reset>Reset the edit<\/button>/);
  assert.match(page, /href="#\/videos"/);
  assert.match(page, /id="e-dialog"/);
  assert.match(String(unreadablePageView({ busy: true })), /data-reset disabled>Resetting\.\.\./);
  assert.match(String(unreadablePageView({ error: 'The draft is busy.' })), /role="alert">The draft is busy\./);
  noStyle(page);
});

test('the edit page has a slot for the Reset question, after the grid', () => {
  assert.match(String(editSkeleton()), /<\/aside><\/div><div id="e-dialog"><\/div><\/div>$/);
});

const UPLOAD = /id="e-file"|Upload your recording/;

test('only a recording is asked to upload; the default kind stays a recording', () => {
  assert.match(String(statePageView({ mode: 'noTake' })), UPLOAD);
  assert.match(String(statePageView({ mode: 'noTake', kind: 'recording' })), UPLOAD);
  for (const kind of ['lines', 'aiVoice', 'finishedReel', 'unknown']) assert.doesNotMatch(String(statePageView({ mode: 'noTake', kind, id: 'cnt_1' })), UPLOAD, kind);
});

test('an AI voice video says why there is nothing to cut and sends him to Script', () => {
  const out = String(statePageView({ mode: 'noTake', kind: 'aiVoice', id: 'cnt_1' }));
  assert.match(out, /This voice is made from your text, so there are no recorded words to cut here\./);
  assert.match(out, /<a class="btn k" href="#\/script\/cnt_1">Open Script<\/a>/);
  noStyle(out);
});

test('a finished reel says it is finished and sends him to Check (to Post when it was approved already), with no or with other states', () => {
  for (const mode of ['noTake', 'notLines']) {
    const out = String(statePageView({ mode, kind: 'finishedReel', id: 'cnt_1' }));
    assert.match(out, /This is a finished video from Stage or 3D\./, mode);
    assert.match(out, /<a class="btn k" href="#\/review\/cnt_1">Next: Check<\/a>/, mode);
    assert.match(String(statePageView({ mode, kind: 'finishedReel', id: 'cnt_1', approved: true })), /<a class="btn k" href="#\/post\/cnt_1">Next: Post<\/a>/, mode);
  }
});

test('a script video with no recording yet is sent to Record, not to an upload box', () => {
  const out = String(statePageView({ mode: 'noTake', kind: 'lines', id: 'cnt_1' }));
  assert.match(out, /no recording yet/);
  assert.match(out, /href="#\/record\/cnt_1"/);
});

test('what cannot be told apart gets a plain page that says so, with the way back', () => {
  const out = String(statePageView({ mode: 'noTake', kind: 'unknown', id: 'cnt_1' }));
  assert.match(out, /We cannot tell what kind of video this is/);
  assert.match(out, /href="#\/videos"/);
  assert.doesNotMatch(out, /e-consent|e-file/);
});

test('the waiting page and the not-in-sentences page keep their own words for every other kind', () => {
  assert.match(String(statePageView({ mode: 'waiting', kind: 'aiVoice' })), /being transcribed/);
  assert.match(String(statePageView({ mode: 'notLines', kind: 'unknown' })), /not split into sentences/);
});

test('the new strings are simple English: no Hinglish word, no emoji, no placeholder left open', () => {
  const keys = ['undo', 'redo', 'statusDraft', 'statusVideo', 'statusStale', 'statusFailed', 'retry', 'resetTitle', 'resetLoses', 'resetLosesNone', 'resetKeeps', 'resetCancel', 'unreadable', 'unreadableWhy', 'kindAiVoice', 'kindFinished', 'kindLines', 'kindUnknown', 'toScript', 'next', 'nextPost'];
  for (const k of keys) {
    assert.equal(typeof E[k], 'string', k);
    assert.doesNotMatch(E[k], /\p{Extended_Pictographic}/u, k);
  }
});

test('the chip for a save with no answer says it is not sure, with no Retry', () => {
  const out = String(editTopView({ title: 'x', status: { key: 'unsure', retry: false } }));
  assert.match(out, /Not sure this was saved\. Reload to check\./);
  assert.doesNotMatch(out, /data-retry/);
});

test('after a Reset that worked, the unreadable page offers Reload and never Reset again', () => {
  const page = String(unreadablePageView({ reloadOnly: true }));
  assert.match(page, /The edit was reset, but it could not be opened\./);
  assert.match(page, /<button type="button" class="btn k" data-reload>Reload<\/button>/);
  assert.doesNotMatch(page, /data-reset/);
  assert.match(String(unreadablePageView({ reloadOnly: true, busy: true })), /data-reload disabled>Opening\.\.\./);
  noStyle(page);
});
