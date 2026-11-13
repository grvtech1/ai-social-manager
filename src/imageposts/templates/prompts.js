// What the AI is told to write for each post template: the template's story, slide by slide, with the limits the
// slides can hold, and a schema with only the slide types that template draws (fewer ways to go wrong; the full rules
// run in validateImagePost afterwards and come back as a precise "fix this" on the one retry).
import { z } from 'zod';

const s = z.string();
const opt = s.nullish();
const ids = z.array(s).nullish();

const AI_SLIDES = {
  cover: z.object({
    type: z.literal('cover'), badge: s, hook: s, sub: opt,
    options: z.array(s).nullish(),
    context: z.object({ type: s, from: s, role: opt, subject: opt, text: s, label: opt }).nullish(),
  }),
  point: z.object({ type: z.literal('point'), heading: s, body: s, sourceIds: ids, teaser: opt }),
  list: z.object({ type: z.literal('list'), heading: s, items: z.array(s), sourceIds: ids, teaser: opt }),
  steps: z.object({ type: z.literal('steps'), heading: s, steps: z.array(s), teaser: opt }),
  prompt: z.object({ type: z.literal('prompt'), label: s, prompt: s, note: opt, teaser: opt }),
  stat: z.object({ type: z.literal('stat'), value: s, label: s, sourceIds: ids, teaser: opt }),
  timeline: z.object({ type: z.literal('timeline'), heading: s, events: z.array(z.object({ when: s, text: s, key: z.boolean().nullish() })), sourceIds: ids, teaser: opt }),
  quote: z.object({ type: z.literal('quote'), heading: s, context: opt, quote: s, truthLabel: opt, truth: s, sourceIds: ids, teaser: opt }),
  lesson: z.object({ type: z.literal('lesson'), heading: s, statement: s, items: z.array(s), tone: opt, sourceIds: ids, teaser: opt }),
  chat: z.object({ type: z.literal('chat'), messages: z.array(z.object({ from: s, text: s, time: opt })), stamp: z.object({ text: s, tone: s }).nullish(), note: opt, teaser: opt }),
  answer: z.object({ type: z.literal('answer'), answer: s, word: s, body: s, sourceIds: ids, teaser: opt }),
  example: z.object({ type: z.literal('example'), tone: s, label: s, text: s, points: z.array(s), teaser: opt }),
  rank: z.object({ type: z.literal('rank'), rank: z.number(), kicker: s, name: s, tag: opt, why: s, sourceIds: ids, teaser: opt }),
  cta: z.object({ type: z.literal('cta'), headline: s, sub: opt }),
};

// The slide types the AI may write per template (photos and screenshots are added by him, never by the AI).
const WRITES = {
  breaking: ['cover', 'quote', 'timeline', 'point', 'stat', 'lesson', 'cta'],
  newsroom: ['cover', 'point', 'list', 'stat', 'timeline', 'lesson', 'cta'],
  chat: ['cover', 'chat', 'prompt', 'cta'],
  quiz: ['cover', 'answer', 'list', 'point', 'cta'],
  mistake: ['cover', 'example', 'prompt', 'cta'],
  top3: ['cover', 'rank', 'list', 'cta'],
};

/** The schema of the AI's answer for a template post (with its three cover hooks and, for news, a photo search). */
export function aiSchemaFor(template) {
  const types = WRITES[template];
  return z.object({
    title: s, slides: z.array(z.discriminatedUnion('type', types.map((t) => AI_SLIDES[t]))), caption: s, hashtags: z.array(s),
    hooks: z.array(s).nullish(), photoQuery: opt,
  });
}

const BADGE = { news: 'AI NEWS', daily: 'AI TRICK', work: 'OFFICE HACK' };
const COMMON = (kind) => [
  '- Stars: wrap only the 1-2 key words (1-3 words each) in *stars* where a step says so: they get a highlighter. Never star a whole sentence.',
  '- teaser: on every slide except the cover and the cta, 2-4 words (at most 22 characters) that make people swipe to the next slide and say what comes next ("Ye hua kaise?", "Sahi tareeka", "Prompt copy karo", "#2").',
  '- Slide text: no emoji, no links, no hashtags. Natural spoken Hinglish, short lines. No hype words.',
  kind === 'news'
    ? '- News: every fact on a slide (what happened, dates, numbers, names, prices) comes from the SOURCES and the slide lists their ids in sourceIds. Never invent anything the sources do not say.'
    : '- Use-case post: practical help that works in tools that exist today (ChatGPT, Gemini, Claude, Copilot). No news claims, no prices.',
];

const PLANS = {
  breaking: () => [
    'TEMPLATE: Breaking News (a newspaper page: a red BREAKING band, black headlines). 5-6 slides, in this order:',
    '1. cover: badge "AI NEWS"; hook = the headline, at most 8 words, ONE key word in *stars*; sub = the twist in at most 12 words.',
    '2. quote: heading "KYA HUA"; context = when and where in at most 6 words ("18 July 2026 · ek AI test"); quote = what someone said, wrote or claimed, at most 140 characters, the exact words in "double quotes"; truthLabel "SACH" (or "MATLAB" when it explains what the quote means); truth = what is really true, at most 130 characters, its key part in *stars*. If nobody said or claimed anything, write a point slide instead (heading "KYA HUA", body at most 35 words).',
    '3. timeline: heading "KAISE HUA"; 3-4 events in time order, each when = a date or moment in capitals, at most 14 characters ("18 JULY", "USI RAAT"), text at most 70 characters; exactly one event, the turning point, has key: true.',
    '4. (optional) point or stat: the one fact a normal user must know (heading 2-3 words in capitals).',
    '5. lesson: heading "AAPKE LIYE SABAK"; statement at most 80 characters with *stars* on its key word; 2-3 items, at most 40 characters each; tone "dont" for things to avoid, "do" for things to do, "info" for plain facts.',
    '6. cta: headline = one line for the black bar at the bottom of the lesson slide, at most 48 characters ("Save karo · AI agent wale dost ko bhejo"); sub null.',
  ],
  newsroom: (kind, language) => {
    const en = language === 'en';
    const say = (english, hinglish) => (en ? english : hinglish);
    return [
      `TEMPLATE: Newsroom (a dark, brand-coloured news look; the app adds the company logo and colour by itself, never write a logo or a colour). 5-6 slides, in this order. Language: ${en ? 'plain English' : 'natural Hinglish'}.`,
      '1. cover: badge = "BREAKING", "NEW MODEL" or "AI NEWS" (one of them, at most 12 characters); hook = the headline, at most 8 words, ONE key word in *stars*; sub = what changed and when, at most 14 words.',
      `2. point: heading "${say('What *happened*', 'Kya *hua*')}"; body at most 200 characters: the plain facts, in order; sourceIds.`,
      `3. list: heading "${say('Who and *what*', 'Kaun aur *kya*')}" (or what changed); 3 items written "Name: role" for people (the app draws their initials) or "Title: one short line" for things, each at most 70 characters; sourceIds.`,
      '4. stat: value = the one number from the sources that matters most, at most 8 characters ("$1.50", "2.5x", "11%+"); label = what it measures and who says so, at most 90 characters; sourceIds.',
      `5. lesson (the fact check): heading "${say('Confirmed vs *not stated*', 'Pakka vs *pata nahi*')}"; statement at most 70 characters; 2-3 items, each starting "${say('Confirmed:', 'Pakka:')}" for what the sources state or "${say('Not stated:', 'Pata nahi:')}" for what they do not, at most 46 characters each; tone "info"; sourceIds.`,
      '6. cta: headline = one line for the bar at the bottom of the last slide, at most 44 characters; sub null.',
      'Facts only from the SOURCES; a number, a name or a date that the sources do not give is never written. A claim made by a company or a report is written as theirs ("per NBC News", "Google says").',
    ];
  },
  chat: (kind) => [
    'TEMPLATE: Chat Screenshot (a phone chat: bubbles, ticks, a stamp). Story: a message the reader really gets → the wrong reply and what it costs → the prompt → the good reply the AI writes. 5 slides, in this order:',
    `1. cover: badge "${BADGE[kind]}"; context = { type "chat", from: who sends it, a person the audience knows (Chacha ji, Boss, Landlord, Client, Mummy), at most 24 characters; text: their message, at most 120 characters, the way they really write it }; hook = the question, at most 7 words, one *key* word; sub at most 10 words.`,
    '2. chat: messages = [their message again (from "in", time like "9:41 PM"), the typical wrong or rude reply (from "out", at most 60 characters, a minute later)]; stamp = { text: 2 words in capitals saying what that reply broke ("RISHTA KHARAB", "DEAL CANCEL"), at most 16 characters, tone "bad" }; note = the cost in at most 50 characters ("Gusse mein reply = 1 saal ki naraazgi").',
    '3. prompt: label "YE PROMPT COPY KARO"; prompt at most 280 characters, the parts the reader fills in written in [square brackets]; note = a tip, at most 90 characters (it works in ChatGPT, Claude, Gemini; what to check).',
    '4. chat: messages = [the good reply the prompt gives (from "out", at most 140 characters, warm and polite, time a minute later), their happy answer (from "in", at most 50 characters)]; stamp = { text like "RISHTA SAFE" or "DEAL PAKKI", tone "good" }.',
    '5. cta: headline = the save line for the green bar, at most 50 characters ("Save karo, agle awkward message pe kaam aayega"); sub = a question for the comments, at most 60 characters.',
  ],
  quiz: (kind) => [
    'TEMPLATE: Guess Karo (a quiz game show: yellow and black). People guess first, then swipe for the answer. 4-5 slides:',
    '1. cover: badge "GUESS KARO"; hook = a question with one clear answer, at most 9 words, one *key* word; sub null; options = 2 short answers in capitals, at most 10 characters each (["HAAN", "NAHI"] or two names); at most 4 options.',
    `2. answer: answer = the letter of the right option ("A" = the first option, "B" = the second); word = that answer in capitals, at most 10 characters; body = why, at most 160 characters, its key part in *stars*${kind === 'news' ? '; sourceIds' : ''}.`,
    `3. list: heading = the follow-up question, at most 6 words ("Free mein kya chalega?"); 3 items written "Title: one short line" (title at most 26 characters, the line at most 50)${kind === 'news' ? '; sourceIds' : ''}.`,
    '4. (optional) point: one more useful fact (heading at most 6 words, body at most 30 words).',
    '5. cta: headline "Aapne *sahi* guess kiya?" or a close variant, at most 40 characters; sub = a reason to follow, at most 28 characters ("roz 1 AI update"). The app adds "Comment mein likho: A ya B" from the options.',
  ],
  mistake: (kind) => [
    'TEMPLATE: Galti vs Sahi (an email app: the wrong reply marked in red, the right one in green). Story: a tricky message → the reply most people send, with 3 mistakes → the right reply → the prompt. 5 slides:',
    `1. cover: badge "${BADGE[kind]}"; context = { type "email" (or "chat"), from: the sender, at most 24 characters; role at most 20 ("Client", "Boss", "HR"); subject at most 40; text: their message, at most 140 characters; label: one urgency word in capitals ("URGENT") or null }; hook at most 9 words, one *key* word ("Aise email ka jawab *gusse* mein mat do"); sub at most 30 characters ("3 galtiyan + sahi reply").`,
    '2. example: tone "bad"; label "GALTI WALA REPLY"; text = the reply most people send, at most 200 characters, with EXACTLY 3 mistakes, each wrapped in *stars* (1-6 words), in reading order; points = 3 reasons, at most 40 characters each, one per mistake in the same order ("Zyada sorry = kamzor lagta hai").',
    '3. example: tone "good"; label "SAHI REPLY · AI KE SAATH"; text = the reply the prompt gives, at most 220 characters, its 2-3 best parts in *stars*; points = 3 short checks, at most 36 characters each ("Pakki date aur time").',
    '4. prompt: label "YE PROMPT COPY KARO"; prompt at most 280 characters with the fill-in parts in [square brackets]; note = a tip, at most 90 characters.',
    '5. cta: headline = the save line for the dark bar, at most 50 characters; sub = a share line, at most 40 characters ("Office group mein share karo").',
  ],
  top3: (kind) => [
    'TEMPLATE: Top 3 Countdown (a new colour on every slide: #3, then #2, then #1). 6 slides:',
    '1. cover: badge "TOP 3"; hook at most 7 words, one *key* phrase ("Kaunsa AI *kis kaam* ka?"); sub at most 12 words, saying what #1 is best at without naming it.',
    `2-4. rank slides counting down: rank 3, then rank 2, then rank 1. Each: kicker = what it is best for, in capitals, at most 34 characters; name = the real product, model or trick name, at most 22 characters (the app shows its logo); tag = ${kind === 'news' ? 'its price or plan from the sources' : '"Free" or "Free bhi, Pro bhi" (no prices in use-case posts)'}, at most 34 characters; why at most 90 characters with *stars*${kind === 'news' ? '; sourceIds on every rank' : ''}.`,
    '5. list: heading at most 8 words with one *key* word (a closing tip: "Paise dene se pehle *free* mein try karo"); 3 items written "Title: one short line".',
    '6. cta: headline = a comment question for the navy bar, at most 46 characters ("Aapka pick? Comment mein 1, 2 ya 3"); sub null.',
  ],
};

/** The SLIDES part of the AI's instructions for a template post. */
export function templatePromptLines(post) {
  return [...PLANS[post.template](post.kind, post.language), 'RULES', ...COMMON(post.kind)];
}
