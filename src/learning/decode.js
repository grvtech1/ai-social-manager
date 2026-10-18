// His words → what they are about (registry.js TAGS), on this PC only: his feedback text never goes to any AI (his
// decision, 18 Oct). A seed table of how he says things (decoder-seed.js) plus the phrases he has already sorted
// himself (feedback_phrases). It never guesses: unsure wording ("speed thodi off") or words it does not know get
// chips for him to pick, and his pick is remembered for next time.
import { romaniseText } from '../media/romanise.js';
import { CHIPS, SEED, VARIANTS } from './decoder-seed.js';
import { TAGS } from './registry.js';

// Clauses: a negation only reaches inside its own clause ("speed thik hai, lekin jod kharab").
const CLAUSE_BREAK = /(?<!\d)[.!?;,|\n](?!\d)|\s(?:lekin|but|magar|however|aur\s+phir)\s/i;

/** Lower case, Devanagari in Latin letters, hyphens and punctuation to spaces, spelling variants to one form. */
export function normalise(text) {
  // Zero-width characters carry nothing for meaning; dropped first (a long run of joiners once slowed romanising).
  return romaniseText(String(text ?? '').replace(/[​-‍⁠﻿]/g, ''))
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/(\d)\.(\d)/g, '$1§$2')
    .replace(/[^a-z0-9§\s]/g, ' ')
    .replace(/§/g, '.')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (Object.hasOwn(VARIANTS, w) ? VARIANTS[w] : w))
    .join(' ');
}

/** The text cut into clauses, each normalised (empty ones dropped). */
export const clauses = (text) => String(text ?? '').split(CLAUSE_BREAK).filter((c) => typeof c === 'string').map(normalise).filter(Boolean);

/**
 * What his words are about: { normalised, tags: [{ tag, by: 'phrase' | 'seed', match }], ask: null | { question,
 * chips: [{ tag, label }] } }. phrases: [{ phrase (normalised), tag }] he sorted before; they win over the seed.
 */
export function decode(text, { phrases = [] } = {}) {
  const parts = clauses(text);
  const found = new Map();
  const add = (tag, by, match) => {
    if (Object.hasOwn(TAGS, tag) && !found.has(tag)) found.set(tag, { tag, by, match });
  };
  for (const clause of parts) {
    let rest = ` ${clause} `;
    for (const p of phrases) {
      if (p?.phrase && Object.hasOwn(TAGS, p.tag) && rest.includes(` ${p.phrase} `)) {
        add(p.tag, 'phrase', p.phrase);
        rest = rest.replace(` ${p.phrase} `, '  ');
      }
    }
    for (const entry of SEED) {
      const m = rest.match(entry.pattern);
      if (!m) continue;
      // Negated in this clause ("tez nahi tha"): its words are used up, but say nothing.
      if (!(entry.unless && entry.unless.test(rest))) add(entry.tag, 'seed', m[0].trim());
      rest = rest.replace(m[0], ' ');
    }
  }
  const tags = [...found.values()];
  const chipsOf = (c) => ({ question: c.question, chips: c.chips.map(([tag, label]) => ({ tag, label })) });
  const ask = found.has('pace_unsure') ? chipsOf(CHIPS.pace_unsure) : !tags.length && parts.length ? chipsOf(CHIPS.unknown) : null;
  return { normalised: parts.join(' | '), tags, ask };
}

/** The phrase to remember when he picks a chip: his normalised words, at most 80 letters. */
export const phraseOf = (text) => clauses(text).join(' ').slice(0, 80).trim();
