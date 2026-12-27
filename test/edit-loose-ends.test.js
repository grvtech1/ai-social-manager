// "Loose ends": a kept sentence that starts with "because of this" (or "after that", or "second") while the sentence he
// said just before it is cut. The word rule, the sentences it must leave alone, the draft's `looseEnds` field and "Fine
// as it is". Made-up sentences only.
import { defaultSettings, freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { looseEnds } from '../src/edit/loose-ends.js';
import { firstEdit } from '../src/edit/first-edit.js';
import { packageFromTakes, placeholderPackage } from '../src/content/recording-package.js';
import { withDelivery } from '../src/content/delivery.js';
import { commandEditorDraft, getEditorDraft, redoEditorDraft, undoEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, createContentItem, currentVersion } from '../src/content/store.js';
import { createRouter } from '../src/web/http.js';
import { registerEditorLoose } from '../src/web/api-editor-loose.js';
import { take } from './first-edit-helpers.js';

/** A plan of sentences said one after another: [text, status, takeId] each. */
const planOf = (rows, extra = {}) => ({
  engine: 'lines',
  lines: rows.map(([text, status = 'kept', takeId = 'a'], i) => ({ id: `s1:${i + 1}`, text, status, ...(status === 'missing' ? {} : { takeId, start: i * 10, end: i * 10 + 5 }) })),
  ...extra,
});
const hits = (plan, words) => looseEnds(plan, words).map((h) => [h.lineId, h.word, h.cutLineId]);
const after = (text) => hits(planOf([['A made-up first sentence.'], ['The shop opened late.', 'dropped'], [text]]));

test('a sentence that leans on the cut one is named with its first words, in Devanagari', () => {
  for (const [text, word] of [
    ['इसलिए आज हम बात करेंगे।', 'इसलिए'],
    ['उसके बाद दुकान बंद करो।', 'उसके बाद'],
    ['इससे काम जल्दी होता है।', 'इससे'],
    ['उस से पूछो।', 'उस से'],
    ['इस से काम जल्दी होता है।', 'इस से'],
    ['इसलिये आज हम बात करेंगे।', 'इसलिये'],
    ['दूसरा तरीका आसान है।', 'दूसरा'],
    ['तीसरी बात याद रखो।', 'तीसरी'],
    ['तो इसलिए, printer साफ़ रखो।', 'तो इसलिए'],
    ['लेकिन उसके लिए पैसे लगते हैं।', 'लेकिन उसके लिए'],
    ['But इसके बाद क्या करें?', 'But इसके बाद'],
  ]) assert.deepEqual(after(text), [['s1:3', word, 's1:2']], text);
});

test('the same words in Latin letters', () => {
  for (const [text, word] of [
    ['Isliye aaj yeh batata hoon.', 'Isliye'],
    ['uske baad shop band karo.', 'uske baad'],
    ['Isse kaam jaldi hota hai.', 'Isse'],
    ['usse poochho.', 'usse'],
    ['iske liye paise lagte hain.', 'iske liye'],
    ['Doosra tareeka aasaan hai.', 'Doosra'],
    ['dusri baat suno.', 'dusri'],
    ['teesra step yeh hai.', 'teesra'],
    ['tisri cheez yaad rakho.', 'tisri'],
    ['Toh isliye, printer saaf rakho.', 'Toh isliye'],
    ['lekin uske liye time do.', 'lekin uske liye'],
  ]) assert.deepEqual(after(text), [['s1:3', word, 's1:2']], text);
});

test('words of place and thing, a later word and a longer word are not the rule', () => {
  for (const text of [
    'वहाँ बहुत भीड़ थी।', 'उसमें नया paper डालो।', 'आज इसलिए बात करेंगे।', 'यह दुकान इसके लिए सही है।',
    'Aaj isliye baat karenge.', 'Wahan bheed thi.', 'Isliyen koi shabd nahin.', 'Issey is a name.', 'Usme paper daalo.', 'Tostada isliye nahin.',
  ]) assert.deepEqual(after(text), [], text);
});

test('no hit when the sentence said before it is kept, or there is none before it in the same take', () => {
  assert.deepEqual(hits(planOf([['A first sentence.'], ['इसलिए दूसरा काम।']])), []);
  assert.deepEqual(hits(planOf([['इसलिए पहला काम।'], ['A kept sentence.']])), [], 'the first line of the video');
  assert.deepEqual(hits(planOf([['A kept sentence.', 'kept', 'a'], ['A cut one.', 'dropped', 'a'], ['इसलिए नई take।', 'kept', 'b']])), [], 'the first line of a take');
});

test('across two takes the sentence before it is the one of its own take', () => {
  const plan = planOf([['A cut one.', 'dropped', 'a'], ['A kept one in take b.', 'kept', 'b'], ['इसलिए take a फिर से।', 'kept', 'a']]);
  assert.deepEqual(hits(plan), [['s1:3', 'इसलिए', 's1:1']]);
});

test('a sentence that only stands in the script, said by no take, is nobody’s before', () => {
  const plan = planOf([['A kept one.'], ['Never said.', 'missing'], ['इसलिए आगे।']]);
  assert.deepEqual(hits(plan), []);
});

test('two cuts in a row: the one he said just before it is offered', () => {
  const plan = planOf([['A kept one.'], ['First cut.', 'dropped'], ['Second cut.', 'dropped'], ['इसलिए आगे।']]);
  assert.deepEqual(hits(plan), [['s1:4', 'इसलिए', 's1:3']]);
});

test('a cut "haan, okay" is no sentence to lean on: the one he said before it counts', () => {
  const rows = (before, filler) => planOf([['A made-up first sentence.'], ['The shop opened late.', before], [filler, 'dropped'], ['इसलिए आज हम बात करेंगे।']]);
  for (const filler of ['Haan, okay.', 'हाँ']) {
    assert.deepEqual(hits(rows('kept', filler)), [], `${filler}: nothing is missing`);
    assert.deepEqual(hits(rows('dropped', filler)), [['s1:4', 'इसलिए', 's1:2']], `${filler}: the sentence before it is offered`);
  }
});

test('no hit when another telling of the cut sentence stands before it now', () => {
  const rows = [['The shop opened late.', 'kept', 'a'], ['The shop opened very late.', 'dropped', 'b'], ['इसलिए line लंबी थी।', 'kept', 'b']];
  const tellings = [[{ lineId: 's1:1' }, { lineId: 's1:2' }]];
  assert.deepEqual(hits(planOf(rows, { tellings })), []);
  assert.equal(hits(planOf(rows)).length, 1, 'without the telling it is a hit');
});

test('no hit when the cut sentence is an earlier try of this same sentence', () => {
  const rows = [['A kept one.'], ['इसलिए line', 'dropped'], ['इसलिए line लंबी थी।']];
  assert.deepEqual(hits(planOf(rows, { tellings: [[{ lineId: 's1:2' }, { lineId: 's1:3' }]] })), []);
});

test('the first words that are still in: his word cut can take the leaning word away, or bring it to the front', () => {
  const said = (text) => text.split(' ').map((w, i) => ({ text: w, start: 20 + i, end: 20.5 + i }));
  const cutting = (text, firstWord, lastWord) => {
    const words = said(text);
    const plan = planOf([['A kept one.'], ['A cut one.', 'dropped'], [text]], { wordCuts: [{ takeId: 'a', ranges: [{ firstWord, lastWord, from: words[firstWord].start, to: words[lastWord].end }] }] });
    return hits(plan, { a: words });
  };
  assert.deepEqual(cutting('इसलिए दुकान खुली।', 0, 0), []);
  assert.deepEqual(cutting('haan isliye dukaan', 0, 0), [['s1:3', 'isliye', 's1:2']]);
  assert.deepEqual(cutting('इसलिए दुकान खुली।', 2, 2), [['s1:3', 'इसलिए', 's1:2']], 'a cut further on changes nothing');
});

test('no plan, or a plan without lines, gives nothing', () => {
  for (const plan of [null, undefined, {}, { lines: [] }]) assert.deepEqual(looseEnds(plan), []);
});

// ---- the draft and "Fine as it is" ----

const HELLO = 'aaj dukaan ke ek kaam ki baat';
const LATE = 'kal supplier der se aaya tha';
const SO = 'इसलिए आज printer की बात';
const BILL = 'dukaan ka invoice printer se nikalta hai';
const CARE = 'रोज़ सुबह दुकान खोलकर printer साफ़ करो';
const END = 'agle hafte phir milenge dosto';

/** One take; the cut sentence and the leaning one stand in one point, so that either may be left out. */
function video(name, sentences = [HELLO, BILL, LATE, SO, CARE, END]) {
  const settings = defaultSettings();
  const takes = [take('a', sentences)];
  const pkg = packageFromTakes(placeholderPackage({ title: 'My recording', language: 'hinglish', settings }), { takes, edit: firstEdit({ takes, answer: null }) });
  const db = freshDb(name);
  const item = createContentItem(db, { title: pkg.topic.title, series: pkg.topic.series, pillar: pkg.topic.pillar });
  addVersion(db, item.id, withDelivery(pkg), { createdBy: 'recording' });
  const draft = getEditorDraft(db, item.id);
  const line = (text) => draft.project.package.takePlan.lines.find((l) => l.text === `${text}.`);
  const decide = (rev, text, decision) => commandEditorDraft(db, item.id, rev, { type: 'line.decision', lineId: line(text).id, decision });
  return { db, id: item.id, draft, line, decide };
}

function appFor(db) {
  const router = createRouter();
  registerEditorLoose(router, { db });
  return async (method, url, body) => {
    const route = router.match(method, url);
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { headers: {} });
    let got = null;
    const res = { writeHead(status) { got = { status }; }, end(text) { got = { ...got, ...JSON.parse(String(text)) }; } };
    try {
      await route.handler(req, res, route.params);
    } catch (err) {
      got = { status: err.status ?? 500, error: { message: err.message } };
    }
    return got;
  };
}

test('the draft names the loose end; "Put it back" is the old command, one step, and one Undo brings the cut back', () => {
  const v = video('loose-draft');
  assert.equal('looseEnds' in v.draft, false, 'nothing is cut yet');
  const cut = v.decide(v.draft.rev, LATE, 'drop');
  assert.deepEqual(cut.looseEnds, [{ lineId: v.line(SO).id, word: 'इसलिए', cutLineId: v.line(LATE).id }]);
  assert.deepEqual(getEditorDraft(v.db, v.id).looseEnds, cut.looseEnds, 'computed again at each read');
  assert.equal(JSON.stringify(cut.project).includes('looseEnds'), false, 'never saved in the draft');

  const back = v.decide(cut.rev, LATE, null);
  assert.equal(back.looseEnds, undefined);
  assert.equal(back.project.package.takePlan.lines.find((l) => l.id === v.line(LATE).id).status, 'kept');
  assert.equal(back.history.length, cut.history.length + 1);
  const undone = undoEditorDraft(v.db, v.id, back.rev);
  assert.deepEqual(undone.looseEnds, cut.looseEnds);
  v.db.close();
});

test('"Fine as it is" is one audit row: the slip stays away, also after Undo and Redo, and no version is made', async () => {
  const v = video('loose-fine');
  const cut = v.decide(v.draft.rev, LATE, 'drop');
  const call = appFor(v.db);
  const version = currentVersion(v.db, v.id).id;
  const url = `/api/content/${v.id}/editor/loose-ends/fine`;
  const rows = () => v.db.all("SELECT * FROM audit_log WHERE action = 'editor.loose.fine' AND target = ?", v.id);

  assert.equal((await call('POST', url, { lineId: v.line(SO).id })).status, 200);
  assert.equal((await call('POST', url, { lineId: v.line(SO).id })).status, 200);
  assert.equal(rows().length, 1, 'a second press writes nothing');
  assert.equal(rows()[0].details_json.includes('printer'), false, 'the row holds no words of the sentence');
  assert.equal(getEditorDraft(v.db, v.id).looseEnds, undefined);
  assert.equal(currentVersion(v.db, v.id).id, version);

  const undone = undoEditorDraft(v.db, v.id, cut.rev);
  assert.equal(redoEditorDraft(v.db, v.id, undone.rev).looseEnds, undefined, 'for that sentence for good');
  v.db.close();
});

test('"Fine as it is" refuses a sentence that is not there, and a body that says more', async () => {
  const v = video('loose-fine-bad');
  const call = appFor(v.db);
  const url = `/api/content/${v.id}/editor/loose-ends/fine`;
  assert.equal((await call('POST', url, { lineId: 's9:9' })).status, 404);
  assert.equal((await call('POST', url, {})).status, 422);
  assert.equal((await call('POST', url, { lineId: v.line(SO).id, more: 1 })).status, 422);
  assert.equal((await call('POST', '/api/content/nothere/editor/loose-ends/fine', { lineId: 's1:1' })).status, 404);
  v.db.close();
});
