// What each post template is for and what it can draw (data only: spec.js checks posts against it, the renderers
// and the AI prompt read it too). 'classic' is the look every post had before templates (design v3, 14 Oct).
//  - kinds: the post kinds the template suits (Breaking News only for news, Chat / Galti vs Sahi only for use-cases)
//  - types: the slide types it draws (cover first and cta last in every post)
//  - ctaInline: the call to action is drawn as a bar at the bottom of the last content slide (as in the preview),
//    not as a slide of its own
//  - cover: the extra cover parts it uses (options = quiz answers, context = the message the reader got,
//    photo / person = a real photo and a news person's cut-out)

const ALL_KINDS = Object.freeze(['news', 'daily', 'work']);

export const TEMPLATE_RULES = Object.freeze({
  classic: {
    kinds: ALL_KINDS, ctaInline: false, cover: [],
    types: ['cover', 'point', 'list', 'steps', 'prompt', 'stat', 'compare', 'table', 'shot', 'cta'],
  },
  breaking: {
    kinds: ['news'], ctaInline: true, cover: ['photo', 'person'],
    types: ['cover', 'quote', 'timeline', 'point', 'stat', 'lesson', 'list', 'shot', 'cta'],
  },
  // Newsroom: the dark, brand-coloured news look (design v4): a company logo plate, a big headline over a real photo, stat tiles, fact-check rows.
  newsroom: {
    kinds: ['news'], ctaInline: true, cover: ['photo'],
    types: ['cover', 'quote', 'timeline', 'point', 'stat', 'lesson', 'list', 'shot', 'cta'],
  },
  chat: {
    kinds: ['daily', 'work'], ctaInline: true, cover: ['context'],
    types: ['cover', 'chat', 'prompt', 'steps', 'point', 'list', 'shot', 'cta'],
  },
  quiz: {
    kinds: ALL_KINDS, ctaInline: false, cover: ['options'],
    types: ['cover', 'answer', 'list', 'point', 'stat', 'shot', 'cta'],
  },
  mistake: {
    kinds: ['daily', 'work'], ctaInline: true, cover: ['context'],
    types: ['cover', 'example', 'prompt', 'steps', 'list', 'shot', 'cta'],
  },
  top3: {
    kinds: ALL_KINDS, ctaInline: true, cover: [],
    types: ['cover', 'rank', 'list', 'point', 'shot', 'cta'],
  },
});

export const TEMPLATE_IDS = Object.freeze(Object.keys(TEMPLATE_RULES));

// "Auto": the templates that tell each kind of post best, best first. The first one the last two posts did not use
// wins, so the feed keeps changing its look (his 17 Oct complaint: "posts ek jaise dikhte hain").
export const AUTO_ORDER = Object.freeze({
  news: ['newsroom', 'breaking', 'quiz', 'classic'],
  daily: ['chat', 'quiz', 'top3', 'classic'],
  work: ['mistake', 'chat', 'top3', 'classic'],
});
