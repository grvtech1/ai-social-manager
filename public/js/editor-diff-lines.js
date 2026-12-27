// R5 P5a: plain-English lines for a change, from the typed diff items of the server (src/content/edit-diff) or, when a
// suggestion has none, from its editor command. Pure: no DOM, no network, nothing is changed. Every value that comes from the
// server goes out as text only (the views set it with textContent or the escaping html helper).
import { EDITOR_SUGGEST as S } from './strings.js';
import { levelText } from '../v5/features/edit/controls.model.js';
import { shiftWords } from '../v5/features/edit/cap.model.js';

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// function replacers: a text that holds a dollar sign pattern (like $1) must come out as typed
const fill = (template, a = '', b = '') => template.replace('{a}', () => String(a)).replace('{b}', () => String(b));
const percentOf = (db) => Math.round(100 * 10 ** (db / 20));

/** 12.4 -> "0:12.4"; 65 -> "1:05.0". Empty when it is not a number. */
export function formatClock(seconds) {
  if (!isNum(seconds)) return '';
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const rest = (tenths % 600) / 10;
  return `${Math.floor(tenths / 600)}:${rest < 10 ? '0' : ''}${rest.toFixed(1)}`;
}

const validRange = (r) => isObj(r) && isNum(r.from) && isNum(r.to) && r.to > r.from;

/** "0:12.4 to 0:13.1", with "about" in front when the numbers are modelled. */
export function formatRange(range, estimated = false) {
  if (!validRange(range)) return '';
  return `${estimated ? 'about ' : ''}${fill(S.lines.beforeAfter, formatClock(range.from), formatClock(range.to))}`;
}

/** "-0.7 s" / "+1.5 s"; empty when unknown or zero. */
export function formatDelta(seconds, estimated = false) {
  if (!isNum(seconds) || Math.round(seconds * 10) === 0) return '';
  return `${estimated ? 'about ' : ''}${seconds > 0 ? '+' : ''}${seconds.toFixed(1)} s`;
}

/** A small value as text: scalars as they are, nothing as "not set", an object as short key: value pairs. */
function show(value) {
  if (value === null || value === undefined) return S.lines.notSet;
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (isObj(value)) return Object.entries(value).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => `${k} ${show(v)}`).join(', ').slice(0, 120) || S.lines.notSet;
  return String(value).slice(0, 120);
}
const move = (a, b) => fill(S.lines.beforeAfter, a, b);
// "before to after" put into `wrap` (a template or a function); nothing when neither side has a value (never "not set to not set")
const moved = (wrap, was, now, text = show) => {
  const [a, b] = [text(was), text(now)];
  if (a === S.lines.notSet && b === S.lines.notSet) return '';
  return typeof wrap === 'function' ? wrap(move(a, b)) : fill(wrap, move(a, b));
};
const percentText = (v) => (isNum(v) ? fill(S.lines.percent, v) : show(v));
const bothNumbers = (a, b) => isNum(a) && isNum(b);
export const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : undefined); // a server string like "constructor" is never a table entry
const layoutName = (v) => own(S.layouts, v) ?? show(v);

const tidy = (lines) => lines.filter((l) => typeof l === 'string' && l.trim() !== '');
const speedText = (v) => (isNum(v) ? fill(S.lines.speed, v.toFixed(2)) : S.lines.notSet);
const secondsText = (v, estimated = false) => (isNum(v) ? `${estimated ? 'about ' : ''}${fill(S.lines.seconds, v.toFixed(1))}` : S.lines.notSet);

function cutLines(item) {
  const action = String(item.labelKey ?? '').replace('diff.cut.', '');
  const text = isObj(item.after) && item.after.text ? item.after.text : isObj(item.before) ? item.before.text : '';
  const range = isObj(item.takeRange) ? formatRange({ from: item.takeRange.from, to: item.takeRange.to }) : '';
  return [
    text ? fill(S.lines.line, String(text).slice(0, 160)) : '',
    range ? fill(S.lines.take, range) : '',
    action === 'remove_point' && isObj(item.before) && item.before.narration ? fill(S.lines.line, String(item.before.narration).slice(0, 160)) : '',
  ];
}

function cueLines(item) {
  const no = isNum(item.cueIndex) ? item.cueIndex + 1 : '';
  if (item.labelKey === 'diff.captions.cues_set') return [fill(S.lines.captionList, show(item.before?.count ?? 0), show(item.after?.count ?? 0))];
  const was = isObj(item.before) && isNum(item.before.startMs) ? formatClock(item.before.startMs / 1000) : '';
  const now = isObj(item.after) && isNum(item.after.startMs) ? formatClock(item.after.startMs / 1000) : '';
  if (isNum(item.after?.shift)) return [fill(S.lines.captionShift, '', move(shiftWords(item.before?.shift), shiftWords(item.after.shift)))]; // a sentence's caption moved (v5 Edit)
  if (item.labelKey === 'diff.captions.time') return [fill(S.lines.captionMoves, no, move(was, now))];
  const whole = (cue, template) => (isObj(cue) && typeof cue.text === 'string' && cue.text ? fill(template, cue.text.slice(0, 400)) : '');
  return [fill(S.lines.caption, no) + (was ? `, ${was}` : ''), whole(item.before, S.lines.textBefore), whole(item.after, S.lines.textAfter)];
}

// Editor 3b: a level trim on top of the track as made, in the same steps wording as the controls (levelText); 0 = "As made".
const MIX_LABELS = Object.freeze({ voiceDb: 'voice', musicDb: 'music', sfxDb: 'sfx' });
const mixLines = (was, now) => Object.keys(now).filter((k) => own(MIX_LABELS, k)).map((field) => fill(S.lines.level, S.lines[MIX_LABELS[field]], move(levelText(was[field], MIX_LABELS[field]), levelText(now[field], MIX_LABELS[field]))));

function audioLines(item) {
  if (item.channel === 'mix') return mixLines(isObj(item.before) ? item.before : {}, isObj(item.after) ? item.after : {});
  const label = item.channel === 'sfx' ? S.lines.sfx : S.lines.music;
  const was = isObj(item.before) ? item.before : {};
  const now = isObj(item.after) ? item.after : {};
  return Object.keys(now).filter((k) => k !== 'volumePercent').map((field) => {
    if (field === 'volumeDb') return moved((m) => fill(S.lines.level, label, m), was.volumePercent, now.volumePercent, percentText);
    return moved((m) => fill(S.lines.setting, label, `${field}: ${m}`), was[field], now[field]);
  });
}

function timingLines(item) {
  const was = isObj(item.before) ? item.before : {};
  const now = isObj(item.after) ? item.after : {};
  if (item.labelKey === 'diff.timing.speed') {
    const length = bothNumbers(was.durationSeconds, now.durationSeconds) ? fill(S.lines.paceLength, move(secondsText(was.durationSeconds), secondsText(now.durationSeconds, now.durationEstimated === true))) : '';
    return [moved(S.lines.pace, was.speed, now.speed, speedText), length];
  }
  if (item.labelKey === 'diff.timing.speed_range') {
    const words = typeof item.text === 'string' && item.text ? fill(S.lines.partWords, item.text.slice(0, 160)) : '';
    const rate = (v) => (isNum(v) ? speedText(v) : S.lines.normal);
    return [words, fill(S.lines.partSpeed, move(rate(was.speed), rate(now.speed)))];
  }
  if (item.labelKey === 'diff.timing.pauses') {
    const sides = Object.keys(now).map((side) => `${side === 'broll' ? 'b-roll' : side} ${move(isNum(was[side]) ? speedText(was[side]) : S.lines.normal, isNum(now[side]) ? speedText(now[side]) : S.lines.normal)}`);
    return [fill(S.lines.pauses, sides.join(', '))];
  }
  return [moved(S.lines.pauses, was.pauseScale, now.pauseScale)];
}

const layoutLines = (item) => {
  if (item.field === 'layout') return [moved(S.lines.layout, item.before?.layout, item.after?.layout, layoutName)];
  if (item.field === 'cardStyle') return [moved(S.lines.cardStyle, item.before?.cardStyle, item.after?.cardStyle)];
  if (item.field === 'clip') return [moved(S.lines.clip, item.before, item.after)];
  return [S.lines.motion];
};

const orderLines = (item) => {
  const change = item.change;
  if (change === 'move') return [fill(S.lines.moveTo, String((item.before?.index ?? 0) + 1), String((item.after?.index ?? 0) + 1))];
  return [S.lines[change] ?? ''];
};

const BY_KIND = {
  cut: cutLines,
  captions_text: cueLines,
  captions_style: (item) => [moved((m) => fill(S.lines.change, `${S.kinds.captions_style} ${show(item.field)}`, m), item.before, item.after)],
  layout: layoutLines,
  audio: audioLines,
  timing: timingLines,
  length: (item) => (bothNumbers(item.lengthBefore, item.lengthAfter)
    ? [fill(S.lines.videoLength, move(secondsText(item.lengthBefore), secondsText(item.lengthAfter, true))), item.lengthComplete === false ? S.lines.lengthPartial : '']
    : []),
  order: orderLines,
  other: (item) => [moved((m) => fill(S.lines.change, String(item.field ?? S.kinds.other).replace(/_/g, ' '), m), item.before, item.after)],
};
const MAX_WORDS = 40;
const WHOLE = new Set(['timing', 'length', 'audio', 'captions_style']);

function placeLines(item, estimated) {
  if (WHOLE.has(item.kind)) return [];
  const now = formatRange(item.oldRange);
  const after = formatRange(item.newRange, true);
  const delta = item.kind === 'cut' ? formatDelta(item.deltaSeconds, estimated) : '';
  return [now ? fill(S.lines.now, now) : '', after ? fill(S.lines.after, after) : '', delta ? fill(S.lines.delta, delta) : ''];
}

/** Words of a cut as removed (or added when the change puts them back); caption words come with their own operation. */
function wordsOf(item) {
  if (!Array.isArray(item.words)) return [];
  const op = /^diff\.cut\.restore/.test(String(item.labelKey)) ? 'added' : 'removed';
  return item.words.filter(isObj).map((w) => (typeof w.op === 'string' ? { op: w.op, text: String(w.text ?? '') } : { op: item.kind === 'cut' ? op : 'same', text: String(w.text ?? '') })).filter((w) => w.text);
}

/**
 * One diff item as { kind, title, lines, words, moreWords, oldRange, estimated, checkAgainstVoice }. `oldRange` is the place on the
 * render now playing (for "Play old"), or null when there is none or it is not a forward range.
 */
export function diffSummary(item) {
  const it = isObj(item) ? item : {};
  const kind = typeof it.kind === 'string' && own(S.kinds, it.kind) ? it.kind : 'other';
  const estimated = it.estimated === true;
  let lines = [];
  try { lines = tidy([...(BY_KIND[kind] ?? BY_KIND.other)(it), ...placeLines({ ...it, kind }, estimated)]); } catch { lines = []; }
  const words = wordsOf(it);
  return {
    kind,
    title: own(S.diffTitles, it.labelKey) ?? S.diffTitles.other,
    lines: lines.length ? lines : [S.changeFallback],
    words: words.slice(0, MAX_WORDS),
    moreWords: Math.max(0, words.length - MAX_WORDS),
    oldRange: !WHOLE.has(kind) && validRange(it.oldRange) ? { from: it.oldRange.from, to: it.oldRange.to } : null,
    estimated,
    checkAgainstVoice: it.checkAgainstVoice === true,
  };
}

const pauseText = (c) => [isNum(c.face) ? fill(S.commands.face, c.face.toFixed(2)) : '', isNum(c.broll) ? fill(S.commands.broll, c.broll.toFixed(2)) : ''].filter(Boolean).join(', ');
const sfxText = (c) => tidy([c.enabled === true ? S.commands.sfxOn : c.enabled === false ? S.commands.sfxOff : '', isNum(c.volumeDb) ? fill(S.commands.sfxLevel, percentOf(c.volumeDb)) : '']).join(', ');

const COMMANDS = {
  'line.decision': (c) => (c.decision === 'drop' ? S.commands.drop : c.decision === 'leave' ? S.commands.leave : S.commands.clear),
  'take.exclude': (c) => fill(S.commands.excludeWords, c.firstWord + 1, c.lastWord + 1),
  'trim.atWord': (c) => fill(S.commands.trim, c.sceneIndex + 1, fill(c.side === 'start' ? S.commands.start : S.commands.end, c.wordIndex + 1)),
  'caption.override': (c) => fill(S.commands.captionReads, c.cueIndex + 1, String(c.text ?? '').slice(0, 200)),
  'scene.layout': (c) => fill(S.commands.layout, layoutName(c.layout)),
  'pace.set': (c) => fill(S.commands.pace, Number(c.speed).toFixed(2)),
  'pauses.set': (c) => fill(S.commands.pauses, pauseText(c)),
  'music.set': (c) => fill(S.commands.music, percentOf(c.volumeDb)),
  'sfx.set': sfxText,
  'point.move': (c) => fill(S.commands.move, c.toIndex + 1),
};

/** The change a suggestion makes, from its editor command alone, as one plain sentence. */
export function commandSummary(command) {
  const make = isObj(command) && Object.hasOwn(COMMANDS, command.type) ? COMMANDS[command.type] : null;
  if (!make) return S.changeFallback;
  try {
    const text = make(command);
    return typeof text === 'string' && text.trim() && !/NaN|undefined/.test(text) ? text : S.changeFallback;
  } catch { return S.changeFallback; }
}
