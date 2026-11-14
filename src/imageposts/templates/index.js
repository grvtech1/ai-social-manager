// Drawing a slide in its post template. Each template module (breaking, chat, quiz, mistake, top3) gives its theme
// (background, header colours) and one drawing function per slide type; this file adds the brand header, the footer
// row (source chip + teaser) and, where the template says so, the call to action as a bar on the last slide.
import * as breaking from './breaking.js';
import * as newsroom from './newsroom.js';
import * as chat from './chat.js';
import * as quiz from './quiz.js';
import * as mistake from './mistake.js';
import * as top3 from './top3.js';
import { TEMPLATE_RULES } from './rules.js';
import { W, H, FOOT, FOOT_ROOM, header, footerRow, templateDefs } from './frame.js';

const MODULES = Object.freeze({ breaking, newsroom, chat, quiz, mistake, top3 });

/** What the template picker shows: name, when to use it, and the post kinds it suits. */
export const TEMPLATE_INFO = Object.freeze([
  { id: 'newsroom', name: 'Newsroom', help: 'A dark news look in the brand colour: company logo, big headline over a photo, big numbers, people cards and a fact check.' },
  { id: 'breaking', name: 'Breaking News', help: 'A newspaper page with a red BREAKING band: what happened, how, and the lesson. For big AI news.' },
  { id: 'chat', name: 'Chat Screenshot', help: 'A phone chat: a wrong reply, then the prompt, then the right AI reply. For everyday messages.' },
  { id: 'quiz', name: 'Quiz', help: 'A yellow and black game show: a question, A or B, then the answer. It draws comments.' },
  { id: 'mistake', name: 'Mistake vs right', help: 'The 3 mistakes in a wrong reply, then the right reply and its prompt. For office tips.' },
  { id: 'top3', name: 'Top 3 Countdown', help: 'A new colour on every slide: #3, then #2, then #1. For comparisons and "which one to pick".' },
  { id: 'classic', name: 'Classic', help: 'The older look: a gradient cover and white cards.' },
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
  // Vertically centre the content block when it leaves more than 60 px of room below the floor. The header, footer
  // row and CTA bar sit at fixed SVG positions and are unaffected; only the content group moves. Matches the same
  // 0.45-factor shift used in the classic renderer for CENTRED slide types.
  const TEMPLATE_CENTRED = new Set(['point', 'stat', 'list', 'lesson', 'timeline', 'quote']);
  if (TEMPLATE_CENTRED.has(slide.type) && res.bottom != null && floor - res.bottom > 60) {
    const dy = Math.round((floor - res.bottom) * 0.45);
    if (dy > 0) res = { ...res, svg: `<g transform="translate(0 ${dy})">${res.svg}</g>` };
  }
  const overflow = [...res.overflow, ...(bar?.overflow ?? [])].filter(Boolean);
  if (res.bottom != null && res.bottom > floor + 2) overflow.push('content taller than the slide');
  const foot = res.footer === false || bar || slide.type === 'cta' ? '' : footerRow({ slide, post, theme: teaser });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${templateDefs(th.defs ?? '')}${th.background}` +
    `${header({ settings, avatar, index, total, theme: th })}${res.svg}${foot}${bar?.svg ?? ''}</svg>`;
  return { svg, overflow };
}
