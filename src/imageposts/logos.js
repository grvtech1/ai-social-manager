// The logo library of the image posts. A news post may carry ONE company logo (post.brand); the logo comes only from this list
// (files in assets/logos, all from Wikimedia Commons, each marked public domain / CC0 / Apache there), never from a
// search or an upload. A logo is drawn on a white plate (every logo reads on every background) and the post always carries the
// trademark line of its owner: the logo shows who the news is about, it never says the company endorses the post.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'logos');

// accent = the post's colour when this company is the brand of the post; owner = the trademark holder named in the line.
export const LOGOS = Object.freeze({
  nvidia: { name: 'NVIDIA', owner: 'NVIDIA Corporation', file: 'nvidia.svg', accent: '#76B900', commons: 'File:NVIDIA logo.svg' },
  google: { name: 'Google', owner: 'Google LLC', file: 'google.svg', accent: '#4285F4', commons: 'File:Google 2015 logo.svg' },
  gemini: { name: 'Gemini', owner: 'Google LLC', file: 'gemini.svg', accent: '#5B9BFF', commons: 'File:Google Gemini logo 2025.svg' },
  openai: { name: 'OpenAI', owner: 'OpenAI', file: 'openai.svg', accent: '#10A37F', commons: 'File:OpenAI logo 2025 (wordmark).svg' },
  claude: { name: 'Claude', owner: 'Anthropic PBC', file: 'claude.svg', accent: '#D97757', commons: 'File:Claude AI logo.svg' },
  anthropic: { name: 'Anthropic', owner: 'Anthropic PBC', file: 'anthropic.svg', accent: '#D97757', commons: 'File:Anthropic logo.svg' },
  meta: { name: 'Meta', owner: 'Meta Platforms, Inc.', file: 'meta.svg', accent: '#0866FF', commons: 'File:Meta Platforms Inc. logo.svg' },
  microsoft: { name: 'Microsoft', owner: 'Microsoft Corporation', file: 'microsoft.svg', accent: '#00A4EF', commons: 'File:Microsoft logo (2012).svg' },
  amazon: { name: 'Amazon', owner: 'Amazon.com, Inc.', file: 'amazon.svg', accent: '#FF9900', commons: 'File:Amazon logo.svg' },
});

export const LOGO_IDS = Object.freeze(Object.keys(LOGOS));
export const isLogoId = (id) => typeof id === 'string' && Object.hasOwn(LOGOS, id);
export const DEFAULT_ACCENT = '#5B9BFF';

/** The brand colour of a post: its logo's accent, or the default blue. */
export const accentOf = (brand) => (isLogoId(brand) ? LOGOS[brand].accent : DEFAULT_ACCENT);

/** "Gemini and its logo are trademarks of Google LLC; this post is not affiliated with Google LLC." (null when the post has no logo). */
export function trademarkLine(brand) {
  if (!isLogoId(brand)) return null;
  const { name, owner } = LOGOS[brand];
  return `${name} and its logo are trademarks of ${owner}; this post is not affiliated with ${owner}.`;
}

// Which company a news post is about, decided by plain word matching on the title and the sources (never by an AI: a logo is a claim about
// who the news is about). The title counts triple; "Gemini" beats "Google". Two different companies tied: no logo.
const NAMES = Object.freeze({
  gemini: /\bgemini\b/gi,
  nvidia: /\bnvidia\b/gi,
  openai: /\bopenai\b|\bchatgpt\b|\bgpt-\d/gi,
  claude: /\bclaude\b|\b(?:fable|mythos) \d(?:\.\d+)?\b/gi, // "Fable 5.2" counts, the plain word "fable" does not
  anthropic: /\banthropic\b/gi,
  meta: /\bmeta (?:ai|platforms|connect)\b|\bllama\b|\bzuckerberg\b/gi,
  microsoft: /\bmicrosoft\b|\bcopilot\b|\bazure\b/gi,
  amazon: /\bamazon\b|\baws\b|\balexa\b/gi,
  google: /\bgoogle\b|\bdeepmind\b/gi,
});

const FAMILIES = Object.freeze([['gemini', 'google'], ['claude', 'anthropic']]);

/** The logo id for a news post (title + the texts of its sources), or null when no company stands out. */
export function brandFor({ title = '', texts = [] } = {}) {
  const score = {};
  for (const [id, re] of Object.entries(NAMES)) {
    const inTitle = (String(title).match(re) ?? []).length;
    const inTexts = texts.reduce((n, t) => n + (String(t ?? '').match(re) ?? []).length, 0);
    const total = inTitle * 3 + inTexts;
    if (total > 0) score[id] = total;
  }
  // Gemini news always mentions Google, Claude news Anthropic: when the product is named at all, the company's mentions count for the product
  for (const [product, company] of FAMILIES) {
    if (score[product]) {
      score[product] += score[company] ?? 0;
      delete score[company];
    }
  }
  const [top, second] = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!top) return null;
  // a logo says who the news is about: it needs a clear leader (1.5x the runner-up), otherwise no logo
  if (second && top[1] < second[1] * 1.5) return null;
  return top[0];
}

const cache = new Map();

/** { id, name, uri, width, height } of a library logo (the SVG as a data URI and its natural size); null for an unknown id. */
export function logoImage(brand) {
  if (!isLogoId(brand)) return null;
  if (cache.has(brand)) return cache.get(brand);
  const text = fs.readFileSync(path.join(DIR, LOGOS[brand].file), 'utf8');
  const box = /viewBox\s*=\s*"\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE.]+)[\s,]+([-\d.eE.]+)\s*"/.exec(text);
  const w = Number(/<svg[^>]*\swidth\s*=\s*"([\d.]+)/.exec(text)?.[1]);
  const h = Number(/<svg[^>]*\sheight\s*=\s*"([\d.]+)/.exec(text)?.[1]);
  const width = box ? Number(box[3]) : w;
  const height = box ? Number(box[4]) : h;
  if (!(width > 0) || !(height > 0)) throw new Error(`Logo ${brand}: the SVG has no usable size`);
  const out = Object.freeze({ id: brand, name: LOGOS[brand].name, uri: `data:image/svg+xml;base64,${Buffer.from(text, 'utf8').toString('base64')}`, width, height });
  cache.set(brand, out);
  return out;
}
