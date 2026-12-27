// Captions and sound for a video that speaks with the app's voice (pure): what the screen shows, what Save costs, and how long it takes.
// The rules of the captions and the sound are the Edit screen's own (features/edit), so a video looks and sounds the same from either.
import { fmt } from '../../strings/en.js';
import { CD } from '../../strings/en.captions.js';
import { captionStyle } from '../edit/cap.model.js';
import { mixOf, placeOf, soundOn } from '../edit/controls.model.js';
import { kindOf } from '../edit/kind.model.js';
import { fadesOf, tuneNow } from '../edit/sound.model.js';

const IN_FLIGHT = Object.freeze(['uploading', 'needs_reconciliation', 'scheduled_remote', 'processing_remote']); // src/content/store.js addVersion refuses these
const WAITING = Object.freeze(['pending', 'scheduled', 'missed']); // and takes these back with the OK

/** 'locked' (the server takes no draft) | 'onEdit' (his own recording) | 'finished' (the file holds its sound) | 'ready'. */
function pageFor(state, kind, takes) {
  if (Object.hasOwn(CD.locked, state)) return 'locked';
  if (takes || kind === 'recording' || kind === 'lines') return 'onEdit';
  return kind === 'finishedReel' ? 'finished' : 'ready';
}

/** The screen from GET content/:id, GET .../editor and the settings. A stale draft shows the video as it is, not the old changes. */
export function screenOf({ detail, editor, settings }) {
  const item = detail?.item ?? {};
  const stale = Boolean(editor?.stale);
  const pkg = (stale ? detail?.version?.package : editor?.project?.package) ?? null;
  const takes = (editor?.takes ?? []).length > 0;
  const kind = kindOf({ pkg, hasTake: takes, finished: editor?.bakedWarning === true });
  const sound = soundOn(pkg, settings);
  return Object.freeze({
    id: item.id ?? null,
    title: String(item.title ?? ''),
    lang: item.language === 'hinglish' ? 'hi-Latn' : '',
    state: item.state ?? '',
    page: pageFor(item.state, kind, takes),
    rev: editor?.rev ?? 0,
    dirty: !stale && Boolean(editor?.dirty),
    stale,
    pkg,
    look: captionStyle(pkg, settings),
    place: placeOf(pkg),
    mix: mixOf(pkg),
    sound,
    tune: tuneNow(pkg, settings, sound),
    fades: fadesOf(pkg, settings),
  });
}

/** What saving takes back: { asks: there is an OK or a waiting post, scheduled: a post is waiting }. */
export function saveCost(detail) {
  const version = detail?.item?.current_version_id;
  const approved = Boolean(detail?.item?.approved_version_id)
    || (detail?.approvals ?? []).some((a) => a.decision === 'approved' && !a.revoked_at && a.version_id === version);
  const scheduled = (detail?.posts ?? []).some((p) => WAITING.includes(p.state));
  return Object.freeze({ asks: approved || scheduled, scheduled });
}

export const postOnItsWay = (detail) => (detail?.posts ?? []).some((p) => IN_FLIGHT.includes(p.state));

export function timeText(seconds) {
  if (seconds < 45) return CD.halfMinute;
  return seconds < 90 ? CD.oneMinute : fmt(CD.minutes, { n: Math.round(seconds / 60) });
}

/** How long Save's preview takes, only from times the app has: the last preview of this video, else its full video. */
export function timeLine({ preview, detail }) {
  const last = preview?.preview?.renderSeconds;
  if (last > 0) return fmt(CD.timeLast, { time: timeText(last) });
  const full = detail?.render?.timings?.renderSeconds;
  return full > 0 ? fmt(CD.timeFull, { time: timeText(full) }) : CD.timeNone;
}

/** What Save makes, said before he presses it. preview: GET content/:id/preview (null when it could not be read). */
export const makesLine = ({ preview, detail }) => (preview?.allowed === false ? CD.noPreview : `${CD.makes} ${timeLine({ preview, detail })}`);
