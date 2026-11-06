// R4-V2 P3-B3: the system pill (what the app is doing, in words) and the backup line. Pure builders plus one DOM painter.
// The pill opens Automations (v6 design, as F2 built it); plan 3.3 said #/settings/system, which v6 replaced.
import { esc, fill } from './rail.js';
import { STRINGS as S } from '../../strings/en.js';

export const SYSTEM_HREF = '#/automations';
const STATES = ['running', 'paused', 'stopped'];

/** 'stopped' (publishing is off) beats 'paused' (any part paused) beats 'running'. No data counts as running. */
export function systemState(ops) {
  if (ops?.emergencyStop) return 'stopped';
  return Object.values(ops?.paused ?? {}).some(Boolean) ? 'paused' : 'running';
}

/** The pill. Without a known state it is drawn hidden and painted later by paintSystem(). */
export function systemPill(state) {
  const known = STATES.includes(state);
  const words = known ? S.system[state] : null;
  const attrs = known ? ` data-state="${state}" aria-label="${esc(words.label)}"` : ' hidden';
  return `<a class="sys" href="${SYSTEM_HREF}" data-sys${attrs}><span class="dot" aria-hidden="true"></span><span class="sys-txt" data-sys-text>${known ? esc(words.text) : ''}</span></a>`;
}

/** Shows the state of `ops` in every pill under `root` (the tab bar's and the phone top bar's). */
export function paintSystem(root, ops) {
  const state = systemState(ops);
  const words = S.system[state];
  for (const pill of root.querySelectorAll('[data-sys]')) {
    pill.hidden = false;
    pill.dataset.state = state;
    pill.setAttribute('aria-label', words.label);
    pill.querySelector('[data-sys-text]').textContent = words.text;
  }
}

function clock(iso, tz) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: tz }).format(d);
  } catch {
    return null; // an unknown timezone name: say the backup is fine without the time
  }
}

/** The one line about the last backup ({ ok, at } from GET /api/ops lastBackup), the time in the app's timezone. */
export function backupLine(last, tz = 'Asia/Kolkata') {
  if (!last) return S.backup.none;
  if (!last.ok) return S.backup.failed;
  const time = clock(last.at, tz);
  return time ? fill(S.backup.ok, { time }) : S.backup.okNoTime;
}
