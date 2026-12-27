// Small letters: the app numbers pictures, his words are on slides. Which slide a note is about, that the note is the press only when he can write, and
// the guide that may be approved with small letters. Pure models and views.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldFor, slideOfPicture, smallLetters, smallOnPhone } from '../public/v5/features/pictures/small.model.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { pictureView } from '../public/v5/features/pictures/picture.view.js';
import { decide } from '../public/v5/features/pictures/picture.decide.model.js';
import { barView } from '../public/v5/features/pictures/picture.decide.view.js';
import { IDLE } from '../public/v5/features/pictures/picture.flow.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const slides = [{ type: 'cover' }, { type: 'point' }, { type: 'cta' }];
const file = (type, n) => ({ n, type, jpg: `/files/media/p/${n}.jpg` });
const news = (extra = {}) => ({ id: 'ip_a', title: 'Made up', state: 'review', spec: { slides }, slideFiles: [file('cover', 1), file('point', 2), file('sources', 3), file('cta', 4)], ...extra });

test('pictures are not slides: the Sources page has no words of his, the slide after it is the third slide', () => {
  assert.equal(slideOfPicture(news(), 1), 0);
  assert.equal(slideOfPicture(news(), 2), 1);
  assert.equal(slideOfPicture(news(), 3), null);
  assert.equal(slideOfPicture(news(), 4), 2);
  assert.equal(slideOfPicture(news(), 9), null);
  // the last slide drawn as a bar: the last picture is the slide before it
  assert.equal(slideOfPicture({ spec: { slides }, slideFiles: [file('cover', 1), file('point', 2)] }, 2), 1);
});

test('the notes of the drawing and of the phone check become rows; another shape stays as written', () => {
  const rows = smallLetters(news({ renderIssues: ['slide 4: heading', 'something else', ''], phoneCheck: { issues: [{ slide: 2, element: 'heading', kind: 'size', sentence: 'On a phone it is too small.' }] } }));
  assert.deepEqual(rows.map((r) => [r.slide, r.picture, r.part]), [[2, 3, 'heading'], [null, 0, ''], [1, 1, 'heading']]);
  assert.equal(rows[1].issue, 'something else');
  assert.equal(fieldFor([{ key: 'hook', label: 'Hook' }, { key: 'heading', label: 'Heading' }], 'heading'), 'heading');
  assert.equal(fieldFor([{ key: 'hook', label: 'Hook' }], 'number'), 'hook');
  assert.equal(fieldFor([], 'number'), null);
});

test('the note is the press only when he can write, and only when there are words of his on that picture', () => {
  const m = pictureModel(news({ renderIssues: ['slide 2: heading', 'slide 3: label'] }));
  const can = String(pictureView(m, { edit: { canWrite: true } }));
  assert.equal((can.match(/data-small=/g) ?? []).length, 1);
  assert.ok(can.includes(MORE.small.press));
  assert.ok(!String(pictureView(m, { edit: { canWrite: false } })).includes('data-small='));
});

test('a short guide with small letters: Approve waits and says why, and he may approve all the same; a post that is not a guide never waits', () => {
  const issues = [{ slide: 2, element: 'heading', kind: 'size', sentence: 'On a phone the heading on slide 2 is too small.' }];
  const guide = news({ spec: { slides, guide: true }, undoSteps: 0, phoneCheck: { issues } });
  const c = decide(guide, pictureModel(guide));
  assert.equal(c.main.disabled, true);
  assert.equal(c.main.anyway, true);
  assert.equal(c.main.reason, issues[0].sentence);
  assert.ok(String(barView(c, IDLE)).includes('data-pic="anyway"'));
  const plain = news({ renderIssues: ['slide 2: heading'] });
  assert.equal(decide(plain, pictureModel(plain)).main.disabled, false);
  assert.ok(!String(barView(decide(plain, pictureModel(plain)), IDLE)).includes('data-pic="anyway"'));
  // words not saved yet come first
  assert.equal(decide(guide, pictureModel(guide), { blocked: 'Wait' }).main.anyway, undefined);
  const broken = { ...guide, value: { items: [{ id: 'guide-caveat', ok: false, fix: 'Add the caveat.' }] } };
  assert.equal(smallOnPhone(broken), '');
});
