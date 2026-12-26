// "Play it" at a check: which places of the video a check's sentence names. Pure. The sentence is the server's and is never shown; only its
// numbers are read. A place is a number after "at" ("stops dead at 22.70 s") or an end of a stretch ("3.10 s to 7.30 s"). Every other number
// is a length ("longest static stretch 4.20 s"), and a line that begins with "OK:" is about something that is fine.
import { ownFile } from '../../core/own-path.js';
import { clock } from './seen.model.js';

const SHOWN = 3; // buttons at most
const SAME_S = 1; // a place this near to another one is seen in the same two seconds
const TIME = /(\bat )?(\d+(?:\.\d+)?) ?(ms|s)\b(?: to (\d+(?:\.\d+)?) ?s\b)?/g;
const NONE = Object.freeze([]);

/** Words of the script that a sentence quotes may hold a number too: they are left out. */
const told = (sentence) => String(sentence ?? '').split('\n').filter((line) => !line.startsWith('OK: ')).join('\n').replace(/"[^"]*"/g, '');

/** [{ t, label }]: at most three, in the order of the video. The start of every stretch counts before the end of one. */
export function placesIn(sentence) {
  const found = [...told(sentence).matchAll(TIME)].filter(([, at, , , end]) => at || end !== undefined);
  const starts = found.map(([, , number, unit]) => Number(number) / (unit === 'ms' ? 1000 : 1));
  const ends = found.flatMap(([, , , , end]) => (end === undefined ? [] : [Number(end)]));
  const apart = [...starts, ...ends].reduce((kept, t) => (kept.some((k) => Math.abs(k - t) < SAME_S) ? kept : [...kept, t]), []);
  return Object.freeze(apart.slice(0, SHOWN).sort((a, b) => a - b).map((t) => Object.freeze({ t, label: clock(t) })));
}

/** The places he can press at this check of the video `d` (GET /api/content/:id): none while there is no video file to play. */
export const playsOf = (d, check) => (ownFile(d?.urls?.video) ? placesIn(check?.detail) : NONE);
