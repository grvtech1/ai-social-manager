// Drawing a slide in its post template. Each template module (breaking, chat, quiz, mistake, top3) gives its theme
// (background, header colours) and one drawing function per slide type; this file adds the brand header, the footer
// row (source chip + teaser) and, where the template says so, the call to action as a bar on the last slide.
import * as breaking from './breaking.js';
import * as chat from './chat.js';
import * as quiz from './quiz.js';
import * as mistake from './mistake.js';
import * as top3 from './top3.js';
import { TEMPLATE_RULES } from './rules.js';
import { W, H, FOOT, FOOT_ROOM, header, footerRow, templateDefs } from './frame.js';

const MODULES = Object.freeze({ breaking, chat, quiz, mistake, top3 });

/** What the template picker shows: name, when to use it, and the post kinds it suits. */
export const TEMPLATE_INFO = Object.freeze([
  { id: 'breaking', name: 'Breaking News', help: 'Akhbaar jaisa: laal BREAKING patti, kya hua → kaise hua → sabak. Badi AI news ke liye.' },
  { id: 'chat', name: 'Chat Screenshot', help: 'Phone ki chat: galat reply → prompt → AI ka sahi reply. Roz ke messages ke liye.' },
  { id: 'quiz', name: 'Guess Karo (Quiz)', help: 'Peela-kaala game show: sawaal, A/B, phir jawab. Comments badhate hain.' },
  { id: 'mistake', name: 'Galti vs Sahi', help: 'Galat reply ki 3 galtiyan, phir sahi reply aur prompt. Office hacks ke liye.' },
  { id: 'top3', name: 'Top 3 Countdown', help: 'Har slide naya rang: #3 → #2 → #1. Comparison aur "kaunsa lein" ke liye.' },
  { id: 'classic', name: 'Classic', help: 'Pehle wala look: gradient cover, safed cards.' },
].map((t) => ({ ...t, kinds: TEMPLATE_RULES[t.id].kinds })));

export const isTemplated = (post) => Boolean(post?.template && post.template !== 'classic');

/** The slides as drawn: where the template draws the call to action as a bar, it rides on the last content slide. */
export function templateSlides(post) {
  if (!TEMPLATE_RULES[post.template].ctaInline) return [...post.slides];
  return [...post.slides.slice(0, -2), { ...post.slides.at(-2), ctaBar: post.slides.at(-1) }];
}

/** One template slide as SVG: { svg, overflow }. */
export function renderTemplateSlideSvg({ slide, post, settings, index, total, creator = null, avatar = null, shots = {} }) {
  const mod = MODULES[post.template];
  if (!mod) throw new Error(`Unknown post template ${post.template}`);
  const th = mod.theme(slide, index, post);
  const teaser = mod.teaserColor ? { ...th, teaser: mod.teaserColor(slide) } : th;
  const bar = slide.ctaBar ? mod.cta(slide.ctaBar, { post, settings, index, total }) : null;
  const floor = bar ? bar.top - 40 : FOOT - FOOT_ROOM;
  const ctx = { post, settings, index, total, creator, avatar, shots, floor };
  let res;
  if (slide.type === 'cta') {
    if (!mod.ctaSlide) throw new Error(`The ${post.template} template draws its call to action on the last slide`);
    res = mod.ctaSlide(slide, ctx);
  } else {
    const fn = mod.draw[slide.type];
    if (!fn) throw new Error(`The ${post.template} template cannot draw a ${slide.type} slide`);
    res = fn(slide, ctx);
  }
  const overflow = [...res.overflow, ...(bar?.overflow ?? [])].filter(Boolean);
  if (res.bottom != null && res.bottom > floor + 2) overflow.push('content taller than the slide');
  const foot = res.footer === false || bar || slide.type === 'cta' ? '' : footerRow({ slide, post, theme: teaser });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${templateDefs(th.defs ?? '')}${th.background}` +
    `${header({ settings, avatar, index, total, theme: th })}${res.svg}${foot}${bar?.svg ?? ''}</svg>`;
  return { svg, overflow };
}
