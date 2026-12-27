// The pages a video quotes and how their last check ended. Pure. Which ones he may clear is the older screen's own rule.
import { sourcesToConfirm } from '../../../v2/features/videos/qc-accept.model.js';
import { SOURCES as T } from '../../strings/en.sources.js';

/** How its last check ended: the key of its word. 'none' = no check, 'unchecked' = saved and not checked again. */
function stateOf(check) {
  if (!check?.status || !Object.hasOwn(T.status, check.status)) return 'none';
  return check.status === 'active' && !check.checkedAt ? 'unchecked' : check.status;
}

const webLink = (url) => (/^https?:\/\/[^\s"'<>]+$/i.test(String(url ?? '')) ? String(url) : null);

const wordOf = (check) => (stateOf(check) === 'unchecked' ? T.notChecked : T.status[stateOf(check)]);

/** Every source of this version: [{ id, title, url, word, gone, flagged }] (flagged: it holds the video back, so the part that asks him draws it). Empty while there is no finished video to check. */
export function sourcesOf(d) {
  if (!d?.render) return Object.freeze([]);
  const out = ['uploading', 'published'].includes(d.item?.state);
  const checks = new Map((d.sourceChecks ?? []).map((c) => [c.sourceId, c]));
  return Object.freeze((d.version?.package?.sources ?? []).map((s) => {
    const check = checks.get(s.id);
    const gone = check?.status === 'retracted';
    return Object.freeze({ id: s.id, title: String(s.title ?? s.publisher ?? s.id), url: webLink(s.url), word: wordOf(check), state: stateOf(check), gone, flagged: !out && Boolean(gone || check?.confirmable) });
  }));
}

/** The ones that hold the video back: { check: his to clear, gone: the page no longer exists }. Nothing once it is going out or out. */
export function flaggedOf(d) {
  return Object.freeze({ check: sourcesToConfirm(d), gone: Object.freeze(sourcesOf(d).filter((s) => s.gone && s.flagged)) });
}
