// "Show a web page": the pure rules. The page and every word on it are made up. Where the browser looks for words and draws their
// boxes it must agree with the server (src/media/page-text.js), or a mark he sees would not be found when the video is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findPhrase } from '../src/media/page-text.js';
import { pageBrollSchema } from '../src/content/package-schema.js';
import { findOnPage, lineRects, spokenWords, textBetween, wordAt } from '../public/v5/features/pagecard/page.words.model.js';
import { addStamp, addTyped, backOf, bodyOf, changeMark, changeStamp, fitWords, frameBlock, namedFor, needsLook, pressWord, putBlock, removeMark, removeStamp, screenOf, signOf, specOf, startDraft, unsaved, withPicture } from '../public/v5/features/pagecard/page.model.js';
import { captureBody } from '../public/v5/features/pagecard/page.actions.js';
import { PAGECARD as W } from '../public/v5/strings/en.pagecard.js';

/** Words laid out in lines of a made-up page: 20 px high, one block per paragraph. */
function layOut(...paragraphs) {
  let y = 40;
  return paragraphs.flatMap((lines, block) => {
    const out = lines.flatMap((line) => {
      let x = 30;
      const words = line.split(' ').map((t) => { const word = [t, x, y, t.length * 10, 20, block]; x += t.length * 10 + 8; return word; });
      y += 28;
      return words;
    });
    y += 30;
    return out;
  });
}
const WORDS = layOut(['The “Blue Lantern” club opens', 'on Friday — entry is free.'], ['Entry is free for members.']);

const presenter = (over = {}) => ({
  presenter: { mode: 'camera' },
  scenes: [{ id: 's1', role: 'hook', narration: 'Friday ko club khulta hai, entry free!', visualType: 'headline', clip: 'visual', layout: null }],
  sources: [{ id: 's1', publisher: 'Lantern Times', title: 'Club news', url: 'https://news.example/club' }, { id: 's2', publisher: 'A book', title: 'No address', url: '' }],
  files: { pages: [{ id: 'ast_old', original_name: 'news.example (2026-12-01).png', privacy_checked: 1 }] },
  ...over,
});
const plan = (over = {}, video = {}) => ({ versionId: 'ver_1', canWrite: true, plan: { approved: false }, video: { locked: null, working: false, finished: false, aiVoice: false, ...video }, ...over });
const screenWith = (p = presenter(), s = plan()) => screenOf('cnt_1', 's1', p, s);
const picture = { id: 'ast_1', url: '/files/uploads/pages/ast_1.png', privacy_checked: 0 };
const marked = (screen = screenWith()) => {
  const first = pressWord(withPicture(startDraft(screen), picture), WORDS, 0, screen).draft;
  return pressWord(first, WORDS, 2, screen).draft;
};

test('words are found where the server finds them, with quotes, dashes and case set aside', () => {
  for (const [phrase, near] of [['the "blue lantern" club', null], ['entry is free', null], ['entry is free', 30], ['Friday entry is', null], ['on the moon', null]]) {
    const mine = findOnPage(WORDS, phrase, near);
    const server = findPhrase(WORDS, phrase, { near });
    assert.deepEqual(mine && { start: mine.start, end: mine.end }, server && { start: server.start, end: server.end }, `${phrase} near ${near}`);
    if (server) assert.deepEqual(lineRects(WORDS, mine.start, mine.end), server.rects);
  }
});

test('a press finds the word under it, the nearest one close by, and nothing on blank page', () => {
  const [, x, y, w, h] = WORDS[1];
  assert.equal(wordAt(WORDS, x + w / 2, y + h / 2), 1);
  assert.equal(wordAt(WORDS, x + w / 2, y - 6), 1);
  assert.equal(wordAt(WORDS, 2000, 2000), -1);
  assert.deepEqual(textBetween(WORDS, 2, 0), { start: 0, text: 'The “Blue Lantern”' });
});

test('the words of a line he can draw at: each once, no marks of writing, Hindi signs kept', () => {
  assert.deepEqual(spokenWords('“Club”, club! किताबें और a 5G'), ['Club', 'club', 'किताबें', 'और', '5G']);
});

test('the screen knows the line, the sources with an address, and why nothing can be put on it', () => {
  const screen = screenWith();
  assert.equal(screen.n, 1);
  assert.deepEqual(screen.sources.map((s) => s.id), ['s1']);
  assert.equal(screen.block, null);
  assert.equal(screen.show, 'half');
  assert.equal(screenWith(presenter({ presenter: { mode: 'none' } })).show, null);
  const scene = presenter().scenes[0];
  assert.equal(screenWith(presenter({ scenes: [{ ...scene, visualType: 'media' }] })).block.text, W.block.ownFile);
  assert.equal(screenWith(presenter(), plan({}, { locked: 'approved' })).block.href, '#/review/cnt_1');
  assert.equal(screenWith(presenter(), plan({}, { locked: 'scheduled' })).block.href, '#/post/cnt_1');
  assert.equal(screenWith(presenter(), plan({}, { locked: 'published' })).block.text, W.block.published);
  assert.equal(screenWith(presenter(), plan({}, { finished: true })).block.text, W.block.finished);
  assert.equal(screenOf('cnt_1', 'gone', presenter(), plan()).block.text, W.block.noLine);
});

test('two presses make a mark of the page\'s own words, drawn at the first word of the line', () => {
  const screen = screenWith();
  const one = pressWord(startDraft(screen), WORDS, 2, screen);
  assert.equal(one.draft.marks.length, 0);
  assert.equal(one.draft.first, 2);
  const two = pressWord(one.draft, WORDS, 0, screen);
  assert.deepEqual(two.draft.marks, [{ text: 'The “Blue Lantern”', near: 0, word: 'Friday', style: 'marker' }]);
  assert.equal(two.draft.first, null);
});

test('typed words are marked as they stand on the page; four is the most; a stranger phrase is refused', () => {
  const screen = screenWith();
  let draft = startDraft(screen);
  const miss = addTyped(draft, WORDS, 'on the moon', screen);
  assert.equal(miss.ok, false);
  assert.equal(miss.said, W.notFound);
  for (const text of ['blue lantern', 'on friday', 'entry is free', 'members']) draft = addTyped(draft, WORDS, text, screen).draft;
  assert.equal(draft.marks[0].text, '“Blue Lantern”');
  assert.equal(draft.marks.length, 4);
  const fifth = addTyped(draft, WORDS, 'club', screen);
  assert.equal(fifth.ok, false);
  assert.equal(fifth.said, W.full);
  assert.equal(pressWord(draft, WORDS, 0, screen).said, W.full);
});

test('what is sent passes the server\'s own shape, and what the older screen saved is kept', () => {
  const screen = screenWith(presenter({ scenes: [{ ...presenter().scenes[0], clip: 'page', clipAsset: picture, page: { sourceId: 's1', marks: [{ text: 'entry is free' }], stamps: [{ text: 'Official', kind: 'ok', mark: 0 }], type: { field: 0, text: 'hello there' }, chip: 'Lantern Times', blurImages: true, coverFields: true } }] }));
  let draft = startDraft(screen);
  draft = changeMark(draft, 0, { style: 'box' });
  draft = changeStamp(addStamp(draft), 1, { text: '  Free  ', kind: 'warn' });
  assert.equal(addStamp(draft), draft, 'two stamps at most');
  const spec = specOf(draft);
  assert.equal(pageBrollSchema.safeParse(spec).success, true);
  assert.deepEqual(spec.type, { field: 0, text: 'hello there' });
  assert.equal(spec.sourceId, 's1');
  assert.equal(spec.marks[0].style, 'box');
  assert.equal(spec.stamps[1].text, 'Free');
  assert.equal(removeStamp(draft, 0).stamps.length, 1);
  // A stamp without words is not sent.
  assert.equal(specOf(addStamp(startDraft(screenWith()))).stamps.length, 0);
});

test('a removed mark takes only its own tie with it', () => {
  const screen = screenWith();
  let draft = addTyped(addTyped(startDraft(screen), WORDS, 'blue lantern', screen).draft, WORDS, 'members', screen).draft;
  draft = Object.freeze({ ...draft, stamps: [{ text: 'A', kind: 'ok', mark: 0 }, { text: 'B', kind: 'no', mark: 1 }] });
  assert.deepEqual(removeMark(draft, 0).stamps, [{ text: 'A', kind: 'ok' }, { text: 'B', kind: 'no', mark: 0 }]);
});

test('another picture keeps his marks and drops the typing that was a place on the old one', () => {
  const draft = Object.freeze({ ...marked(), type: { field: 1, text: 'abc' }, click: { text: 'Send' }, looked: true });
  const next = withPicture(draft, { id: 'ast_2', privacy_checked: 0 }, 's1');
  assert.deepEqual(next.marks, draft.marks);
  assert.equal(next.type, null);
  assert.equal(next.click, null);
  assert.equal(next.looked, false);
  assert.equal(next.sourceId, 's1');
});

test('the video names the page as it is: a source of the script, else the site, never another source', () => {
  const screen = screenWith();
  const draft = withPicture(startDraft(screen), picture);
  assert.equal(specOf(namedFor(draft, screen, 'https://news.example/club/')).sourceId, 's1');
  const other = specOf(namedFor(draft, screen, 'https://www.other.example/a?b=1'));
  assert.equal(other.sourceId, undefined);
  assert.equal(other.chip, 'other.example');
  assert.equal(namedFor({ ...draft, sourceId: 's1' }, screen, 'https://other.example/').chip, null);
});

test('his look is asked for a new picture and again when pictures or typed fields are to show', () => {
  const draft = marked();
  assert.equal(draft.looked, false, 'never ticked by the app');
  assert.equal(needsLook(draft), true);
  const seen = { ...draft, asset: { ...draft.asset, privacy_checked: 1 } };
  assert.equal(needsLook(seen), false);
  assert.equal(needsLook({ ...seen, blurImages: false }), true);
  assert.equal(needsLook({ ...seen, coverFields: false }), true);
});

test('put is off with the reason, in the order he does things', () => {
  const screen = screenWith();
  const empty = startDraft(screen);
  assert.equal(putBlock(screen, empty, null), W.needPicture);
  const opened = withPicture(empty, picture);
  assert.equal(putBlock(screen, opened, []), W.needMark);
  const draft = marked(screen);
  assert.equal(putBlock(screen, draft, [null]), W.needFix);
  assert.equal(frameBlock(draft, [{ start: 0, end: 3 }]), '');
  assert.equal(putBlock(screen, draft, [{ start: 0, end: 3 }]), W.needTick);
  assert.equal(putBlock(screen, { ...draft, looked: true }, [{ start: 0, end: 3 }]), '');
  assert.equal(putBlock({ ...screen, laptop: false }, draft, [null]), W.putPhone);
  assert.equal(putBlock({ ...screen, working: true }, draft, [null]), W.putWorking);
  assert.equal(putBlock({ ...screen, block: { text: W.block.noLine } }, draft, [null]), W.block.noLine);
});

test('the save and the frames carry the line, the picture and how big', () => {
  const screen = screenWith();
  const draft = marked(screen);
  assert.deepEqual(Object.keys(bodyOf(screen, draft)).sort(), ['assetId', 'page', 'sceneId', 'show']);
  assert.equal(bodyOf(screen, { ...draft, show: null }).show, undefined);
  assert.notEqual(signOf(draft), signOf({ ...draft, show: 'full' }));
});

test('leaving is asked only for marks that are not on the line', () => {
  const screen = screenWith();
  assert.equal(unsaved(screen, startDraft(screen)), false);
  assert.equal(unsaved(screen, pressWord(startDraft(screen), WORDS, 0, screen).draft), true);
  assert.equal(unsaved(screen, marked(screen)), true);
  const saved = screenWith(presenter({ scenes: [{ ...presenter().scenes[0], clip: 'page', clipAsset: picture, page: { marks: [{ text: 'entry is free' }], stamps: [] } }] }));
  assert.equal(unsaved(saved, startDraft(saved)), false);
});

test('a new line keeps the marks; a word to draw at that is gone becomes the first word', () => {
  const draft = fitWords(marked(), ['Sunday', 'entry']);
  assert.equal(draft.marks[0].word, 'Sunday');
  assert.equal(draft.marks[0].text, 'The “Blue Lantern”');
});

test('he goes back where he came from, and never to an address out of the link', () => {
  assert.equal(backOf('make', 'cnt_1', 's2').href, '#/make/cnt_1?shot=s2');
  assert.equal(backOf('https://elsewhere.example', 'cnt_1', 's2').href, '#/plan/cnt_1');
  assert.equal(backOf('__proto__', 'cnt_1', 's2').href, '#/plan/cnt_1');
});

test('the capture names a source or a full address, and the words to start at only when he typed them', () => {
  assert.deepEqual(captureBody({ source: 's1', url: '', top: ' ' }), { sourceId: 's1' });
  assert.deepEqual(captureBody({ source: 'url', url: ' https://news.example/a ', top: 'Entry' }), { url: 'https://news.example/a', top: 'Entry' });
  assert.equal(captureBody({ source: 'url', url: 'news.example', top: '' }), null);
  assert.equal(captureBody({ source: '', url: '', top: '' }), null);
});
