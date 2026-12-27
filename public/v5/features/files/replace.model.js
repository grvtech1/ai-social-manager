// UI3 "Your files": the words of putting another file in a missing one's place, without a DOM. What fits is decided by the
// server (content/files-replace.js).
import { FILES as F } from '../../strings/en.files.js';
import { REPLACE as R } from '../../strings/en.files-more.js';
import { fmt } from '../../strings/en.js';
import { lengthText } from './files.model.js';

/** The sorts "Add a file" takes (add.model.js). The others start work when added, so they are made on their own screens. */
const ADDABLE = new Set(['screenshot', 'image', 'screen_recording', 'ai_video', 'music']);
export const addable = (kind) => ADDABLE.has(kind);

export const replaceAddress = (assetId, contentId) => `#/files?${new URLSearchParams({ replace: assetId, video: contentId })}`;

/** What the address asks for, or null. */
export const replaceOfAddress = (params = {}) => (params.replace && params.video ? { assetId: String(params.replace), contentId: String(params.video) } : null);

/** Where a file that cannot be added here is made again: a take on Takes, anything else in Edit. */
export function whereElse({ missing, video }) {
  const id = encodeURIComponent(video.id);
  return missing.kind === 'take_video' ? { href: `#/takes/${id}`, text: R.takes } : { href: `#/edit/${id}`, text: R.openEdit };
}

export function whyText(choice, data) {
  const kind = (k) => F.kind[k] ?? k;
  return fmt(R.why[choice.why] ?? R.why.gone, {
    kind: kind(choice.kind), want: choice.why === 'length' ? lengthText(data.missing.seconds) : kind(data.missing.kind),
    other: choice.other || R.untitled, has: lengthText(choice.seconds), max: Math.floor(data.tolerance ?? 0),
  });
}

/** The videos of which a missing file can be swapped from its own sheet: it has to be that video's own (or shared music). */
export const replaceLinks = (item) => (item.missing
  ? (item.usedIn ?? []).filter((use) => (use.type === 'edit' || (use.type === 'video' && use.now !== false)) && (item.video ? item.video.id === use.id : item.kind === 'music'))
    .filter((use, i, all) => all.findIndex((other) => other.id === use.id) === i)
    .map((use) => ({ href: replaceAddress(item.id, use.id), title: use.title || R.untitled }))
  : []);
