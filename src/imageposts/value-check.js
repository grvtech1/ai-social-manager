// Does the post deliver before he approves it? A short checklist from the slides alone (his 17 Oct ask: "value
// delivered, better information"): the hook stops the scroll, the cover says what you get, a use-case post SHOWS a real
// example and gives a copy-paste prompt, a news post says what it means for you with a sourced number, the end asks a
// question, every slide is short enough to read. Each miss says how to fix it. The few that make a post hollow
// (critical) send the AI back once while it writes; the rest are advice on the post page.
import { scoreHook, HOOK_PASS } from './hooks.js';
import { slideText } from './spec.js';
import { GUIDE_CHECKS } from './guide.js';
import { numbersNotInSource } from './slide-numbers.js';

// Slides that show instead of tell: a real chat, the wrong vs right reply, before vs after, a real screenshot, the answer.
const EXAMPLE_TYPES = new Set(['chat', 'example', 'compare', 'shot', 'answer']);
// What each look can draw that these checks ask for (a quiz or top 3 has no prompt slide; top 3 ranks, it has no example).
const CAN = Object.freeze({
  classic: { example: true, prompt: true },
  breaking: { example: false, prompt: false },
  chat: { example: true, prompt: true },
  quiz: { example: true, prompt: false },
  mistake: { example: true, prompt: true },
  top3: { example: false, prompt: false },
});
export const MAX_SLIDE_WORDS = 45;
const YOU = /\b(aap|aapke|aapko|aapka|aapki|aapne|you|your)\b/i; // hinglish-ok: Hinglish second-person pronoun detection

const wordsIn = (slide) => slideText(slide).join(' ').split(/\s+/).filter(Boolean).length;
const textOf = (slide) => slideText(slide).join(' ');

/**
 * { passed, total, items: [{ id, ok, label, fix, critical }], critical: [the critical misses] } for a valid post spec.
 * evidence: the saved rows of a news post's sources; without them its numbers are not compared.
 */
export function valueCheck(spec, { evidence = [] } = {}) {
  const slides = spec?.slides ?? [];
  const kind = spec?.kind ?? 'daily';
  const template = spec?.template ?? 'classic';
  const can = CAN[template] ?? CAN.classic;
  const cover = slides[0]?.type === 'cover' ? slides[0] : {};
  const cta = slides.at(-1)?.type === 'cta' ? slides.at(-1) : null;
  const body = slides.slice(1, cta ? -1 : undefined);
  const items = [];
  const add = (id, ok, label, fix, critical = false) => items.push({ id, ok: Boolean(ok), label, fix: ok ? null : fix, critical });

  const hook = scoreHook(cover.hook ?? '', { kind, template });
  add('hook', hook.score >= HOOK_PASS, 'Hook stops the scroll (number, "you", question or real benefit)',
    hook.notes.length ? `Hook: ${hook.notes.join('; ')}. Pick another hook in the editor or add a number / "you" / a question.` : 'Add a number, "you" or a question to the hook, or pick another in the editor.');
  add('promise', Boolean(cover.sub || cover.options || cover.context), 'Cover says what the post gives the reader', 'Write what the reader gets in the short cover line (sub).');
  if (kind === 'news') {
    add('forYou', body.some((s) => s.type === 'lesson' || YOU.test(textOf(s))), 'News: "what it means for you" and what to do',
      'Add a slide: what this news means for the average person, and what to do or avoid.', true);
    add('number', body.some((s) => s.type === 'stat' || ((s.sourceIds ?? []).length && /\d/.test(textOf(s)))), 'A solid number, date or price (with a source)',
      'Show a number, date or price from your sources on a slide, with its sourceIds.');
    if (evidence.length) {
      const strange = numbersNotInSource(spec, evidence);
      add('slideNumbers', !strange.length, 'Every number on a slide is in its source',
        strange.map((n) => `Slide ${n.slide} says ${n.said}${n.sure ? ', but its source does not. Write the number of the source, or take it out.' : n.whole ? '. That was not found in its source: look at the source.' : ', but the saved part of its source does not. Look at the source.'}`).join(' '), strange.some((n) => n.sure));
    }
    add('sources', (spec?.sources ?? []).length >= 2, 'Two or more sources', 'Add one more reliable source if you can.');
  } else {
    if (can.example) {
      add('example', body.some((s) => EXAMPLE_TYPES.has(s.type)), 'A real example shown (not just described)',
        'Show a real example on a slide: an incoming message and the AI reply, or before vs with AI (compare).', true);
    }
    // a short guide has no prompt slide (it is question, examples, how to choose, caveat)
    if (can.prompt && !spec?.guide) {
      add('prompt', body.some((s) => s.type === 'prompt' && /\[[^\]]+\]/.test(s.prompt ?? '')), 'A copy-paste prompt with [bracket] placeholders',
        'Add a prompt slide where the reader fills in their own details in [square brackets].', true);
    }
  }
  // A quiz's last slide gets "Comment mein likho: A ya B" from the app.
  add('comments', template === 'quiz' || Boolean(cta && /\?|comment/i.test(`${cta.headline ?? ''} ${cta.sub ?? ''}`)), 'A question at the end to invite comments',
    'Ask a question on the last slide that people can answer in the comments.');
  const longest = Math.max(0, ...body.map(wordsIn));
  add('readable', longest <= MAX_SLIDE_WORDS, `Every slide can be read quickly (up to ${MAX_SLIDE_WORDS} words)`,
    `Longest slide has ${longest} words: shorten it or split across two slides.`);
  if (template !== 'classic') {
    add('teasers', body.every((s) => s.type === 'shot' || s.teaser), 'Each slide pulls toward the next (teaser)', 'Add a 2–4 word teaser on each middle slide ("Right way →").');
  }
  // A short guide's outline: server-hard (guide.js), so each miss is critical and says the plain sentence as its fix.
  if (spec?.guide) for (const c of GUIDE_CHECKS) add(`guide-${c.id}`, c.ok(spec), c.label, c.sentence(spec), true);
  return { passed: items.filter((i) => i.ok).length, total: items.length, items, critical: items.filter((i) => !i.ok && i.critical) };
}
