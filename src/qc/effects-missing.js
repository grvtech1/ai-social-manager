// Check: is each effect he put on his video in it? The render's notes say which one was left out and why (src/media/footage-effects.js
// footageNotes). One line for all of them, in the words he reads. Null when each is there, and for a video without effects.
import { effectsOf } from '../content/edit-effects.js';
import { EFFECTS } from '../footage-fx/registry.js';

const MOST = 3; // named one by one; the rest is a number

const named = (effect) => {
  const words = String(effect?.params?.word ?? '').trim();
  return `${(EFFECTS[effect?.effect]?.recipe.name ?? 'effect').toLowerCase()}${words ? ` "${words}"` : ''}`;
};
const because = (message) => {
  const text = String(message ?? '').trim().replace(/[.\s]+$/, '');
  return text ? `: ${/^(?:I|AI|Facebook|Instagram|YouTube)\b/.test(text) ? text : text[0].toLowerCase() + text.slice(1)}` : '';
};

export function effectsMissingCheck(pkg, timings) {
  const effects = effectsOf(pkg);
  const out = (timings?.footageNotes ?? []).filter((n) => n.drawn === false);
  if (!out.length) return null;
  const say = (n) => `Your ${named(effects.find((e) => e.id === n.id) ?? n)}${Number.isFinite(n.at) ? ` at ${n.at} s` : ''} is not in the video${because(n.message)}.`;
  const more = out.length - MOST;
  return {
    id: 'effects.missing', group: 'Craft', label: 'Your effects are in the video', status: 'warn',
    detail: `${out.slice(0, MOST).map(say).join(' ')}${more > 0 ? ` And ${more} more.` : ''}`,
    fix: 'Open Edit and move it or take it off, then make the video again.',
  };
}
