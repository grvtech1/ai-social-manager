// Before the first take, pure: at most three things worth changing in the script, and the line Record opens on when another
// screen asks for one. No score, and never a sentence of the server's checks. No DOM.
import { stripPauses } from '../../../v2/features/record/record.model.js';
import { fmt } from '../../strings/en.js';
import { BEFORE } from '../../strings/en.record-before.js';

export const MOST = 3;

const spoken = (detail) => (detail?.version?.package?.scenes ?? []).filter((s) => stripPauses(typeof s?.narration === 'string' ? s.narration : ''));
const bare = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/** The place, among the lines Record shows, of the line of this scene; -1 when there is none. */
export const lineIndex = (detail, sceneId) => (sceneId ? spoken(detail).findIndex((s) => s.id === sceneId) : -1);

function kindOf(warning) {
  if (warning.line.startsWith('narration rhythm')) return 'even';
  return warning.fix.startsWith('line ends without a verb') ? 'stops' : 'written';
}

/** The warnings as one item: the first line he will really say that one names, else the even rhythm. */
function writtenItem(warnings, lines) {
  const said = lines.map((s) => ` ${bare(stripPauses(s.narration))} `);
  const named = warnings.filter((w) => kindOf(w) !== 'even')
    .map((w) => ({ kind: kindOf(w), words: w.phrase, at: bare(w.phrase) ? said.findIndex((text) => text.includes(` ${bare(w.phrase)} `)) : -1 }))
    .filter((w) => w.at >= 0); // a phrase only in an opening he did not choose is not in what he reads
  if (named.length) {
    const [first] = named;
    return {
      what: BEFORE[first.kind],
      text: BEFORE[`${first.kind}Do`],
      quote: fmt(BEFORE.quoted, { n: first.at + 1, words: first.words }),
      more: named.length > 1 ? fmt(BEFORE.more, { n: named.length - 1 }) : '',
    };
  }
  return warnings.some((w) => kindOf(w) === 'even') ? { what: BEFORE.even, text: BEFORE.evenDo, quote: '', more: '' } : null;
}

const plain = (what, text) => ({ what, text, quote: '', more: '' });

/**
 * detail: GET /api/content/:id. hooks: the hookcheck answer, quality: the script-quality answer (null = not read).
 * -> null when nothing can honestly be said, else { items } (empty = nothing to change).
 */
export function beforeModel({ detail, hooks, quality }) {
  const lines = spoken(detail);
  if (!lines.length) return null;
  const warns = new Set((hooks?.verdicts ?? []).filter((v) => v.status === 'warn').map((v) => v.id));
  const items = [
    warns.has('hook.formula') ? plain(BEFORE.opening, BEFORE.openingDo) : null,
    writtenItem(quality?.warnings ?? [], lines),
    warns.has('title.keyword') ? plain(BEFORE.noWord, BEFORE.noWordDo) : null,
    warns.has('hook.first_frame') ? plain(BEFORE.picture, BEFORE.pictureDo) : null,
  ].filter(Boolean).slice(0, MOST);
  // "Nothing to change" only when both checks were read.
  return items.length || (hooks && quality) ? { items } : null;
}
