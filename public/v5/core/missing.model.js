// What a screen says about files of his that have no words (GET /api/content and GET /api/content/:id `noWords`: src/content/files-missing.js). Pure.
import { fmt } from '../strings/en.js';
import { MISSING as M } from '../strings/en.missing.js';

const LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** noWords: { files, names } or null; place: 'edit' or 'video'; named: with the names of the files. '' when no file is missing. */
export function missingText(noWords, place, { named = false } = {}) {
  if (!noWords?.names?.length) return '';
  const { files: n, names } = noWords;
  const k = names.length;
  const all = place === 'video' ? M.made : M; // beside a finished video there is an edit: made before, or by another way
  const line = k === n ? (n === 1 ? all.alone : all.none) : fmt(k === 1 ? M.one : M.many, { k, n, place: M.place[place] });
  return named && k < n ? fmt(k === 1 ? M.named : M.namedMany, { line, names: LIST.format(names) }) : line;
}
