// Shared by the tests of Phase 09 D2 (the short swipe guide): a six-slide guide, its news twin, and the plain sentences
// the server answers with. Synthetic text only.

/** A guide of six authored slides: cover, question, examples (four), how to choose, caveat, call to action. */
export const GUIDE = Object.freeze({
  kind: 'daily', template: 'classic', language: 'hinglish', title: 'ChatGPT ya Gemini: kaunsa chunein',
  slides: [
    { type: 'cover', badge: 'AI TRICK', hook: '*ChatGPT* ya Gemini: kaunsa chunein?', sub: '4 examples aur ek simple rule' },
    { type: 'point', heading: 'Pehle ye sawal poochho', body: 'Aapko *email likhna* hai ya *data samajhna* hai?' },
    { type: 'list', heading: 'Examples dekhiye', items: ['Email reply: *ChatGPT* se likhwao', 'Photo se text: *Gemini* se nikalwao', 'Trip plan: dono se poochho', 'Notes ka summary: jo app khula ho'] },
    { type: 'compare', heading: 'Kaise chunein', beforeLabel: 'Pehle', before: 'Dono try karo, 5 minute lagao', afterLabel: 'Phir', after: 'Jo jawab saaf mile, wahi rakho' },
    { type: 'point', heading: 'Dhyan rakhein', body: 'AI galat bhi ho sakta hai. Zaroori baat khud *check* karo.' },
    { type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Aap kaunsa use karte ho? Comment karo' },
  ],
  caption: 'ChatGPT ya Gemini, kaunsa kab chunein? Chhota guide: sawal, examples aur ek simple rule. Aap kaunsa use karte ho?',
  hashtags: ['#AI', '#ChatGPT'],
  guide: true,
});

/** The same guide as news: its facts cite the source (the app draws a Sources page too, so 7 pictures). */
export const NEWS_GUIDE = Object.freeze({
  ...GUIDE, kind: 'news',
  slides: GUIDE.slides.map((s, i) => (i === 0 ? { ...s, badge: 'AI NEWS' } : [1, 2, 4].includes(i) ? { ...s, sourceIds: ['s1'] } : s)),
  sources: [{ id: 's1', url: 'https://blog.google/x', publisher: 'Google', title: 'Gemini in Gmail drafts replies', evidenceId: 'ev_gmail01' }],
});

/** A copy of `spec` with its slides changed by `change(slides)`. */
export const withSlides = (spec, change) => ({ ...spec, slides: change([...spec.slides]) });
export const without = (spec, at) => withSlides(spec, (s) => s.filter((_, i) => i !== at));
export const replaceAt = (spec, at, slide) => withSlides(spec, (s) => s.map((x, i) => (i === at ? slide : x)));

export const SENTENCES = Object.freeze({
  count: (n) => `A guide has 6 slides. This one has ${n}.`,
  caveat: 'Slide 5 should say what can go wrong (the caveat).',
  examples: 'The examples come after the caveat. Move them up.',
  noExamples: 'Add the examples (a list) before the caveat.',
  source: 'Add the source the news came from.',
  cta: 'The last slide should tell people what to do next.',
});

/** A slide that is not a caveat (slide 5 as steps), so only the caveat sentence fails. */
export const NOT_A_CAVEAT = Object.freeze({ type: 'steps', heading: 'Kaise karein', steps: ['Pehla kadam', 'Doosra kadam'] });
