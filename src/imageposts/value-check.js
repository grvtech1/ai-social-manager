// Does the post deliver before he approves it? A short checklist from the slides alone (his 17 Oct ask: "value
// delivered, better information"): the hook stops the scroll, the cover says what you get, a use-case post SHOWS a real
// example and gives a copy-paste prompt, a news post says what it means for you with a sourced number, the end asks a
// question, every slide is short enough to read. Each miss says how to fix it. The few that make a post hollow
// (critical) send the AI back once while it writes; the rest are advice on the post page.
import { scoreHook, HOOK_PASS } from './hooks.js';
import { slideText } from './spec.js';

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
const YOU = /\b(aap|aapke|aapko|aapka|aapki|aapne|you|your)\b/i;

const wordsIn = (slide) => slideText(slide).join(' ').split(/\s+/).filter(Boolean).length;
const textOf = (slide) => slideText(slide).join(' ');

/**
 * { passed, total, items: [{ id, ok, label, fix, critical }], critical: [the critical misses] } for a valid post spec.
 */
export function valueCheck(spec) {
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
  add('hook', hook.score >= HOOK_PASS, 'Hook scroll rokta hai (number, "aap", sawaal ya asli fayda)',
    hook.notes.length ? `Hook: ${hook.notes.join('; ')}. Editor mein dusra hook chuno ya number/"aap"/sawaal daalo.` : 'Hook mein number, "aap" ya ek sawaal daalo, ya editor mein dusra hook chuno.');
  add('promise', Boolean(cover.sub || cover.options || cover.context), 'Cover batata hai post se kya milega', 'Cover ki chhoti line (sub) mein likho reader ko kya milega.');
  if (kind === 'news') {
    add('forYou', body.some((s) => s.type === 'lesson' || YOU.test(textOf(s))), 'News ka "aapke liye" matlab aur kya karein',
      'Ek slide jodo: is news ka aam aadmi ke liye kya matlab hai, aur kya karein ya kis cheez se bachein.', true);
    add('number', body.some((s) => s.type === 'stat' || ((s.sourceIds ?? []).length && /\d/.test(textOf(s)))), 'Ek pakka number, date ya price (source ke saath)',
      'Sources se ek number, date ya price slide par dikhao, uske sourceIds ke saath.');
    add('sources', (spec?.sources ?? []).length >= 2, 'Do ya zyada sources', 'Ho sake to ek aur bharosemand source jodo.');
  } else {
    if (can.example) {
      add('example', body.some((s) => EXAMPLE_TYPES.has(s.type)), 'Asli example dikhaya (sirf bataya nahi)',
        'Ek slide mein asli example dikhao: aaya hua message aur AI ka jawab, ya pehle vs AI ke saath (compare).', true);
    }
    if (can.prompt) {
      add('prompt', body.some((s) => s.type === 'prompt' && /\[[^\]]+\]/.test(s.prompt ?? '')), 'Copy-paste prompt, bharne wali jagah [brackets] mein',
        'Ek prompt slide do jisme reader apni details [square brackets] wali jagah bhare.', true);
    }
  }
  // A quiz's last slide gets "Comment mein likho: A ya B" from the app.
  add('comments', template === 'quiz' || Boolean(cta && /\?|comment/i.test(`${cta.headline ?? ''} ${cta.sub ?? ''}`)), 'Aakhir mein comment ke liye sawaal',
    'Aakhri slide par ek sawaal pucho jiska jawab log comment mein dein.');
  const longest = Math.max(0, ...body.map(wordsIn));
  add('readable', longest <= MAX_SLIDE_WORDS, `Har slide jaldi padhi jaaye (${MAX_SLIDE_WORDS} shabd tak)`,
    `Sabse lambi slide mein ${longest} shabd hain: chhota karo ya do slides mein baanto.`);
  if (template !== 'classic') {
    add('teasers', body.every((s) => s.type === 'shot' || s.teaser), 'Har slide agli slide ki taraf kheenchti hai (teaser)', 'Har beech wali slide par 2-4 shabd ka teaser do ("Sahi tareeka →").');
  }
  return { passed: items.filter((i) => i.ok).length, total: items.length, items, critical: items.filter((i) => !i.ok && i.critical) };
}
