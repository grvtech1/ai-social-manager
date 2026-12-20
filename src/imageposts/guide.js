// The short swipe guide (Phase 09 D2): six authored slides, the app's own marker `guide: true`. These checks are the
// guide's outline, and they are hard: approve and every publish route refuse a guide that fails one. Pure: no database,
// no drawing, no settings, so a files-only check can use it. Phone size is not here (phone-check.js, advice only).

export const GUIDE_SLIDES = 6;
const CAVEAT_AT = 4;   // slide 5: what can go wrong

/** The five outline checks: `ok(spec)` and, when it fails, the plain sentence. `label` is the line the Checks list shows. */
export const GUIDE_CHECKS = Object.freeze([
  { id: 'count', label: 'The guide has 6 slides', ok: (s) => s.slides.length === GUIDE_SLIDES, sentence: (s) => `A guide has ${GUIDE_SLIDES} slides. This one has ${s.slides.length}.` },
  { id: 'caveat', label: 'Slide 5 says what can go wrong (the caveat)', ok: (s) => s.slides[CAVEAT_AT]?.type === 'point', sentence: () => 'Slide 5 should say what can go wrong (the caveat).' },
  {
    id: 'examples', label: 'The examples come before the caveat',
    ok: (s) => { const at = s.slides.findIndex((x) => x.type === 'list'); return at >= 0 && at < CAVEAT_AT; },
    sentence: (s) => (s.slides.some((x) => x.type === 'list') ? 'The examples come after the caveat. Move them up.' : 'Add the examples (a list) before the caveat.'),
  },
  {
    id: 'source', label: 'A news guide names its source',
    ok: (s) => s.kind !== 'news' || (s.sources ?? []).some((src) => s.slides.some((x) => (x.sourceIds ?? []).includes(src.id))),
    sentence: () => 'Add the source the news came from.',
  },
  { id: 'cta', label: 'The last slide tells people what to do next', ok: (s) => s.slides.at(-1)?.type === 'cta', sentence: () => 'The last slide should tell people what to do next.' },
]);

/** What is wrong with a guide's outline: [{ id, sentence }], in the order above; [] when it is whole. */
export const guideHardIssues = (spec) => GUIDE_CHECKS.filter((c) => !c.ok(spec)).map((c) => ({ id: c.id, sentence: c.sentence(spec) }));
