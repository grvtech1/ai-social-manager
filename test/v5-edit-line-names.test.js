// Another opening gives the sentences new names ("point:sentence"). A change he made on a sentence before that is about that sentence, never about the one that has its name now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID } from './v5-edit-route-kit.js';
import { MOVED, SENTENCES, TAKE, WORDS, recording, useOpening } from './v5-edit-openings-fixture.js';
import { opened, plain, sentences, valid } from './v5-edit-openings-page.js';
import { renamed } from '../public/v5/features/edit/line-names.model.js';
import { applyEditorCommand } from '../src/content/edit-project.js';

const FINE = `/api/content/${ID}/editor/loose-ends/fine`;
const NEW_ORDER = /The order of your video changed\. Do it again\./;
const PUT_AWAY = /The order of your video changed\. Your caption “His own words” was not saved\. Add it again\./;
const out = (page) => page.truth().takePlan.lines.filter((l) => l.status === 'dropped' || l.decision === 'drop').map((l) => l.text);
const sent = (page) => page.writes.flatMap(({ path, body }) => body.commands ?? body.command ?? path.split('/').at(-1)).map((c) => c.type ?? c);
/** He chooses the whole sentence n with the keyboard and cuts it. */
const cutSentence = async (page, n) => { await page.key('ArrowDown', { shift: true, word: SENTENCES[n].first }); await page.key('Delete'); };
/** He types a caption for a sentence (the first one) and stays in the field. */
const typeCaption = async (page, text = 'His own words', row = 'hook:0') => {
  const field = page.node('#e-cap-text');
  field.dataset = { capRow: row };
  field.value = text;
  await page.tell('input', field);
  return field;
};
/** Another tab of the same edit saves something: another opening, or a change that leaves the order alone. */
const otherTab = (page, { opening }) => {
  const moved = page.state.pkg.takePlan.lines.find((l) => l.text === SENTENCES[MOVED].text);
  if (opening) page.state.pkg = useOpening(page.state.pkg, { kind: 'result', lineId: moved.id });
  page.state.rev += 1;
};
const useIt = async (page) => { await page.click({ opening: 'open' }); await page.click({ opening: 'use:result' }); };

test('a cut that failed is not offered again after another opening', async (t) => {
  const page = await opened(t);
  page.refuseWrite(1, 503, { code: 'unavailable', message: 'The app is busy' });
  await cutSentence(page, 0);
  assert.match(page.shown('#e-doc'), /data-retry/);
  await useIt(page);
  assert.doesNotMatch(page.node('#e-sacts').innerHTML, /data-retry/);
  await page.click({ retry: '' });
  assert.deepEqual(sent(page), ['line.decision', 'opening.use']);
  assert.deepEqual(out(page), []);
  assert.match(page.text('#e-alert'), /Could not save|not saved/i, 'it stays counted as lost');
});

test('a sentence cut while another opening is being saved: nothing is sent, and he is told', async (t) => {
  const page = await opened(t);
  page.hold();
  await useIt(page);
  await cutSentence(page, 0);
  await page.release();
  assert.deepEqual(sent(page), ['opening.use']);
  assert.deepEqual(out(page), [], `“${SENTENCES[MOVED].text}” is still in his video`);
  assert.match(plain(page.shown('#e-doc')), NEW_ORDER);
  assert.doesNotMatch(page.shown('#e-doc'), /data-retry/);
});

test('words cut while another opening is being saved are those words: they are named by the recording', async (t) => {
  const page = await opened(t);
  page.hold();
  await useIt(page);
  await page.click({ w: String(SENTENCES[4].first) });
  await page.release();
  assert.deepEqual(page.writes.at(-1).body.command, { type: 'words.cut', takeId: TAKE, ranges: [{ firstWord: SENTENCES[4].first, lastWord: SENTENCES[4].first }], cut: true });
});

test('a sentence cut while Undo brings the old opening back: the same', async (t) => {
  const page = await opened(t);
  await useIt(page);
  page.hold();
  await page.ctrlZ();
  await page.key('ArrowDown', { shift: true, word: 0 }); // the first sentence on the page: the moved one
  await page.key('Delete');
  await page.release();
  assert.deepEqual(sent(page), ['opening.use', 'undo']);
  assert.deepEqual(out(page), []);
  assert.match(plain(page.shown('#e-doc')), NEW_ORDER);
});

test('a caption he typed and did not save is saved for its own sentence, before the other opening', async (t) => {
  const page = await opened(t);
  await page.click({ opening: 'open' });
  const field = page.node('#e-cap-text');
  field.dataset = { capRow: 'hook:0' };
  field.value = 'His own words';
  await page.tell('input', field);
  await page.click({ opening: 'use:result' });
  assert.deepEqual(sent(page), ['caption.line', 'opening.use']);
  assert.equal(page.writes[0].body.command.lineId, 'hook:0');
});

test('a caption he types while another opening is being saved is put away, and he is told: it is never saved for the sentence that has its name then', async (t) => {
  const page = await opened(t);
  page.hold();
  await useIt(page);
  const field = page.node('#e-cap-text');
  field.dataset = { capRow: 'hook:0' };
  field.value = 'His own words';
  await page.tell('input', field);
  await page.release();
  assert.match(plain(page.shown('#e-doc')), PUT_AWAY);
  assert.notEqual(field.value, 'His own words');
  await page.tell('focusout', field);
  await page.ctrlZ();
  assert.deepEqual(sent(page), ['opening.use', 'undo']);
});

test('a caption he types while an ordinary Undo is on its way stays, and is saved', async (t) => {
  const page = await opened(t);
  await page.click({ w: String(SENTENCES[4].first) });
  page.hold();
  await page.ctrlZ();
  const field = page.node('#e-cap-text');
  field.dataset = { capRow: 'hook:0' };
  field.value = 'His own words';
  await page.tell('input', field);
  await page.release();
  assert.doesNotMatch(plain(page.shown('#e-doc')), NEW_ORDER);
  assert.equal(field.value, 'His own words');
  await page.tell('focusout', field);
  assert.deepEqual(sent(page), ['words.cut', 'undo', 'caption.line']);
});

test('another tab takes another opening: his next change is refused, and the caption he typed here is put away and he is told', async (t) => {
  const page = await opened(t);
  const field = await typeCaption(page);
  otherTab(page, { opening: true });
  await page.click({ w: String(SENTENCES[4].first) });
  const told = plain(page.shown('#e-doc'));
  assert.match(told, /This edit changed in another window/);
  assert.match(told, PUT_AWAY);
  assert.notEqual(field.value, 'His own words');
  await page.tell('focusout', field);
  assert.deepEqual(sent(page), ['words.cut']);
});

test('the refused change is that caption: it is not sent again for the sentence that has its name now', async (t) => {
  const page = await opened(t);
  const field = await typeCaption(page);
  otherTab(page, { opening: true });
  await page.tell('focusout', field);
  assert.match(plain(page.shown('#e-doc')), PUT_AWAY);
  await page.tell('focusout', field);
  await page.click({ opening: 'open' });
  await page.click({ opening: 'use:straight' }); // it saves what he typed first
  assert.deepEqual(sent(page), ['caption.line', 'opening.use']);
});

test('another tab cuts the sentence whose caption he is typing: his words stand in the message, and the page is not left without a question', async (t) => {
  const page = await opened(t);
  await typeCaption(page);
  const { pkg } = page.state;
  page.state.pkg = { ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.id === 'hook:0' ? { ...l, decision: 'drop', status: 'dropped' } : l)) } };
  page.state.rev += 1;
  await page.click({ w: String(SENTENCES[4].first) });
  assert.match(plain(page.shown('#e-doc')), /Your caption “His own words” was not saved\. Add it again\./);
  for (const press of ['retry', 'dismiss']) await page.click({ [press]: '' });
  assert.equal(page.leave(), true);
});

test('another tab saves a change that leaves the order alone: the caption he typed here stays, and is saved', async (t) => {
  const page = await opened(t);
  const field = await typeCaption(page);
  otherTab(page, { opening: false });
  await page.click({ w: String(SENTENCES[4].first) });
  assert.doesNotMatch(plain(page.shown('#e-doc')), /The order of your video changed/);
  assert.equal(field.value, 'His own words');
  await page.tell('focusout', field);
  assert.deepEqual(sent(page), ['words.cut', 'caption.line']);
  assert.equal(page.writes.at(-1).body.command.text, 'His own words');
});

test('the caption that is put away is given back as he typed it, never as markup; a cleared one is named too', async (t) => {
  for (const [typed, want] of [['5 < 6 & <img src=x> {why}', /Your caption “5 &lt; 6 &amp; &lt;img src=x&gt; \{why\}” was not saved\. Add it again\./], [' ', /A caption that you cleared is back\. Clear it again\./]]) {
    const page = await opened(t);
    const field = await typeCaption(page, typed);
    otherTab(page, { opening: true });
    await page.click({ w: String(SENTENCES[4].first) });
    assert.match(page.shown('#e-doc'), want);
    assert.doesNotMatch(page.shown('#e-doc'), /<img src=x>/);
    assert.notEqual(field.value, typed);
  }
});

test('the caption that he cleared and that is back: hiding it again takes that sentence out of the message, and nothing else', async (t) => {
  const BACK = /A caption that you cleared is back/;
  for (const [two, after] of [[false, null], [true, /Your caption “Other words” was not saved/]]) {
    const page = await opened(t);
    await typeCaption(page, ' ');
    if (two) await typeCaption(page, 'Other words', 'hook:1');
    otherTab(page, { opening: true });
    await page.click({ w: String(SENTENCES[4].first) });
    const hide = async (n) => {
      await page.click({ goline: String(sentences(page).find((x) => x.text.includes(SENTENCES[n].text.split(' ')[0])).k) });
      await page.click({ cs: 'hide' });
      assert.equal(page.writes.at(-1).body.command?.lineId, page.truth().takePlan.lines.find((l) => l.text === SENTENCES[n].text).id);
    };
    await hide(5); // another sentence
    assert.match(page.shown('#e-doc'), BACK);
    await hide(0);
    assert.doesNotMatch(page.shown('#e-doc'), BACK);
    if (after) assert.match(page.shown('#e-doc'), after);
    else assert.doesNotMatch(page.shown('#e-doc'), /The order of your video changed/);
  }
});

/** He types a caption, another tab changes the order, and his next change is refused: his caption is given back in a message. */
async function givenBack(t) {
  const page = await opened(t);
  const field = await typeCaption(page);
  otherTab(page, { opening: true });
  await page.click({ w: String(SENTENCES[4].first) });
  return { page, field, message: () => plain(page.shown('#e-doc')) };
}

test('the message with his caption stays while he goes to the sentence and presses a word; what was said about a press goes, as before', async (t) => {
  const { page, message } = await givenBack(t);
  assert.match(message(), /This edit changed in another window/);
  await page.click({ goline: '1' });
  assert.match(message(), PUT_AWAY);
  assert.doesNotMatch(message(), /This edit changed in another window/);
  await page.click({ w: String(SENTENCES[2].first) });
  assert.match(message(), PUT_AWAY);
});

test('while the message is the only place with his caption, the page is not left or read again without a question', async (t) => {
  for (const press of ['retry', 'dismiss']) {
    const { page, message } = await givenBack(t);
    await page.click({ [press]: '' });
    assert.match(message(), PUT_AWAY);
    assert.equal(page.leave(), true, press);
    await page.click({ lostclose: '' });
    assert.equal(page.leave(), false, `${press}, then Close`);
  }
});

test('a caption whose save failed is counted as not saved until it is saved, also after Dismiss', async (t) => {
  const page = await opened(t);
  page.refuseWrites(500, { code: 'internal', message: 'The disk is full.' });
  await page.tell('focusout', await typeCaption(page));
  assert.equal(page.leave(), true, 'failed');
  await page.click({ dismiss: '' });
  assert.equal(page.leave(), true, 'dismissed, his words still stand in the field');
  page.allowWrites();
  await page.tell('focusout', await typeCaption(page));
  assert.equal(sent(page).at(-1), 'caption.line');
  assert.equal(page.leave(), false, 'saved');
});

test('Close takes the message with his caption away', async (t) => {
  const { page, message } = await givenBack(t);
  assert.match(page.shown('#e-doc'), /<button type="button" class="btn sm" data-lostclose>Close<\/button>/);
  await page.click({ lostclose: '' });
  assert.doesNotMatch(message(), /His own words/);
  await page.click({ goline: '1' });
  assert.doesNotMatch(message(), /His own words/);
});

test('a caption of another sentence that was waiting to be saved does not take the message away', async (t) => {
  const page = await opened(t);
  otherTab(page, { opening: true });
  page.hold();
  await page.tell('focusout', await typeCaption(page));
  await page.tell('focusout', await typeCaption(page, 'Other words', 'p1:0'));
  await page.release();
  assert.deepEqual(sent(page), ['caption.line', 'caption.line']);
  assert.equal(page.writes.at(-1).body.command.text, 'Other words');
  assert.match(plain(page.shown('#e-doc')), PUT_AWAY);
});

test('two captions are given back and he saves one again: both texts stay until Close, and the reason is said once', async (t) => {
  const page = await opened(t);
  const before = page.state.pkg;
  await typeCaption(page);
  otherTab(page, { opening: true });
  await page.click({ w: String(SENTENCES[4].first) });
  await typeCaption(page, 'Second words');
  Object.assign(page.state, { pkg: before, rev: page.state.rev + 1 }); // the other tab takes its opening back
  await page.click({ w: String(SENTENCES[4].first) });
  const both = /The order of your video changed\. Your caption “His own words” was not saved\. Add it again\. Your caption “Second words” was not saved\. Add it again\./;
  assert.match(plain(page.shown('#e-doc')), both);
  await page.tell('focusout', await typeCaption(page));
  assert.equal(page.writes.at(-1).body.command.text, 'His own words');
  assert.match(plain(page.shown('#e-doc')), both);
  await page.click({ lostclose: '' });
  assert.doesNotMatch(plain(page.shown('#e-doc')), /was not saved\. Add it again/);
});

test('opened again, Edit does not show the message of the time before', async (t) => {
  const { page } = await givenBack(t);
  const again = await opened(t, { pkg: page.truth() });
  assert.doesNotMatch(again.shown('#e-doc'), /was not saved\. Add it again/);
});

test('with the caption sheet open the message stands in the sheet too: on a phone the sheet covers his words', async (t) => {
  const { page } = await givenBack(t);
  await page.click({ cs: 'open:captions' });
  assert.match(page.shown('#e-cs'), /<div class="cs-lost"><div class="esaid lost" role="alert"><p class="say bad">The order of your video changed\. Your caption “His own words”/);
  assert.doesNotMatch(page.shown('#e-cs'), /data-lostclose/, 'the sheet has one Close, its own');
  assert.equal(page.shown('#e-cs').match(/>Close</g).length, 1);
  assert.match(page.shown('#e-doc'), /data-lostclose/, 'over his words the message keeps its own');
  await page.click({ lostclose: '' });
  assert.doesNotMatch(page.shown('#e-cs'), /cs-lost/);
});

test('a new message brings the open sheet to its top, but not while he types in a field of the sheet', async (t) => {
  for (const [typing, want] of [[false, 0], [true, 300]]) {
    const page = await opened(t);
    await typeCaption(page);
    await page.click({ cs: 'open:captions' });
    const sheet = page.node('#e-cs');
    const box = { scrollTop: 300 };
    sheet.querySelector = (at) => (at === '.fxp' ? box : null);
    if (typing) {
      const name = { id: 'e-keep-name', dataset: {}, matches: (list) => list.includes('input'), focus() {} };
      globalThis.document.activeElement = name;
      sheet.contains = (el) => el === name;
    }
    otherTab(page, { opening: true });
    await page.click({ w: String(SENTENCES[4].first) });
    assert.match(page.shown('#e-cs'), /cs-lost/);
    assert.equal(box.scrollTop, want);
  }
});

test('"Fine as it is", pressed while another opening is being saved, is not said of another sentence', async (t) => {
  const fine = [];
  const page = await opened(t, { posts: { [FINE]: (body) => { fine.push(body); return { fine: true, written: true }; } }, editorExtra: { looseEnds: [{ lineId: 'hook:0', word: 'Aur', cutLineId: 'p1:0' }] } });
  assert.match(page.shown('#e-doc'), /data-loosefine="hook:0"/);
  page.hold();
  await useIt(page);
  await page.click({ loosefine: 'hook:0' });
  await page.release();
  assert.deepEqual(fine, []);
});

test('a name is another sentence\'s only when the sentence he pressed stands under a new one', () => {
  const [one, moved] = [undefined, [MOVED, 0, 1, 2, 4, 5]].map((order) => valid(recording(order)).takePlan.lines);
  const drop = (...lineIds) => [{ type: 'lines.decision', lineIds, decision: 'drop' }];
  assert.equal(renamed(one, moved, drop('hook:0')), true);
  assert.equal(renamed(one, moved, [{ type: 'caption.line', lineId: 'hook:0', text: 'x' }]), true, 'a caption');
  assert.equal(renamed(one, moved, [{ type: 'words.cut', takeId: TAKE, ranges: [] }]), false);
  assert.equal(renamed(one, one, drop('hook:0')), false);
  const told = one.map((l) => (l.id === 'hook:0' ? { ...l, start: WORDS[2].start } : l));
  assert.equal(renamed(one, told, drop('hook:0')), false, 'another telling of the same sentence');
});

test('two sentences on the same words, after "Use this one": each keeps its name, so a change on the second one is sent', () => {
  const lines = [{ id: 'p1:0', takeId: 'a', start: 4 }, { id: 'p1:1', takeId: 'a', start: 4 }, { id: 'p1:2', takeId: 'a', start: 9 }];
  const cut = [{ type: 'line.decision', lineId: 'p1:1', decision: 'drop' }];
  assert.equal(renamed(lines, [...lines], cut), false);
  assert.equal(renamed(lines, [lines[2], lines[0], lines[1]].map((l, n) => ({ ...l, id: `p1:${n}` })), [{ ...cut[0], lineId: 'p1:0' }]), true, 'another opening: p1:0 is another sentence now');
});

/** The clipboard of this run: what was put on it; `broken`: the browser refuses. */
function clipboard(t, { broken = false } = {}) {
  const put = [];
  const before = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (words) => { if (broken) throw new Error('not allowed'); put.push(words); } } });
  t.after(() => { if (before) Object.defineProperty(globalThis.navigator, 'clipboard', before); else delete globalThis.navigator.clipboard; });
  return put;
}
const sheet = async (page) => { await page.click({ cs: 'open:captions' }); return () => page.shown('#e-cs'); };

test('the message in the sheet copies what he typed, and says so or says that it could not', async (t) => {
  for (const broken of [false, true]) {
    const put = clipboard(t, { broken });
    const { page } = await givenBack(t);
    const shown = await sheet(page);
    assert.match(shown(), /data-cs="copylost">Copy my text</);
    await page.click({ cs: 'copylost' });
    assert.deepEqual(put, broken ? [] : ['His own words']);
    assert.match(shown(), broken ? /data-cs="copylost">Not copied</ : /data-cs="copylost">Copied</);
    page.unmount();
  }
});

test('the sentence stands as it was, only under another name: Put it back saves his caption for it, and the message goes', async (t) => {
  const { page } = await givenBack(t);
  const shown = await sheet(page);
  const there = page.truth().takePlan.lines.find((l) => l.text === SENTENCES[0].text);
  assert.notEqual(there.id, 'hook:0', 'it has another name now');
  assert.match(shown(), /data-cs="again:0">Put it back</);
  await page.click({ cs: 'again:0' });
  assert.deepEqual(page.writes.at(-1).body.command, { type: 'caption.line', lineId: there.id, text: 'His own words' });
  assert.doesNotMatch(shown(), /cs-lost/);
  assert.doesNotMatch(plain(page.shown('#e-doc')), /was not saved\. Add it again/);
});

test('no Put it back when the sentence was cut in another window, or has another caption by now: only the copy', async (t) => {
  const cut = (pkg) => ({ ...pkg, takePlan: { ...pkg.takePlan, lines: pkg.takePlan.lines.map((l) => (l.text === SENTENCES[0].text ? { ...l, decision: 'drop', status: 'dropped' } : l)) } });
  const other = (pkg) => applyEditorCommand({ package: pkg }, { type: 'caption.line', lineId: pkg.takePlan.lines.find((l) => l.text === SENTENCES[0].text).id, text: 'Other window words' }, { takeWords: WORDS }).project.package;
  for (const change of [cut, other]) {
    const page = await opened(t);
    await typeCaption(page);
    otherTab(page, { opening: true });
    page.state.pkg = change(page.state.pkg);
    await page.click({ w: String(SENTENCES[4].first) });
    const shown = await sheet(page);
    assert.match(shown(), /Copy my text/, String(change));
    assert.doesNotMatch(shown(), /data-cs="again/, String(change));
    page.unmount();
  }
});

test('a cleared caption that is back has no words to copy or to put back', async (t) => {
  const page = await opened(t);
  await typeCaption(page, '');
  otherTab(page, { opening: true });
  await page.click({ w: String(SENTENCES[4].first) });
  const shown = await sheet(page);
  assert.match(shown(), /A caption that you cleared is back/);
  assert.doesNotMatch(shown(), /data-cs="(copylost|again)/);
});

test('Put it back pressed while an Undo that renames his sentences is on its way: it still goes to its own sentence', async (t) => {
  const page = await opened(t);
  page.hold();
  await useIt(page);
  await typeCaption(page);
  await page.release();
  const shown = await sheet(page);
  assert.match(shown(), /data-cs="again:0"/);
  page.hold();
  await page.ctrlZ();
  await page.click({ cs: 'again:0' });
  await page.release();
  assert.deepEqual(sent(page), ['opening.use', 'undo'], 'nothing is saved under a name that is another sentence now');
  assert.match(plain(page.shown('#e-doc')), NEW_ORDER);
  assert.match(shown(), /His own words/, 'his words stay');
  await page.click({ cs: 'again:0' });
  const { command } = page.writes.at(-1).body;
  assert.deepEqual([command.type, command.text], ['caption.line', 'His own words']);
  assert.equal(page.truth().takePlan.lines.find((l) => l.id === command.lineId).text, SENTENCES[0].text);
});
