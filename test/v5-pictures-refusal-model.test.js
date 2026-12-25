// UI3 step 9 (S4): a refused text in the page's own words, with the place. The app's validator words ("slides.0.hook: Too big: expected string to have
// <=80 characters") never reach the screen. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import { docOf, setCaption, setField } from '../public/v5/features/pictures/picture.doc.model.js';
import { fieldNotes, refusalOf } from '../public/v5/features/pictures/picture.refusal.model.js';

const slides = () => [
  { type: 'cover', hook: 'Hello', sub: 'There', badge: 'NEW' },
  { type: 'point', heading: 'Tool one', body: 'Line one' },
  { type: 'cta', heading: 'Follow', body: 'Now' },
];
const doc = () => docOf({ spec: { slides: slides(), caption: 'A caption that is long enough to pass', hashtags: ['#AI'] } });
const WORDS = /too big|too small|expected string|slides\.\d|<=|>=/i;

test('a line that is too long says the slide, the line and the count', () => {
  const long = setField(doc(), 0, 'hook', 'x'.repeat(92));
  const r = refusalOf('The post is not valid: slides.0.hook: Too big: expected string to have <=80 characters', long);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].text, 'Slide 1, Hook is too long: 92 of 80 characters');
  assert.equal(r.lines[0].short, 'Too long: 92 of 80 characters');
  assert.deepEqual(r.lines[0].field, 'slide-0-hook');
  assert.equal(r.text, 'Slide 1, Hook is too long: 92 of 80 characters.');
  assert.doesNotMatch(JSON.stringify(r), WORDS);
});

test('an empty line says it cannot be empty; a caption that is too short says its count; several refusals keep their order', () => {
  const empty = setField(doc(), 1, 'body', '');
  const r = refusalOf('The post is not valid: slides.1.body: Too small: expected string to have >=1 characters; caption: Too small: expected string to have >=20 characters', setCaption(empty, 'short'));
  assert.deepEqual(r.lines.map((l) => l.text), ['Slide 2, Text cannot be empty', 'The caption is too short: 5 of 20 characters']);
  assert.deepEqual(r.lines.map((l) => l.field), ['slide-1-body', 'caption']);
  assert.equal(r.text, 'Slide 2, Text cannot be empty. The caption is too short: 5 of 20 characters.');
  assert.doesNotMatch(JSON.stringify(r), WORDS);
});

test('a caption refusal from the caption route is read the same way; a link, a hashtag and a thing it does not know have plain words', () => {
  const caption = refusalOf('The caption is not valid: caption: contains a link (Instagram captions cannot link; name the source instead)', doc());
  assert.equal(caption.lines[0].text, 'The caption cannot have a link. Name the source instead.');
  const tag = refusalOf('The post is not valid: hashtags.0: hashtags are letters, digits or _ (2-40)', doc());
  assert.equal(tag.lines[0].field, 'hashtags');
  assert.match(tag.lines[0].text, /^Hashtags can have letters, digits and _ only/);
  const odd = refusalOf('The post is not valid: slides.0: the first slide must be the cover', doc());
  assert.equal(odd.lines[0].text, 'The app could not take this text. Look at it again and change it.');
  assert.equal(odd.lines[0].field, null);
  const nothing = refusalOf('Something else entirely', doc());
  assert.equal(nothing.lines[0].text, 'The app could not take this text. Look at it again and change it.');
});

test('one line of a list that is too long names the list, not a count it cannot know', () => {
  const withList = docOf({ spec: { slides: [{ type: 'cover', hook: 'Hello', sub: 'There', badge: 'NEW' }, { type: 'list', heading: 'Three', items: ['a', 'b', 'c'] }, { type: 'cta', headline: 'Follow', sub: 'Now' }], caption: 'A caption that is long enough to pass', hashtags: [] } });
  const r = refusalOf('The post is not valid: slides.1.items.2: Too big: expected string to have <=60 characters', withList);
  assert.doesNotMatch(r.lines[0].text, WORDS);
  assert.match(r.lines[0].text, /one line is too long \(up to 60 characters\)/);
});

test('fieldNotes: a count near the limit, the over-the-limit count in words, and the refusal at its own field', () => {
  const near = setField(doc(), 0, 'hook', 'x'.repeat(72));
  assert.deepEqual(fieldNotes(near, null)['slide-0-hook'], { text: '72 of 80 characters', bad: false });
  const over = setField(doc(), 0, 'hook', 'x'.repeat(92));
  assert.deepEqual(fieldNotes(over, null)['slide-0-hook'], { text: 'Too long: 92 of 80 characters', bad: true });
  assert.equal(fieldNotes(doc(), null)['slide-0-hook'], undefined, 'short text: no count, nothing to say');
  const refused = refusalOf('The post is not valid: slides.0.hook: Too big: expected string to have <=80 characters', over);
  assert.equal(fieldNotes(over, refused)['slide-0-hook'].text, 'Too long: 92 of 80 characters');
  const other = refusalOf('The post is not valid: caption: contains a link (Instagram captions cannot link; name the source instead)', doc());
  assert.equal(fieldNotes(doc(), other).caption.bad, true);
});

test('refusalOf: a sentence that already ends with a full stop does not get a second one', () => {
  for (const message of ['The post is not valid: caption: contains a link (Instagram captions cannot link)', 'The headline is too long', 'The post is not valid: hashtags.0: Invalid']) {
    const r = refusalOf(message, doc());
    assert.doesNotMatch(r.text, /\.\./, r.text);
    assert.match(r.text, /\.$/);
  }
});
