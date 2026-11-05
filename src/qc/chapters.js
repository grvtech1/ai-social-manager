// YouTube chapters (ported from the outside import tool's guard 5). YouTube shows chapters only when the
// description's timestamp lines start at 0:00, run in order, are at least 10 s apart, and there are at least 3.
const MIN_CHAPTERS = 3;
const MIN_GAP_S = 10;
// A chapter line starts with M:SS or H:MM:SS followed by a space.
const TIMESTAMP_RE = /^(\d+):(\d{2})(?::(\d{2}))?\s/;

function parseChapters(description) {
  return String(description ?? '').split('\n').flatMap((raw) => {
    const line = raw.trim();
    const m = TIMESTAMP_RE.exec(line);
    if (!m) return [];
    const [, a, b, c] = m;
    const secs = c !== undefined ? Number(a) * 3600 + Number(b) * 60 + Number(c) : Number(a) * 60 + Number(b);
    return [{ secs, label: line.split(/\s/)[0] }];
  });
}

/** The first rule the chapters break, as plain English, or null when they are valid. */
function firstProblem(chapters, durationS) {
  if (chapters.length < MIN_CHAPTERS) return `only ${chapters.length} chapter(s) found; at least ${MIN_CHAPTERS} are needed`;
  if (chapters[0].secs !== 0) return `chapters must start at 0:00 (the first is ${chapters[0].label})`;
  for (let i = 1; i < chapters.length; i += 1) {
    const gap = chapters[i].secs - chapters[i - 1].secs;
    if (gap <= 0) return `chapter timestamps must be in ascending order (${chapters[i].label} is not after ${chapters[i - 1].label})`;
    if (gap < MIN_GAP_S) return `chapters must be at least ${MIN_GAP_S} s apart (${chapters[i - 1].label} to ${chapters[i].label} is ${gap} s)`;
  }
  const beyond = chapters.find((ch) => ch.secs > durationS);
  return beyond ? `chapter ${beyond.label} (${beyond.secs} s) is beyond the video's length (${durationS.toFixed(1)} s)` : null;
}

/** { found: false } when the description has no timestamp lines; else { found: true, ok, detail }. */
export function checkYouTubeChapters(description, durationS) {
  const chapters = parseChapters(description);
  if (!chapters.length) return { found: false };
  const problem = firstProblem(chapters, durationS);
  return problem
    ? { found: true, ok: false, detail: problem }
    : { found: true, ok: true, detail: `${chapters.length} chapters, from 0:00 to ${chapters[chapters.length - 1].label}.` };
}
