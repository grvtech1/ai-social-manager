// W0.5: what the Post to Facebook card says, from the status the server returned. No DOM, no network.
// Times come from the server already written in his timezone (slotText); nothing here converts a time.
import { FB_SWITCH as T } from '../../strings/en.fb-switch.js';

const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const SHOWN_ROWS = 5;

const rowText = (p) => {
  const when = p.slotText ?? p.scheduledAt ?? '';
  return p.title ? fill(T.skippedRow, { title: p.title, when }) : fill(T.skippedRowNoTitle, { when });
};
const rowsOf = (list) => Object.freeze((list?.posts ?? []).slice(0, SHOWN_ROWS).map(rowText));

/** null when the status could not be read (the card then says so instead of guessing). */
export function switchModel(status) {
  if (!status || typeof status.on !== 'boolean') return null;
  const skipped = status.skipped ?? { count: 0, posts: [] };
  const ahead = status.willNotGoOut ?? { count: 0, posts: [] };
  return Object.freeze({
    on: status.on,
    heading: fill(T.state, { state: status.on ? T.on : T.off }),
    tone: status.on ? 'ok' : 'off',
    toggleLabel: status.on ? T.turnOff : T.turnOn,
    note: status.on ? T.noteOn : T.noteOff,
    unreadable: status.unreadable === true ? T.unreadable : '',
    skippedLine: skipped.count === 1 ? T.skippedOne : skipped.count > 1 ? fill(T.skippedMany, { n: skipped.count }) : '',
    skippedRows: rowsOf(skipped),
    aheadLine: ahead.count > 0 ? T.willNotGoTitle : '',
    aheadRows: rowsOf(ahead),
  });
}

/** The confirm box before turning off: the sentence, up to 5 rows (title and slot), and "and N more". */
export function preflightView(pre) {
  const rows = Array.isArray(pre?.rows) ? pre.rows : [];
  const lines = rows.slice(0, SHOWN_ROWS).map((r) => (r.kind === 'version' ? fill(T.versionRow, { title: r.title }) : rowText({ title: r.title, slotText: r.slotText })));
  return Object.freeze({ message: String(pre?.message ?? ''), lines: Object.freeze(lines), more: rows.length > SHOWN_ROWS ? fill(T.more, { n: rows.length - SHOWN_ROWS }) : '' });
}
