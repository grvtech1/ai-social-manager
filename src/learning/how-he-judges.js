// "How he judges" (editor plan Phase 4.5): one short page, built on this PC from what he did (the rules he confirmed,
// how his QC ticks read, which feedback tags keep coming back, his choices in AI Edit) and the lessons the app holds
// itself to (lessons.js). Never his words: only tags, counts, values and the rules' own sentences. His feedback text and
// his chat requests are read by nothing here, and the page may be read by people and by editing tools.
// Written to data/learning/HOW-HE-JUDGES.md when asked for; kept under MAX_LINES.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { listRules } from './rules.js';
import { qcCalibration } from './calibrate.js';
import { tagCounts } from './ledger.js';
import { TAGS } from './registry.js';
import { lessonStatus } from './lessons.js';
import { STORY_KINDS } from '../content/package-schema.js';
import { parseJson } from '../core/util.js';

export const MAX_LINES = 160;
const LOOK_WORDS = { polish: 'light polish', depth: 'light polish + depth', original: 'as recorded' };

const pct = (x) => `${Math.round(x * 100)}%`;
const counted = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`).join(', ');
const tally = (values) => values.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map());
// A stored value names one of the page's own phrases, or nothing (never 'constructor' and the like from the object).
const wordFor = (words, value) => (typeof value === 'string' && Object.hasOwn(words, value) ? words[value] : null);

/** His choices in AI Edit, from the decisions' values only (a chat decision's own words are never read). */
function choiceLines(db) {
  const rows = db.all('SELECT kind, detail_json FROM edit_decisions ORDER BY created_at DESC LIMIT 3000').map((r) => ({ kind: r.kind, d: parseJson(r.detail_json, {}) ?? {} }));
  const of = (kind) => rows.filter((r) => r.kind === kind).map((r) => r.d);
  const lines = [];
  const looks = tally(of('look.presenter').map((d) => wordFor(LOOK_WORDS, d.to)).filter(Boolean));
  if (looks.size) lines.push(`- The look of his camera clip: ${counted(looks)}.`);
  const paces = tally(of('takes.speed').map((d) => (Number.isFinite(d.speed) ? `${d.speed}x` : null)).filter(Boolean));
  if (paces.size) lines.push(`- His pace for a video: ${counted(paces)}.`);
  const chatOps = tally(of('chat').flatMap((d) => (Array.isArray(d.ops) ? d.ops.map(String) : [])));
  if (chatOps.size) lines.push(`- What he changed by chat: ${counted(chatOps)}.`);
  const asked = of('chat').filter((d) => d.asked).length;
  if (asked) lines.push(`- Chat requests asked back as unclear: ${asked}.`);
  const LINE_WORDS = { leave: 'left out (in no take)', drop: 'left out (in a take)', back: 'put back', wait: 'waited for a take' };
  const linesLeft = tally(of('takes.line').map((d) => wordFor(LINE_WORDS, d.decision)).filter(Boolean));
  if (linesLeft.size) lines.push(`- Lines of a script he decided about: ${counted(linesLeft)}.`);
  const pauses = tally(of('takes.pauses').map((d) => (['face', 'broll'].includes(d.layout) && Number.isFinite(d.scale) ? `${d.layout === 'face' ? 'over his face' : 'over B-roll'} x${d.scale}` : null)).filter(Boolean));
  if (pauses.size) lines.push(`- His pauses for a video: ${counted(pauses)}.`);
  // Only the app's own picture kinds reach the page: anything else stored there is left out.
  const cards = tally(of('storyboard.change').map((d) => (STORY_KINDS.includes(d.from) && STORY_KINDS.includes(d.to) ? `${d.from} -> ${d.to}` : null)).filter(Boolean));
  if (cards.size) lines.push(`- Storyboard pictures he changed (what it chose -> what he wanted): ${counted(cards)}.`);
  const orders = tally(of('layout.split_order').map((d) => (d.to === 'clipTop' ? 'the clip on top' : d.to === 'faceTop' ? 'his face on top' : null)).filter(Boolean));
  if (orders.size) lines.push(`- On a half screen: ${counted(orders)}.`);
  const moved = of('point.move').length;
  const removed = of('point.remove').length;
  if (moved || removed) lines.push(`- Points of a script he moved: ${moved}; took out: ${removed}.`);
  return lines;
}

/** The page as markdown. */
export function howHeJudges(db, { now = new Date() } = {}) {
  const rules = listRules(db);
  const confirmed = rules.filter((r) => r.status === 'confirmed');
  const suggested = rules.filter((r) => r.status === 'candidate');
  const ticks = qcCalibration(db).slice(0, 10);
  const tags = Object.entries(tagCounts(db)).sort((a, b) => b[1].videos - a[1].videos || b[1].feedback - a[1].feedback).slice(0, 10);
  const choices = choiceLines(db);
  const lessons = lessonStatus();
  const tickNote = (r) => (r.protected ? ' (always asked)' : r.suggested ? ' (a mute is suggested)' : r.enough && r.high <= 0.3 ? ' (he nearly always fixes it)' : '');
  const lines = [
    '# How he judges',
    '',
    `Built ${now.toISOString().slice(0, 10)} on his PC from what he did in the app: the rules he confirmed, how his QC ticks read, the points his feedback keeps naming and his choices in AI Edit. Never his words: tags, counts, values and the rules' own sentences only.`,
    '',
    '## Rules he confirmed',
    ...(confirmed.length ? confirmed.map((r) => `- ${r.text}`) : ['- None yet.']),
    ...(suggested.length ? ['', '## Suggested, waiting for his yes', ...suggested.map((r) => `- ${r.text}`)] : []),
    '',
    '## What his QC ticks say',
    ...(ticks.length ? ticks.map((r) => `- ${r.label ?? r.check}: left as it was on ${r.leftAsIs} of ${r.videos} video(s), fixed on ${r.fixed} (95%: ${pct(r.low)} to ${pct(r.high)})${tickNote(r)}.`) : ['- No approved video yet.']),
    '',
    '## What his feedback keeps naming',
    ...(tags.length ? tags.map(([tag, c]) => `- ${TAGS[tag] ?? tag}: on ${c.videos} video(s), ${c.feedback} note(s).`) : ['- No feedback yet.']),
    '',
    '## His choices in AI Edit',
    ...(choices.length ? choices : ['- None recorded yet.']),
    '',
    '## Lessons the app holds itself to (AI-PopUp-work/PLAYBOOK.md)',
    ...lessons.map((l) => `- ${l.section}: ${l.lesson}${l.kept ? '' : ' **NOT KEPT: the code no longer holds this.**'}`),
  ];
  const shown = lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES - 1), '- (more in the app: Reports & learning → Rules)'] : lines;
  return `${shown.join('\n')}\n`;
}

/** Writes the page to data/learning/HOW-HE-JUDGES.md: { path, lines, markdown }. */
export function writeHowHeJudges(db, opts = {}) {
  const markdown = howHeJudges(db, opts);
  const dir = path.join(paths.data, 'learning');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'HOW-HE-JUDGES.md');
  const tmp = `${file}.part`;
  fs.writeFileSync(tmp, markdown, 'utf8');
  fs.renameSync(tmp, file);
  return { path: file, lines: markdown.split('\n').length - 1, markdown };
}
