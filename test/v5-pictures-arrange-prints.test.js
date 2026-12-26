// "Change the slides", the pictures: which drawn picture belongs to which slide. The files are named the way the server draws them (src/imageposts/slides.js):
// some looks draw the last slide as a bar on the one before it, a Classic news post has a Sources page. A slide keeps its picture when it moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATE_SAMPLES, CLASSIC_SAMPLE } from '../src/imageposts/templates/samples.js';
import { slidesForPost } from '../src/imageposts/slides.js';
import { asLeft, deskOf, keptSlides, pictureAt, picturesOf, shownOf, wordsOf } from '../public/v5/features/pictures/arrange.prints.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { copied, moved, moveProblem, without } from '../public/v5/features/pictures/arrange.model.js';
import { docOf, fieldsOf, setField } from '../public/v5/features/pictures/picture.doc.model.js';

const NEWS_CLASSIC = Object.freeze({ ...CLASSIC_SAMPLE, kind: 'news', sources: [{ id: 's1', url: 'https://example.org/a', publisher: 'Example', title: 'A made up story' }] });
const SAMPLES = Object.freeze({ ...TEMPLATE_SAMPLES, classic: CLASSIC_SAMPLE, 'classic news': NEWS_CLASSIC });
const jpg = (n) => `/files/image-posts/ip_x1/r1/slide-${n}.jpg`;
/** A post as GET /api/image-posts/:id answers it once it is drawn. */
const drawn = (spec) => ({ id: 'ip_x1', state: 'review', job: null, spec, slideFiles: slidesForPost(spec).map((s, i) => ({ n: i + 1, type: s.type, jpg: jpg(i + 1), png: null })) });
const lookOf = (spec) => spec.template;

for (const [name, spec] of Object.entries(SAMPLES)) {
  test(`${name}: every slide has the picture that was drawn from it, and keeps it when it moves`, () => {
    const raw = drawn(spec);
    const doc = docOf(raw);
    const shown = shownOf(raw);
    const pictures = picturesOf(doc, shown);
    const files = slidesForPost(spec);
    doc.slides.forEach((s, i) => {
      const at = files.findIndex((f) => f === spec.slides[i] || (f.ctaBar && i === spec.slides.length - 2));
      assert.equal(pictures[i], at < 0 ? null : jpg(at + 1), `slide ${i + 1} (${s.type})`);
    });
    assert.equal(shown.joined, files.some((f) => f.ctaBar), 'the last slide is a bar only where the look draws it so');
    assert.equal(shown.sources, name === 'classic news' ? jpg(files.length - 1) : null);
    for (let from = 1; from < doc.slides.length - 1; from += 1) {
      for (let to = 1; to < doc.slides.length - 1; to += 1) {
        if (from === to || moveProblem(doc, lookOf(spec), from, to)) continue;
        const next = moved(doc, from, to);
        assert.equal(picturesOf(next, shown)[to], pictures[from], `the picture goes with slide ${from + 1} to ${to + 1}`);
        assert.deepEqual([...picturesOf(next, shown)].sort(), [...pictures].sort(), 'no picture is lost or used twice');
      }
    }
  });
}

test('a copy shows the picture of its slide, changed words keep the old picture until the new one is there', () => {
  const spec = SAMPLES.breaking;
  const raw = drawn(spec);
  const doc = docOf(raw);
  const shown = shownOf(raw);
  const pictures = picturesOf(doc, shown);
  const twice = picturesOf(copied(doc, 1), shown);
  assert.deepEqual(twice.slice(0, 4), [pictures[0], pictures[1], pictures[1], pictures[2]]);
  assert.deepEqual(picturesOf(setField(doc, 0, 'hook', 'Other words'), shown), pictures);
  const less = picturesOf(without(doc, 1), shown);
  assert.equal(less.includes(pictures[1]), false);
});

test('a post without pictures has none: the slides are named by their words', () => {
  const spec = SAMPLES.breaking;
  const raw = { ...drawn(spec), slideFiles: [] };
  const doc = docOf(raw);
  assert.equal(shownOf(raw), null);
  assert.deepEqual(picturesOf(doc, null), doc.slides.map(() => null));
  assert.equal(wordsOf(doc, 0), spec.slides[0].hook.replace(/\*/g, ''), 'the headline, without its stars');
  const desk = deskOf({ doc, look: 'breaking', shown: null, at: 0, drawing: true });
  assert.equal(desk.slides.at(-1).joined, false, 'nothing is known about a bar before the first drawing');
  assert.equal(desk.drawing, true);
});

test('a file of another kind or outside the app\u2019s own folder is never shown for a slide', () => {
  const spec = SAMPLES.breaking;
  const raw = drawn(spec);
  const wrong = { ...raw, slideFiles: raw.slideFiles.map((f, i) => (i === 0 ? { ...f, type: 'stat' } : f)) };
  assert.equal(picturesOf(docOf(wrong), shownOf(wrong))[0], null);
  const outside = { ...raw, slideFiles: raw.slideFiles.map((f) => ({ ...f, jpg: 'https://example.org/x.jpg' })) };
  assert.equal(shownOf(outside), null);
});

test('while the post is drawn again the page shows the last pictures in the order the post has now', () => {
  const spec = NEWS_CLASSIC;
  const raw = drawn(spec);
  const doc = docOf(raw);
  const shown = shownOf(raw);
  const keep = raw.slideFiles.map((f, i) => ({ n: i + 1, src: f.jpg, alt: `words ${i + 1}` }));
  assert.equal(keptSlides(doc, shown, keep), keep, 'the same order: the very same slides, with their words');
  const next = keptSlides(moved(doc, 1, 2), shown, keep);
  assert.deepEqual(next.map((s) => s.src), [jpg(1), jpg(3), jpg(2), jpg(4), jpg(5)], 'the Sources page stays before the last slide');
  assert.deepEqual(next.map((s) => s.n), [1, 2, 3, 4, 5]);
  assert.equal(keptSlides(null, shown, keep), keep);
  assert.equal(keptSlides(doc, null, keep), keep);
});

for (const [name, spec] of Object.entries(SAMPLES)) {
  test(`${name}: done with the slides: the post shows the picture of the slide that was in his hand`, () => {
    const files = slidesForPost(spec);
    spec.slides.forEach((slide, i) => {
      const f = files[pictureAt(i, spec.slides.length, files.length)];
      assert.ok(f === slide || f.ctaBar, `slide ${i + 1} (${slide.type}): ${f.type}`);
    });
    assert.equal(pictureAt(0, spec.slides.length, 0), 0, 'no pictures yet');
  });
}

test('done with the slides: they stand in the order he left, with the pictures they have, until the app has his change', () => {
  const raw = drawn(NEWS_CLASSIC);
  const doc = docOf(raw);
  const shown = shownOf(raw);
  const model = pictureModel(raw);
  assert.equal(asLeft(model, doc, doc, shown), model, 'nothing changed: the very same page');
  assert.equal(asLeft(model, doc, setField(doc, 1, fieldsOf(doc, 1)[0].key, 'Other words'), shown), model, 'other words keep the pictures as they are');
  const left = asLeft(model, doc, moved(doc, 1, 2), shown);
  assert.deepEqual(left.slides.map((s) => s.src), [jpg(1), jpg(3), jpg(2), jpg(4), jpg(5)]);
  assert.deepEqual([left.total, left.dimmed, left.word], [5, true, model.word]);
  assert.equal(asLeft(model, doc, copied(doc, 1), shown).total, 6);
  assert.equal(asLeft(model, null, doc, shown), model);
  assert.equal(asLeft(model, doc, null, shown), model);
});

test('the desk: every print has a mark of its own that goes with it, the picked one says what it may do', () => {
  const spec = SAMPLES.mistake;
  const raw = drawn(spec);
  const doc = docOf(raw);
  const shown = shownOf(raw);
  const desk = deskOf({ doc, look: 'mistake', shown, at: 3, drawing: false });
  const ids = desk.slides.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => /^pic-pr-[0-9a-z]+-\d$/.test(id)));
  assert.equal(desk.slides.at(-1).joined, true);
  assert.deepEqual(desk.slides.filter((s) => s.picked).map((s) => s.n), [4]);
  assert.equal(desk.picked.n, 4);
  const next = deskOf({ doc: moved(doc, 3, 1), look: 'mistake', shown, at: 1, drawing: true });
  assert.equal(next.slides[1].id, ids[3], 'the same mark in its new place');
  const twice = deskOf({ doc: copied(doc, 3), look: 'mistake', shown, at: 4, drawing: true });
  assert.equal(new Set(twice.slides.map((s) => s.id)).size, twice.slides.length, 'a copy has a mark of its own');
});
