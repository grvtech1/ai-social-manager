// His still in the small pictures of the Edit screen, standing where the finished video has him: the rows over his hair go on above him, mirrored (place.rule.js).
import { html } from '../../core/html.js';
import { wallEnds, wallRows } from './place.rule.js';

/** `still`: his picture over the whole 1080 x 1920 frame, as markup; his: { shift, hairAt, measured } (hisPlace), or null when nothing is known of him. */
export function inHisPlace(still, his) {
  if (!his?.shift) return still;
  const { rows, times } = wallRows(his.shift, wallEnds(his));
  const strips = Array.from({ length: times }, (_, k) => html`<svg x="0" y="${his.shift - (k + 1) * rows}" width="1080" height="${rows}" viewBox="0 0 1080 ${rows}">${k % 2 ? still : html`<g transform="translate(0 ${rows}) scale(1 -1)">${still}</g>`}</svg>`);
  return html`${strips}<g transform="translate(0 ${his.shift})">${still}</g>`;
}
