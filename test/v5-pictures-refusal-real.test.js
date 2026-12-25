// UI3 step 9 (S4): the refusals the app really gives, said with the slide and the box. The messages are made by the app's own validator (not typed
// by hand), from the documents the page really sends (a cleared line goes as null), so the words cannot drift from what the server says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { docOf, setField } from '../public/v5/features/pictures/picture.doc.model.js';
import { fieldNotes, refusalOf } from '../public/v5/features/pictures/picture.refusal.model.js';
import { validateImagePost } from '../src/imageposts/spec.js';

const slides = () => [
  { type: 'cover', badge: 'NEW', hook: 'A hook line', sub: 'Sub' },
  { type: 'point', heading: 'Tool one', body: 'Line one' },
  { type: 'list', heading: 'Three things', items: ['One', 'Two', 'Three'] },
  { type: 'cta', headline: 'Follow', sub: 'Now' },
];
const doc = () => docOf({ spec: { slides: slides(), caption: 'A caption that is long enough to pass', hashtags: ['#AI'] } });
const WORDS = /too big|too small|expected|received|invalid input|null|slides\.\d|<=|>=|contains an/i;

/** What the app answers (422) for this document, as the page gets it. */
function theApp(d) {
  const checked = validateImagePost({ kind: 'daily', title: 'A title', language: 'en', slides: d.slides, caption: d.caption, hashtags: d.hashtags });
  assert.equal(checked.ok, false, 'the app refuses this document');
  return `The post is not valid: ${checked.issues.join('; ')}`;
}
const said = (d) => refusalOf(theApp(d), d);

const CASES = [
  ['a cleared required line (the page sends null)', () => setField(doc(), 1, 'body', ''), 'slide-1-body', 'Slide 2, Text cannot be empty', 'This cannot be empty'],
  ['a cleared heading', () => setField(doc(), 1, 'heading', ''), 'slide-1-heading', 'Slide 2, Headline cannot be empty', 'This cannot be empty'],
  ['a cleared badge', () => setField(doc(), 0, 'badge', ''), 'slide-0-badge', 'Slide 1, Badge cannot be empty', 'This cannot be empty'],
  ['an emoji in a line', () => setField(doc(), 1, 'body', 'Hello \u{1F600}'), 'slide-1-body', 'Slide 2, Text has an emoji. The picture cannot draw it. Remove it', 'Has an emoji. Remove it'],
  ['a link in a line', () => setField(doc(), 1, 'body', 'see www.example.com'), 'slide-1-body', 'Slide 2, Text has a link. Put the source in the caption instead', 'Has a link. Use the caption'],
  ['a list with one item', () => setField(doc(), 2, 'items', 'One'), 'slide-2-items', 'Slide 3, Items needs at least 2 lines (it has 1)', 'Needs at least 2 lines'],
  ['a list with no item', () => setField(doc(), 2, 'items', ''), 'slide-2-items', 'Slide 3, Items needs at least 2 lines (it has 0)', 'Needs at least 2 lines'],
  ['a list with too many items', () => setField(doc(), 2, 'items', 'a\nb\nc\nd\ne'), 'slide-2-items', 'Slide 3, Items can have 4 lines at most (it has 5)', 'Up to 4 lines'],
  ['one line of a list that is too long', () => setField(doc(), 2, 'items', 'One\n' + 'x'.repeat(90)), 'slide-2-items', 'Slide 3, Items: one line is too long (up to 80 characters)', 'Items: one line is too long (up to 80 characters)'],
  ['an emoji in one line of a list', () => setField(doc(), 2, 'items', 'One\nTwo \u{1F600}'), 'slide-2-items', 'Slide 3, Items has an emoji. The picture cannot draw it. Remove it', 'Has an emoji. Remove it'],
];

for (const [name, make, field, text, short] of CASES) {
  test(`the app's own answer for ${name} names the slide and the box and says what to do`, () => {
    const d = make();
    const r = said(d);
    assert.equal(r.lines.length, 1, JSON.stringify(r.lines));
    assert.equal(r.lines[0].field, field);
    assert.equal(r.lines[0].text, text);
    assert.equal(r.lines[0].short, short);
    assert.doesNotMatch(JSON.stringify(r), WORDS);
    assert.equal(fieldNotes(d, r)[field].text, short, 'and it is said at that box');
  });
}

test('a refusal for a box the page does not know still names the slide', () => {
  const r = refusalOf('The post is not valid: slides.1.mystery: Invalid input', doc());
  assert.equal(r.lines[0].text, 'Slide 2 could not be taken. Look at it and change it');
  assert.equal(r.lines[0].field, null);
});
