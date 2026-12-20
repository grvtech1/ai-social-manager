// Instagram carousel (1080×1350, 4:5) repurposed from the same approved script: a second post
// from one piece of work. Carousels are read, not heard, so each slide keeps a short line of
// the narration under its visual.
import fs from 'node:fs';
import path from 'node:path';
import { carouselSlideSvg, svgToPng } from './slides.js';
import { withCardStyle } from './card-style.js';

const MAX_SLIDES = 10; // Instagram allows 20; shorter carousels are finished more often
const BODY_CHARS = 170;

// A sentence the line must not lose when it is shortened: a qualifier (only, unless, but …) or a figure.
const KEEPS = /\b(only|unless|except|but|however|although|until|beta|limited|sirf|lekin|magar|agar)\b|\d/i; // hinglish-ok: qualifier words of a spoken Hinglish line (matching, not UI)

// `text` cut to at most `max` characters at a word end, never inside a word.
const cutAtWord = (text, max) => (/\s/.test(text[max] ?? ' ') ? text.slice(0, max) : text.slice(0, max).replace(/\s*\S+$/, '')).trimEnd();

/** First sentence(s) up to ~BODY_CHARS, cut at a sentence end where possible; the last sentence with a qualifier or a figure is kept. */
function shortBody(narration) {
  const text = String(narration).replace(/\s+/g, ' ').trim();
  if (text.length <= BODY_CHARS) return text;
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  const kept = sentences.findLastIndex((s) => KEEPS.test(s));
  const tail = kept > 0 ? sentences[kept] : '';
  let out = '';
  for (const s of sentences.slice(0, kept > 0 ? kept : undefined)) {
    if ((out + s + tail).length > BODY_CHARS) break;
    out += s;
  }
  if (tail && out) return `${out}${tail}`.trim();
  // No whole sentence fits beside it: the first one is cut short, the qualifier stays.
  if (tail && BODY_CHARS - tail.length >= 40) return `${cutAtWord(sentences[0].trim(), BODY_CHARS - tail.length - 2)}…${tail}`.trim();
  return (out || `${text.slice(0, BODY_CHARS - 1)}…`).trim();
}

// The sources of a scene: the sources of the claims it states, each once.
const sourcesOf = (pkg, scene) => [...new Set((scene.claimIds ?? []).flatMap((id) => pkg.claims?.find((c) => c.id === id)?.sourceIds ?? []))];

export function carouselSlides(pkg, { assetKind = () => null } = {}) {
  const slides = [{ visual: { type: 'title', kicker: pkg.topic.series, headline: pkg.cover.text }, body: null, sourceIds: [] }];
  for (const s of pkg.scenes) {
    if (s.role === 'hook' || s.role === 'cta') continue;
    // A screen recording cannot play in a carousel; its screenshot sibling can.
    if (s.visual.type === 'media' && assetKind(s.visual.assetId) !== 'screenshot' && assetKind(s.visual.assetId) !== 'image') continue;
    slides.push({ visual: s.visual, body: shortBody(s.narration), sourceIds: sourcesOf(pkg, s) });
  }
  slides.push({ visual: { type: 'title', kicker: 'Save this', headline: pkg.topic.takeaway }, body: pkg.cta.text, sourceIds: [] });
  return slides.length <= MAX_SLIDES ? slides : [...slides.slice(0, MAX_SLIDES - 1), slides.at(-1)];
}

/** Write carousel/01.png… plus caption.txt; returns the files and any text that did not fit. */
export function writeCarousel({ pkg, settings: given, dir, assetRow = () => null }) {
  // The carousel takes the video's card style (his choice for it, else his Setup map for the topic's kind).
  const settings = withCardStyle(given, pkg);
  const out = path.join(dir, 'carousel');
  fs.mkdirSync(out, { recursive: true });
  const slides = carouselSlides(pkg, { assetKind: (id) => assetRow(id)?.kind ?? null });
  const issues = [];
  const files = slides.map((slide, i) => {
    const asset = slide.visual.type === 'media' ? assetRow(slide.visual.assetId) : null;
    const { svg, overflow } = carouselSlideSvg({ visual: slide.visual, body: slide.body, settings, index: i, total: slides.length, asset });
    for (const o of overflow) issues.push(`slide ${i + 1}: ${o}`);
    const file = path.join(out, `${String(i + 1).padStart(2, '0')}.png`);
    fs.writeFileSync(file, svgToPng(svg));
    return file;
  });
  const ig = pkg.platforms.instagram;
  fs.writeFileSync(path.join(out, 'caption.txt'), `${ig.caption}\n\n(Swipe → ${slides.length} slides)`, 'utf8');
  fs.writeFileSync(path.join(out, 'README.txt'), [
    'Instagram carousel made from the same approved script.',
    'Post it as a separate feed post 2-4 days after the Reel (app → + → Post → select all slides in order).',
    `AI label: ${pkg.disclosures.aiGeneratedVisuals ? 'On — the slides contain AI-generated images.' : 'not needed — designed text graphics, no synthetic voice.'}`,
    issues.length ? `Check these slides (text was shortened to fit): ${issues.join('; ')}` : 'All slide text fits.',
  ].join('\n'), 'utf8');
  return { files, issues, sourceIds: slides.map((slide) => slide.sourceIds) };
}
