// Reading an inspect.json (scripts/creator/inspect.mjs) without turning gaps into "all clear".
// Every per-frame answer is true, false or unknown: a missing field, a non-boolean value, an
// unparsed model answer or a sampled second with no answer at all is unknown. A result from
// another run (no or a different run id) or with fewer answers than frames sent is incomplete.
// One frame per second is sampled, so even a complete "no" only covers those frames: anything
// shorter than a second between samples (a passer-by, a notification) was not looked at.
export const SAMPLING_NOTE = 'only 1 frame per second was checked: anything between those frames (a passer-by, a notification) was not seen; watch the take once at normal speed';
const TAKE_FIELDS = { other_people: 'someone else in frame', camera_not_on_speaker: 'camera not on him' };
const PRIVATE_SCREENS = /home screen|chat list|conversation list|sidebar|profile|account|notification|other app|lock screen|settings menu of the phone/i;

const tri = (v) => (v === true ? true : v === false ? false : null);

/** Stretches of consecutive sampled seconds where `test(second)` holds: ["2–11 s"]. */
export function stretches(seconds, test) {
  const out = [];
  for (const t of seconds) {
    if (!test(t)) continue;
    const last = out.at(-1);
    if (last && t === last[1] + 1) last[1] = t;
    else out.push([t, t]);
  }
  return out.map(([a, b]) => `${a}–${b + 1} s`);
}

/**
 * Is this result the one this run asked for? Returns { ok, problems }. `expected` maps each file id
 * to the number of frames that were sent.
 */
export function checkResult(result, { run, expected }) {
  const problems = [];
  if (!result || typeof result !== 'object') return { ok: false, problems: ['no readable result'] };
  if (result.run !== run) problems.push(result.run ? `result belongs to run ${result.run}, not ${run}` : 'result has no run id (an older or foreign file)');
  for (const [id, count] of Object.entries(expected)) {
    const got = result.frames?.[id];
    if (!Array.isArray(got)) problems.push(`${id}: no answers`);
    else if (got.length < count) problems.push(`${id}: ${got.length} of ${count} frames answered`);
  }
  return { ok: problems.length === 0, problems };
}

/** Per-second answers of one file, in order, with every sent second present (missing = unknown). */
function bySecond(frames, count) {
  const at = new Map((Array.isArray(frames) ? frames : []).filter((f) => Number.isInteger(f?.t)).map((f) => [f.t, f]));
  return Array.from({ length: count }, (_, t) => at.get(t) ?? { t, missing: true });
}

/**
 * One camera take. verdict: 'flagged' (some sampled second is true), 'needs-review' (unknown
 * seconds or an untrusted result), or 'no-flags-in-sampled-frames' — never "safe".
 */
export function summarizeTake(frames, count, { trusted = true } = {}) {
  const secs = bySecond(frames, count);
  const fields = {};
  let flagged = false;
  let unknown = !trusted;
  for (const [key, label] of Object.entries(TAKE_FIELDS)) {
    const value = (t) => (secs[t].missing || secs[t].raw !== undefined ? null : tri(secs[t][key]));
    const all = secs.map((s) => s.t);
    const yes = stretches(all, (t) => value(t) === true);
    const unk = stretches(all, (t) => value(t) === null);
    flagged ||= yes.length > 0;
    unknown ||= unk.length > 0;
    fields[key] = { label, yes, unknown: unk };
  }
  const verdict = flagged ? 'flagged' : unknown || count === 0 ? 'needs-review' : 'no-flags-in-sampled-frames';
  return { verdict, fields, note: SAMPLING_NOTE };
}

/** One screen recording: stretches by screen name; unparsed or malformed seconds are unknown. */
export function summarizeScreen(frames, count, { trusted = true } = {}) {
  const secs = bySecond(frames, count);
  const parts = [];
  let privateFrames = 0;
  let unknownCount = 0;
  for (const s of secs) {
    const ok = !s.missing && s.raw === undefined && typeof s.screen === 'string' && s.screen.trim() && Array.isArray(s.private_items);
    const name = ok ? s.screen.slice(0, 50) : 'UNKNOWN (no usable answer)';
    if (!ok) unknownCount += 1;
    else if (s.private_items.length) privateFrames += 1;
    const priv = ok && (PRIVATE_SCREENS.test(name) || s.private_items.length > 0);
    if (parts.at(-1)?.name === name && parts.at(-1).priv === priv) parts.at(-1).to = s.t;
    else parts.push({ name, from: s.t, to: s.t, priv, unknown: !ok });
  }
  const flagged = parts.some((p) => p.priv);
  const verdict = flagged ? 'flagged' : unknownCount || !trusted || count === 0 ? 'needs-review' : 'no-flags-in-sampled-frames';
  return { verdict, parts, privateFrames, unknownCount, note: SAMPLING_NOTE };
}

/** Printable lines for one file (private text itself is never printed, only where it was seen). */
export function describe({ name, kind, count, summary, problems = [] }) {
  const lines = [`\n${name} (${kind}, ${count} sampled s): ${summary.verdict.toUpperCase()}`];
  for (const p of problems) lines.push(`  ! ${p}`);
  if (kind === 'take') {
    for (const f of Object.values(summary.fields)) {
      lines.push(`  ${`${f.label}:`.padEnd(23)} ${f.yes.join(', ') || 'not in the sampled frames'}${f.unknown.length ? `; UNKNOWN at ${f.unknown.join(', ')}` : ''}`);
    }
  } else {
    for (const p of summary.parts) lines.push(`  ${`${p.from}–${p.to + 1} s`.padEnd(10)} ${p.name}${p.priv ? '   ← PRIVATE: cut' : ''}`);
    if (summary.privateFrames) lines.push(`  private text seen in ${summary.privateFrames} sampled frames (listed in the result file, not printed here)`);
  }
  lines.push(`  note: ${summary.note}`);
  return lines;
}
