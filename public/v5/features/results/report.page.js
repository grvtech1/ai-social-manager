// Results: reads the weekly reports (GET /api/reports) and opens one. It only reads: the report is made from Settings.
import { parseReport, videosOfWeek, weeksOf } from './report.model.js';
import { reportAnswer, reportView } from './report.view.js';

/** `slot` takes the whole block; `posts` are the published posts, for the links to the week's videos. */
export function createReport({ slot, posts, api, live, answer }) {
  if (!slot?.addEventListener) return;
  let weeks = [];
  let turn = 0; // the answer of an earlier press is dropped

  const draw = state => {
    slot.innerHTML = String(reportView({ weeks, ...state }));
    const words = reportAnswer({ weeks, ...state });
    if (answer) answer.textContent = words ? `· ${words}` : '';
  };

  async function show(week) {
    const mine = ++turn;
    let next;
    try {
      const full = await api('GET', `/api/reports/${encodeURIComponent(week.id)}`);
      next = { status: 'ready', week, report: parseReport(full?.body_md), videos: videosOfWeek(posts, week.period_start, week.period_end) };
    } catch {
      next = { status: 'failed' };
    }
    if (!live() || mine !== turn) return false;
    draw(next);
    return true;
  }

  async function load() {
    draw({ status: 'loading' });
    try {
      const rows = await api('GET', '/api/reports?kind=weekly');
      if (!Array.isArray(rows)) throw new TypeError('not a list');
      weeks = weeksOf(rows);
    } catch {
      if (live()) draw({ status: 'failed' });
      return;
    }
    if (!live()) return;
    if (weeks.length) await show(weeks[0]);
    else draw({ status: 'ready', week: null });
  }

  slot.addEventListener('click', async event => {
    if (event.target.closest('[data-report-retry]')) return load();
    const id = event.target.closest('[data-week]')?.dataset.week;
    const week = weeks.find(w => w.id === id);
    if (week && await show(week)) slot.querySelector?.('[data-report-title]')?.focus();
  });
  load();
}
