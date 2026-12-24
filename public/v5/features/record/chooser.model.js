// UI3 step 6 (parity row 62): the scripts that wait for his recording, for the chooser on Home. Pure and immutable.
import { stage, newestFirst } from '../../../v2/shared/status-model.js';

export const MAX_CHOICES = 8;

/** { rows: [{ id, title, lang, href }], total }: videos in the Record stage (a script is ready) that do not start from a recording, newest first. */
export function recordChoices(videos) {
  const waiting = newestFirst(videos.filter((v) => stage(v) === 'record' && v.fromRecording !== true));
  const rows = waiting.slice(0, MAX_CHOICES).map((v) => Object.freeze({ id: v.id, title: v.title, lang: v.lang, href: `#/record/${encodeURIComponent(v.id)}` }));
  return Object.freeze({ rows: Object.freeze(rows), total: waiting.length });
}
