// App v5: Settings > Backups and repairs, how things are in one sentence, and which rows need him. A row that needs him is drawn at the top of the page instead of
// inside its fold (ops.page.js moves it). Only what the app reported as broken counts: a connection that only "needs a look" is said, and moves nothing.
// What could not be read is said too: the page never calls something fine that it does not know. Pure: no DOM, no network, no timers.
import { operations as S } from '../../strings/en.operations.js';
import { boardLine, boardOf } from './ops.board.model.js';
import { fill, plural, whenText } from './ops.text.model.js';
import { keyHref } from './settings.model.js';
import { summaryOf } from './safety.model.js';

const N = S.needs;
/** The row that can put a broken connection right: a backup is saved, disk room is made; the others are listed under Connections. */
const ROW_OF = new Map([['backup', 'backups'], ['disk', 'cleanup']]);
/** Where he puts a broken connection right. For the two keys the app reports one fault only: there is no key (src/ops/health.js). */
const accounts = Object.freeze({ href: keyHref(null), text: N.cure.accounts });
const CURES = new Map([
  ['gemini', Object.freeze({ href: keyHref('gemini_api_key'), text: N.cure.keys })], ['voice', Object.freeze({ href: keyHref(null), text: N.cure.voice })],
  ['youtube', accounts], ['instagram', accounts], ['facebook', accounts],
]);
const KEYS = new Set(['gemini', 'voice']);
const SAFETY = Object.freeze({ href: '#/settings/safety', text: N.cure.safety });

/** The stop or the pause he set himself, as Stop and pause says it, or ''. Paid AI switched off holds none of his work, so it is not named here. */
function heldSay(safety) {
  if (!safety) return '';
  const free = Object.freeze({ ...safety, paused: Object.freeze({ ...safety.paused, paidGeneration: false }) });
  return free.stopped || Object.values(free.paused).some(Boolean) ? summaryOf(free) : '';
}
const labels = (rows) => rows.map((r) => r.label).join(', ');

function backupsSay(list, timeZone) {
  if (!list) return '';
  if (!list.rows.length) return N.noBackup;
  if (list.last?.ok === false) return N.backupFailed;
  return fill(N.oldBackup, { when: whenText(list.rows[0].at, timeZone) || S.unknown });
}

/**
 * { parts, line, more, see, cure }: the rows that need him (in order), the sentence, what runs or waits (a second, small line), the row the link of the
 * sentence leads to (null = there is no link: the row that needs him stands right under it), and the page that puts it right, which is offered instead.
 */
export function needsOf(state, { now, timeZone }) {
  const { jobs, health, ops } = state.src;
  const board = jobs.data ? boardOf(jobs.data.rows, now) : null;
  const doctor = health.data?.doctor.rows ?? [];
  const red = doctor.filter((r) => r.status === 'red');
  const { backups, vault } = ops.data ?? {};
  const says = new Map(); // row -> its sentence
  if (backups && (!backups.rows.length || backups.last?.ok === false || red.some((r) => r.source === 'backup'))) says.set('backups', backupsSay(backups, timeZone));
  if (red.some((r) => r.source === 'disk')) says.set('cleanup', N.disk);
  const broken = red.filter((r) => !says.has(ROW_OF.get(r.source)));
  const [only] = broken;
  if (broken.length === 1 && KEYS.has(only.source)) says.set('health', fill(N.noKey, { name: only.label }));
  else if (broken.length) says.set('health', plural(broken.length, S.health.problems, { list: labels(broken) }));
  if (vault?.configured && (!vault.reachable || vault.lastFailed || (vault.count && vault.stale))) says.set('vault', N.vault);
  const unread = [['health', health], ['backups', ops]].filter(([, src]) => src.status === 'failed').map(([id]) => id);
  const parts = [...says.keys(), ...unread.filter((id) => !says.has(id))];
  const work = board ? boardLine({ ...board, failed: [] }) : '';
  const is = (line, see = null, cure = null) => Object.freeze({ parts: Object.freeze(parts), line, more: work, see, cure });

  const held = heldSay(ops.data?.safety);
  const all = [...(board?.failed.length ? [plural(board.failed.length, S.board.line.failed)] : []), ...says.values()];
  const first = !board?.failed.length && parts[0] === 'health'; // the sentence is about a connection
  if (all.length && held) return is(`${held} ${plural(all.length, N.more)}`, null, SAFETY);
  if (all.length) return is(all.length > 1 ? `${all[0]} ${plural(all.length - 1, N.more)}` : all[0], first ? 'health' : null, first && broken.length === 1 ? CURES.get(only.source) ?? null : null);
  if (jobs.status === 'failed' || unread.length) return is(jobs.status === 'failed' ? S.board.unread : N.unread);
  if (!board || !health.data || !ops.data) return is(S.loading);
  const look = doctor.filter((r) => r.status === 'amber');
  const last = backups?.rows.length ? `${fill(N.lastBackup, { when: whenText(backups.rows[0].at, timeZone) || S.unknown })} ${backups.last?.note ?? ''}`.trim() : '';
  if (held) return is(`${held} ${last}`.trim(), null, SAFETY);
  const fine = look.length ? `${N.notBroken} ${plural(look.length, S.health.checks, { list: labels(look) })}` : doctor.length ? N.fine : N.notBroken;
  return is(`${fine} ${last}`.trim(), look.length ? 'health' : null);
}
