// What a video from his recording says, for the quality checks: the lines that play, not the ones he left out, and when the join
// measured each of them (a script's checks guess the time from the number of words). Also two things only a recording can have
// wrong: speech the app has no words for, and nothing asked at the end. Pure.
import { isRecordingOrigin } from '../content/recording-origin.js';

const words = (text) => String(text ?? '').split(/\s+/).filter(Boolean).length;
const round = (s) => Math.round(s * 10) / 10;

/**
 * null for a video made from a script; else { pkg, said, firstSeconds, wordsPerSecond }: `pkg` with only the lines that play in its
 * points, `said` [{ text, start, end }] in the seconds of the clip (null when the join did not measure them).
 */
export function ownWordsOf(pkg, joined = null) {
  if (!isRecordingOrigin(pkg)) return null;
  const lines = pkg.takePlan?.lines ?? [];
  const plays = (scene) => lines.filter((l) => l.sceneId === scene.id && l.status !== 'dropped').map((l) => l.text).join(' ');
  const scenes = lines.length ? pkg.scenes.map((s) => ({ ...s, narration: plays(s) })) : pkg.scenes;
  const measured = joined?.engine === 'lines' ? (joined.lines ?? []).filter((l) => Number.isFinite(l.start) && Number.isFinite(l.end)) : [];
  const said = measured.length ? [...measured].sort((a, b) => a.start - b.start).map(({ text, start, end }) => ({ text: String(text ?? ''), start, end })) : null;
  const total = said ? said.at(-1).end : 0;
  return {
    pkg: { ...pkg, scenes },
    said,
    firstSeconds: said ? round(said[0].end) : null,
    wordsPerSecond: total > 0 ? said.reduce((n, l) => n + words(l.text), 0) / total : null,
  };
}

const OPEN = (mark) => mark.ask === 'unheard' && !mark.kept && !mark.cut;

/** Speech of his that is out of the video because nobody understood it, until he says what to do with it; null when there is none. */
export function unheardCheck(pkg) {
  if (!isRecordingOrigin(pkg)) return null;
  const open = new Set((pkg.takePlan?.marks ?? []).filter(OPEN).map((m) => m.lineId));
  const out = (pkg.takePlan?.lines ?? []).filter((l) => open.has(l.id) && l.status === 'dropped');
  if (!out.length) return null;
  const seconds = out.reduce((n, l) => n + Math.max(0, (l.end ?? 0) - (l.start ?? 0)), 0);
  return {
    id: 'recording.unheard', group: 'Recording', label: 'Everything you said has words', status: 'warn',
    detail: `${out.length} part${out.length === 1 ? '' : 's'} of what you said ha${out.length === 1 ? 's' : 've'} no words (${Math.max(1, Math.round(seconds))} s), so ${out.length === 1 ? 'it is' : 'they are'} not in the video.`,
    fix: 'Open Edit and listen: keep it, or leave it out.',
  };
}

// An ask in his own words: English, Roman Hinglish and Hindi. A question at the end asks too.
const ASKS = /\b(follow|subscribe|dm|bata(?:o|iye|na|ye)|likh(?:o|iye|na)|bhej(?:o|iye|na))\b|(फॉलो|सब्सक्राइब|शेयर|कमेंट|बताइए|बताओ|बताना|लिखिए|लिखो|भेजो|भेजिए)/iu; // hinglish-ok: spoken asks
// These four are also what he tells about ("file save kar di"): an ask only with the verb that asks for it.
const ASKS_WITH_VERB = /\b(?:save|share|comment|link)\b[^.?!।]{0,40}\b(?:karo|kar (?:do|dena|lo|lena)|karna|karein|kariye|kijiye|dabao|dekho|dekhna|dekhiye)\b|\b(?:save|share|comment) (?:this|it|below|with)\b|\blink in (?:the |my )?(?:bio|description)\b/iu; // hinglish-ok: spoken asks
const LAST_LINES = 2;

/** content.cta of a video from his recording: advice about his last sentences. It has no "ask" point, and he talks as he talks. */
export function askCheck(pkg, base) {
  const lines = pkg.scenes.map((s) => s.narration).join(' ').split(/(?<=[.?!।])\s+/).filter(Boolean).slice(-LAST_LINES);
  const asked = lines.find((l) => ASKS.test(l) || ASKS_WITH_VERB.test(l) || /\?\s*$/.test(l));
  if (asked) return { ...base, status: 'pass', detail: `"${asked.slice(0, 120)}"`, fix: null };
  return { ...base, status: 'warn', detail: 'You do not ask for anything at the end.', fix: 'Fine if that is how you want to end. Next time end on one ask: a question, or "follow for more".' };
}
