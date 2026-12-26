// What the Takes screen reads. Only the newest reading is used: an answer that comes late never goes over a newer one. The
// words, the jobs' ids and the video's name are extras: without one, the takes are still shown. No DOM.
const ACTIVE = new Set(['queued', 'running', 'paused']);

export const EMPTY = Object.freeze({ answer: null, words: null, key: null, jobs: Object.freeze([]), video: Object.freeze({ title: '', lang: '', approved: false, finished: false }) });

/** What the words depend on: they are read again only when this changes. */
const wordsKey = (answer) => JSON.stringify([answer.jobs?.transcribe?.at, answer.takes.map((t) => [t.id, t.transcript?.words ?? null, t.transcript?.text ?? null])]);

const videoOf = (detail) => Object.freeze({
  title: detail?.item?.title ?? '', lang: detail?.version?.package?.language === 'en' ? 'en' : '',
  approved: Boolean(detail?.item?.approved_version_id), finished: Boolean(detail?.finishedVideo),
});

/** read(previous) -> the new data, or null when a newer reading was started meanwhile (its failure is dropped too). */
export function createTakesReader(calls, id) {
  let reads = 0;
  return async function read(previous = EMPTY) {
    reads += 1;
    const mine = reads;
    try {
      const answer = await calls.takes(id);
      const key = wordsKey(answer);
      const active = Object.values(answer.jobs ?? {}).some((j) => j && ACTIVE.has(j.status));
      const [words, jobs, detail] = await Promise.all([
        key === previous.key && previous.words ? previous.words : calls.words(id).catch(() => null),
        active ? calls.jobs().catch(() => []) : [],
        calls.video(id).catch(() => null),
      ]);
      if (mine !== reads) return null;
      return Object.freeze({ answer, words, key, jobs, video: detail ? videoOf(detail) : previous.video });
    } catch (err) {
      if (mine !== reads) return null;
      throw err;
    }
  };
}
