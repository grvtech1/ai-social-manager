// Captions on the real Edit route (stand-in page and server, test/v5-edit-route-kit.js): fixing a word on screen, taking it back, hiding it, the look, one panel at
// a time; a double press, a draft of an older version, a refused and a lost answer never lose or repeat what he typed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leaveGuard } from '../public/v2/core/leave-guard.js';
import { CS } from '../public/v5/strings/en.capsound.js';
import { TAKE_ID, fakeVideo, open, place, WORDS } from './v5-edit-route-kit.js';

const commands = (p) => p.writes.filter((w) => w.path.endsWith('/command')).map((w) => w.body.command);
const lines = (p) => p.truth().editSettings?.captions?.lines ?? [];
const soon = (ms = 100) => new Promise((done) => { setTimeout(done, ms); });
/** He opens sentence k and types in its "On screen" field. */
async function type(p, text, { k = 0, id = 'hook:1' } = {}) {
  await p.click({ capline: String(k) });
  const field = p.node('#e-cap-text');
  field.dataset = { capRow: id };
  field.value = text;
  await p.tell('input', field);
  return field;
}
/** Enter in the field. */
async function enter(p, field) {
  field.closest = (sel) => (sel === '#e-cap-text' ? field : null);
  return p.keyOn('Enter', field);
}

test('he presses the slip or the caption, types and presses Enter: one command, his words in the draft, the slip in his words; the field had the focus', async (t) => {
  const p = await open(t);
  const field = await type(p, 'Seeds need 3.5 L water to grow.');
  assert.match(p.shown('#e-doc'), /id="e-cap-text"[^>]*data-cap-row="hook:1">Seeds need water to grow\./);
  assert.equal(p.active(), '#e-cap-text');
  assert.equal(p.node('#e-cap-save').hidden, false, 'Save shows once he typed');
  assert.equal(p.writes.length, 0, 'typing alone saves nothing');
  assert.equal(await enter(p, field), true);
  assert.deepEqual(commands(p), [{ type: 'caption.line', lineId: 'hook:1', text: 'Seeds need 3.5 L water to grow.' }]);
  assert.match(p.shown('#e-doc'), /class="capslip is-mark" data-capline="0">[\s\S]*?On screen: 3\.5 L<\/button>/);
  assert.equal(p.node('#e-cap-save').hidden, true, 'nothing left to save');
});

test('Save pressed (the field is left and the button is pressed) sends one command, not two; leaving the field unchanged sends none', async (t) => {
  const p = await open(t);
  const field = await type(p, 'My words');
  p.hold();
  await p.tell('focusout', field);
  await p.click({ cs: 'save' });
  await p.release();
  assert.equal(commands(p).length, 1);
  await p.tell('focusout', field);
  assert.equal(commands(p).length, 1);
});

test('he types and presses another button: nothing is sent while his finger is down (an answer would draw the button away under it), then his words go first', async (t) => {
  const p = await open(t);
  const field = await type(p, 'My words');
  await p.press('pointerdown');
  await p.tell('focusout', field);
  assert.equal(p.writes.length, 0, 'the press is not over');
  await p.press('click');
  await p.click({ cs: 'hide' });
  await p.press('pointerup');
  assert.deepEqual(commands(p), [
    { type: 'caption.line', lineId: 'hook:1', text: 'My words' },
    { type: 'caption.line', lineId: 'hook:1', hide: true },
  ]);
});

test('a press that ends beside the button still saves what he typed, once', async (t) => {
  const p = await open(t);
  const field = await type(p, 'My words');
  await p.press('pointerdown');
  await p.tell('focusout', field);
  await p.press('pointerup');
  await new Promise((done) => { setTimeout(done, 5); });
  assert.equal(commands(p).length, 1);
  await p.press('click');
  assert.equal(commands(p).length, 1);
});

test('an answer that lands in the middle of a press draws nothing before the press is over: what is under his finger stays, and the press counts', async (t) => {
  const p = await open(t);
  p.hold();
  await enter(p, await type(p, 'My words'));
  const drawn = p.shown('#e-doc');
  await p.press('pointerdown');
  await p.release();
  assert.equal(p.shown('#e-doc'), drawn);
  await p.press('pointerup');
  await p.press('click');
  await soon();
  assert.match(p.shown('#e-doc'), /On screen: My words/);
  // a press whose end the page never hears (the button is let go outside the window) holds nothing for long
  await enter(p, await type(p, 'Other words'));
  await p.press('pointerdown');
  p.hold();
  await enter(p, await type(p, 'My words again'));
  await p.release();
  await soon(1700);
  assert.match(p.shown('#e-doc'), /On screen: My words again/);
});

test('he changes his mind while a save is on its way: the last thing he typed is what stays', async (t) => {
  const p = await open(t);
  const say = async (field, text) => { field.value = text; await p.tell('input', field); await p.tell('focusout', field); };
  p.hold();
  const field = await type(p, 'One');
  await p.tell('focusout', field);
  await say(field, 'Seeds need water to grow.');
  await p.release();
  assert.deepEqual(lines(p), [], 'back to the words that stood there');
  assert.equal(p.node('#e-cap-save').hidden, true);
  p.hold();
  for (const text of ['One', 'Two', 'One']) await say(field, text);
  await p.release();
  assert.equal(lines(p)[0].text, 'One');
});

test('what he typed is not lost when he goes: Back saves it first and asks nothing, closing the tab asks', async (t) => {
  const p = await open(t);
  await type(p, ' ');
  assert.equal(p.leave(), false, 'an empty field is nothing to save');
  await type(p, 'My words');
  assert.equal(p.leave(), true);
  assert.equal(await leaveGuard.get()({ from: 'a', to: 'b' }), true);
  assert.equal(lines(p)[0].text, 'My words');
  assert.equal(p.leave(), false);
});

test('a button that goes away hands the keyboard on to the field; a tap or a click does not (it would open the keyboard of a phone)', async (t) => {
  const p = await open(t);
  const press = async (id, cs, visible) => {
    p.node(id).matches = (sel) => sel === ':focus-visible' && visible;
    p.node(id).focus();
    await p.click({ cs });
    return p.active();
  };
  await type(p, 'My words');
  assert.equal(await press('#e-cap-save', 'save', false), '#e-cap-save');
  await type(p, 'Other words');
  assert.equal(await press('#e-cap-save', 'save', true), '#e-cap-text');
  assert.equal(await press('#e-cap-back', 'back', true), '#e-cap-text');
});

test('he empties the field and hides the caption: shown again, the saved words are there and nothing waits to be saved', async (t) => {
  const p = await open(t);
  await p.tell('focusout', await type(p, ''));
  await p.click({ cs: 'hide' });
  await p.click({ cs: 'hide' });
  assert.deepEqual(lines(p), []);
  assert.equal(p.node('#e-cap-save').hidden, true);
});

test('a level button that goes off at its limit gives the focus to the other button of its row', async (t) => {
  const p = await open(t);
  const [louder, quieter] = [Object.assign(place('louder'), { disabled: true, dataset: { mix: 'voice-up' } }), place('quieter')];
  const slot = p.node('#e-cs');
  slot.contains = (el) => el === louder;
  slot.querySelector = (sel) => (sel.includes('voice-up') ? louder : sel.includes('voice-down') ? quieter : sel === 'h2' ? place('the head') : sel === '.fxp' ? place('panel') : null);
  await p.click({ cs: 'open:sound' });
  louder.focus();
  await p.click({ mix: 'voice-up' });
  assert.equal(p.active(), 'quieter');
});

test('Put back takes the voice\'s words again; Hide caption and Show caption; a double press on Hide is one press', async (t) => {
  const p = await open(t);
  await enter(p, await type(p, 'My words'));
  await p.click({ cs: 'back' });
  assert.deepEqual(lines(p), []);
  p.hold();
  p.click({ cs: 'hide' });
  await p.click({ cs: 'hide' });
  await p.release();
  assert.equal(lines(p)[0].hide, true);
  assert.match(p.shown('#e-doc'), /No caption<\/button>/);
  await p.click({ cs: 'hide' });
  assert.deepEqual(lines(p), []);
});

test('a refused change keeps what he typed in the field and says why; pressing Save again saves it', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 422, { code: 'validation_failed', message: 'No.' });
  const field = await type(p, 'My words');
  await enter(p, field);
  assert.deepEqual(lines(p), []);
  assert.match(p.shown('#e-doc'), /role="alert"/);
  assert.equal(p.node('#e-cap-save').hidden, false, 'still to save');
  await p.click({ cs: 'save' });
  assert.equal(lines(p)[0].text, 'My words');
});

test('an answer that never came: nothing is sent twice, the screen shows what the server holds', async (t) => {
  const p = await open(t);
  p.refuseWrite(1, 0, null, { after: true });
  await enter(p, await type(p, 'My words'));
  assert.equal(commands(p).length, 1);
  assert.match(p.shown('#e-doc'), /capslip is-mark/, 'read again: it was saved');
});

test('an empty field saves nothing and says what to do; Escape puts the saved words back first and closes the dock after', async (t) => {
  const p = await open(t);
  const field = await type(p, '  ');
  await enter(p, field);
  assert.equal(commands(p).length, 0);
  assert.match(p.text('#e-cap-help'), /press Hide caption/);
  assert.equal(await p.keyOn('Escape', field), true);
  assert.equal(field.value, 'Seeds need water to grow.');
  assert.match(p.shown('#e-doc'), /class="edock"/);
  await p.keyOn('Escape', field);
  assert.doesNotMatch(p.shown('#e-doc'), /class="edock"/);
});

test('what he typed and did not save is saved before Undo and before Next', async (t) => {
  const p = await open(t);
  await type(p, 'My words');
  await p.click({}, { id: 'e-next' });
  assert.deepEqual(p.writes.map((w) => w.path.split('/').at(-1)), ['command', 'apply']);
});

test('a still player shows the caption that comes next, to be read and pressed; while it plays only what the video shows then', async (t) => {
  const video = fakeVideo();
  const { end } = WORDS.at(-1); // a second and a half of the video come after his last word
  const plan = ({ rev }) => ({ rev, seconds: end + 1.5, pace: 1, lines: [], pieces: [{ takeId: TAKE_ID, in: 0, out: end + 1.5, at: 0, rate: 1 }], takes: [{ id: TAKE_ID, starts: WORDS.map((w) => w.start), ends: WORDS.map((w) => w.end) }] });
  const p = await open(t, { video, plan });
  video.currentTime = end + 1;
  video.emit('seeked');
  assert.match(p.shown('#e-cap'), /data-capline="\d+"/);
  video.play();
  assert.equal(p.shown('#e-cap'), '');
  video.pause();
  assert.match(p.shown('#e-cap'), /data-capline="\d+"/);
});

test('a draft made on an older version: no field, no slip press writes', async (t) => {
  const p = await open(t, { stale: true });
  await p.click({ capline: '0' });
  assert.doesNotMatch(p.shown('#e-doc'), /<textarea/);
  await p.click({ cs: 'open:captions' });
  await p.click({ cs: 'size:big' });
  await p.click({ cap: 'bold' });
  assert.equal(p.writes.length, 0);
});

test('the panel: a look and a size are saved and shown at once; Close and Escape put the focus back on its slip; the effects panel and this one never stand together', async (t) => {
  const p = await open(t);
  await p.click({ cs: 'open:captions' });
  assert.equal(p.active(), '#e-cs-title');
  await p.click({ cap: 'bold' });
  assert.equal(p.truth().editSettings.captions.highlightStyle, 'highlighter');
  assert.match(p.shown('#e-cs'), /data-cap="bold" aria-pressed="true"/);
  assert.match(p.shown('#e-fold'), /Bold yellow/);
  await p.click({ cs: 'open:sound' });
  assert.match(p.shown('#e-cs'), /data-mix="music-down"/, 'the other panel takes its place');
  assert.doesNotMatch(p.shown('#e-cs'), /data-cap=/);
  assert.equal(await p.key('Escape'), true);
  assert.equal(p.shown('#e-cs'), '');
  assert.equal(p.active(), '[data-cs="open:sound"]');
  await p.click({ cs: 'open:captions' });
  p.node('#e-fx').querySelector = () => place('in the effects panel');
  await p.click({ fxline: '0' });
  assert.equal(p.shown('#e-cs'), '', 'effects open: this one goes');
  assert.match(p.shown('#e-fx'), /class="fxp/);
  await p.click({ cs: 'open:captions' });
  assert.equal(p.shown('#e-fx'), '');
});

test('a caption list made by hand: the panel offers the voice\'s captions again, and one press brings them back', async (t) => {
  const base = (await import('./edit-diff-helpers.js')).baseProject().package;
  const p = await open(t, { pkg: { ...base, editSettings: { ...base.editSettings, captions: { ...base.editSettings.captions, cues: [{ start: 0, end: 2, text: 'By hand' }] } } } });
  await p.click({ cs: 'open:captions' });
  assert.match(p.shown('#e-cs'), /Use captions from the voice again/);
  assert.match(p.text('#e-capsay'), /do not show here\. Preview this section shows them/);
  await p.click({ cs: 'voice' });
  assert.equal(p.truth().editSettings.captions.cues, undefined);
  assert.equal(p.text('#e-capsay'), '', 'now they stand on the player: nothing to say');
  assert.match(p.shown('#e-cs'), /data-cap="bold"/);
});

test('a moving look with no room beside his face: the Captions panel of the edit says so', async (t) => {
  const said = async (faceBottom) => {
    const p = await open(t, { editorExtra: { captionFace: { safeBottom: 470, faceTop: 300, faceBottom } }, commands: {} });
    await p.click({ cs: 'open:captions' });
    await p.click({ cap: 'paper' });
    return p.shown('#e-cs').includes(CS.roomKeeps);
  };
  assert.equal(await said(900), false);
  assert.equal(await said(1330), true); // under 1330 there is room for one line of strips no more, and still for the plain one
});
