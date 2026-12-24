// The cover options box on the Post screen (cover-options.js): drawn and read here. It is drawn again only when its content must change
// (covers that can be reused, a job running): what he typed stays.
import { coverOptionsView, coverRequest, formOf, MAKE_LABELS } from './cover-options.js';

/** renderId = there is a finished video; latest = the newest covers' run or null; line = the words to start with. */
export function drawOptions(box, { renderId, latest, line, making }) {
  if (!box) return;
  const key = `${Boolean(renderId)}:${Boolean(latest?.reusable)}`;
  if (box.dataset.key !== key) {
    const open = box.querySelector('details')?.open;
    box.innerHTML = renderId ? String(coverOptionsView({ line, latest, typed: formOf(box) })) : '';
    box.dataset.key = key;
    if (open) box.querySelector('details').open = true;
  }
  const make = box.querySelector('[data-cv="make-opts"]');
  if (make) { make.disabled = making; make.textContent = making ? MAKE_LABELS.making : MAKE_LABELS.make; }
}

/** The form as a request ({ ok, body } or { ok: false, error }), checked before anything starts. */
export function readOptions(box, latest) {
  const val = (name) => box.querySelector(`[name=${name}]`)?.value ?? '';
  return coverRequest({ line: val('line'), badge: val('badge'), prop: val('prop'), frames: val('frames'), same: Boolean(box.querySelector('[name=same]')?.checked),
    looks: [...box.querySelectorAll('[name=look]:checked')].map((b) => b.value) }, { reusableRun: latest?.reusable ? latest.run : null });
}
