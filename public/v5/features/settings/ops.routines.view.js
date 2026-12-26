// App v5 (UI3 E1): the two cards with a routine he can start by hand, as markup: the scripts of his plan, and the folder of the week that he posts himself.
// Pure: state in, markup out (core/html.js escapes every value). On a phone they only show; nothing can be started there, and the place of the folder on the
// laptop is not shown. A link he posted is only text here, never something to press. Nothing carries a style attribute.
import { html } from '../../core/html.js';
import { operations as S } from '../../strings/en.operations.js';
import { opsRoutines as R } from '../../strings/en.ops-routines.js';
import { fieldHref } from './settings.model.js';
import { fill, plural, whenText } from './ops.text.model.js';
import { platformName, readLinks } from './ops.links.model.js';
import { isGoing, isOpen, rangeOf, scriptsBlocked, scriptsLine, scriptsOutcome, weekOutcome } from './ops.routines.model.js';
import { button, confirmView, headView, laptopLine, lineView, messageView, stateLine } from './ops.view.parts.js';

const W = R.scripts;
const F = R.week;
const L = F.links;
const TOPICS_SHOWN = 8;
const LINES_SHOWN = 30;
const link = (href, text) => html`<a href="${href}">${text}</a>`;
/** Where he goes next. How many scripts may wait has no place on any screen yet, so there is no link for it. */
const WHERE_TO = new Map([['started', link('#/videos', F.videos)], ['enough', link('#/record', W.record)], ['none', link('#/calendar', W.calendar)]]);

const going = (state, part) => isGoing(part, state.src.jobs.data, state.follow[part]);
const STILL = Object.freeze({ tone: 'info', text: R.still });

/** What the card says about its job: while it runs (also when the app started it by itself), and how the one that was started here ended. */
function saidView(state, part, ended) {
  if (state.busy?.part === part) return html`<p class="ops-msg" role="status" data-tone="info">${R.working}</p>`;
  const outcome = going(state, part) && !isOpen(state.follow[part]?.phase) ? STILL : ended;
  if (!outcome) return '';
  const more = WHERE_TO.get(outcome.why);
  return html`<p class="ops-msg" role="${outcome.tone === 'error' ? 'alert' : 'status'}" data-tone="${outcome.tone}">${outcome.text}${more ? html` ${more}` : ''}</p>`;
}

/** The head of a card, and what it shows until it has been read. `body` is only asked for once there is something to show. */
function card(state, part, sub, body) {
  const src = state.src[part];
  const top = html`${headView(part, { locked: state.busy !== null, busy: src.reading })}<p class="set-hint">${sub}</p>`;
  if (src.status !== 'ready') return html`${top}${stateLine(part, src)}${messageView(state.notes[part], part)}`;
  return html`${top}${body(src.data, state.busy !== null || src.reading)}`;
}

function topicList(topics) {
  if (!topics.length) return '';
  const rows = topics.slice(0, TOPICS_SHOWN).map((t) => html`<li><b>${t.day || S.unknown}</b> ${t.title}</li>`);
  const rest = topics.length > TOPICS_SHOWN ? html`<li>${fill(R.more, { n: topics.length - TOPICS_SHOWN })}</li>` : '';
  return html`<ul class="rt-list" aria-label="${W.list}">${rows}${rest}</ul>`;
}

export function scriptsView(state, { phone }) {
  return card(state, 'scripts', W.sub, (s, locked) => {
    const blocked = scriptsBlocked(s);
    const start = blocked ? html`<p>${blocked.text} ${WHERE_TO.get(blocked.why)}</p>`
      : phone ? laptopLine() : going(state, 'scripts') ? ''
        : html`<div class="ops-act">${button({ act: 'act', kind: 'scripts-write', fid: 'scripts-write', part: 'scripts', label: W.button, primary: true, small: false, locked })}</div>`;
    const auto = html`<p class="set-hint">${s.byItself ? W.byItself : W.notByItself} ${link(fieldHref('production.autoDraftDaysAhead'), W.setting)}</p>`;
    return html`${blocked?.why === 'none' ? '' : lineView('scripts', scriptsLine(s))}${topicList(s.topics)}${start}${messageView(state.notes.scripts, 'scripts')}${saidView(state, 'scripts', scriptsOutcome(state.follow.scripts, s))}${state.confirm?.part === 'scripts' ? confirmView(state.confirm) : ''}${auto}`;
  });
}

/** One folder on his disk, drawn as one: the days on its tab, then what is in it, where it lies and what was left out. */
function folderView(f, { phone, timeZone }) {
  const inside = [f.videos === null ? S.notReported : plural(f.videos, F.count), f.spare ? plural(f.spare, F.spare) : '', f.made ? fill(F.madeAt, { when: whenText(f.made, timeZone) }) : ''].filter(Boolean).join('. ');
  const where = phone ? '' : html`<p><b>${F.where}</b> <code class="rt-path">${f.dir}</code></p>`;
  const out = f.problems.length ? html`<p><b>${F.leftOut}</b></p><ul class="rt-list">${f.problems.map((p) => html`<li>${p}</li>`)}</ul>` : '';
  return html`<li class="rt-folder"><h5 class="rt-tab">${rangeOf(f.start, f.end)}</h5><div class="rt-in"><p>${inside}.</p>${where}${out}</div></li>`;
}

function foldersView(folders, ctx) {
  if (!folders.length) return html`<h4>${F.folders}</h4><p>${F.noFolder}</p>`;
  const [newest, ...older] = folders;
  const rest = older.length ? html`<details class="rt-more"><summary>${plural(older.length, F.older)}</summary><ul class="rt-folders">${older.map((f) => folderView(f, ctx))}</ul></details>` : '';
  return html`<h4>${F.folders}</h4><ul class="rt-folders">${folderView(newest, ctx)}</ul>${rest}`;
}

/** The lines of the file he chose, before anything is sent: which video, where, and the link as text. Lines without a link are only counted. */
function chosenView(chosen, locked) {
  const read = chosen.why ? { ok: false, why: chosen.why } : readLinks(chosen.text);
  const drop = button({ act: 'drop-links', fid: 'links-drop', part: 'week', label: L.drop, small: false });
  if (!read.ok) return html`<p class="ops-msg" role="alert" data-tone="error">${L.bad[read.why]}</p>`;
  const rows = read.lines.filter((l) => l.url);
  const counted = `${plural(read.links, L.found)}, ${read.empty === 0 ? L.empty.none : plural(read.empty, L.empty)}.`;
  const list = rows.length ? html`<ul class="rt-links">${rows.slice(0, LINES_SHOWN).map((l) => html`<li><b>${l.title || R.noName}</b> <span>${platformName(l.platform)}</span> <span class="rt-url">${l.url}</span></li>`)}${rows.length > LINES_SHOWN ? html`<li>${fill(R.more, { n: rows.length - LINES_SHOWN })}</li>` : ''}</ul>` : '';
  const send = rows.length ? button({ act: 'act', kind: 'links-read', fid: 'links-read', part: 'week', label: plural(rows.length, L.send), primary: true, small: false, locked }) : '';
  return html`<div class="rt-sheet" role="group" aria-labelledby="rt-links-h"><p id="rt-links-h" tabindex="-1" data-fid="links-head"><b>${fill(L.reading, { name: chosen.name })}</b> ${counted}</p>${list}<p class="set-hint">${rows.length ? L.note : L.noLinks}</p><div class="ops-act">${send}${drop}</div></div>`;
}

function notedView(noted) {
  const rows = noted.refused.map((r) => html`<li>${r.line === null ? '' : html`<b>${fill(L.line, { n: r.line })}</b> `}${[r.title, r.platform].filter(Boolean).join(', ')}${r.title || r.platform ? ': ' : ''}${r.why}</li>`);
  return html`<div class="ops-msg" role="status" data-tone="${rows.length ? 'info' : 'ok'}"><p>${noted.text} ${noted.head}</p>${rows.length ? html`<ul class="rt-list">${rows}</ul>` : ''}</div>`;
}

function linksView(state, { picks }, locked) {
  const chosen = picks?.links ?? null;
  const pick = html`<label class="btn rt-file"><input type="file" accept=".csv,text/csv" data-ops-pick="links" data-fid="links-file">${chosen ? L.other : L.choose}</label>`;
  return html`<h4>${L.title}</h4><p>${L.how}</p><div class="ops-act">${pick}</div>${chosen ? chosenView(chosen, locked) : state.links ? notedView(state.links) : ''}`;
}

export function weekView(state, ctx) {
  const { phone } = ctx;
  return card(state, 'week', F.sub, (w, locked) => {
    const start = !w.ready ? html`<p>${F.nothing} ${link('#/videos', F.videos)}</p>`
      : html`${lineView('week', plural(w.ready, F.ready))}${phone ? laptopLine() : going(state, 'week') ? '' : html`<div class="ops-act">${button({ act: 'act', kind: 'week-make', fid: 'week-make', part: 'week', label: F.button, primary: true, small: false, locked })}</div>`}`;
    const auto = html`<p class="set-hint">${w.auto ? fill(F.auto, w.auto) : F.notAuto} ${link(fieldHref('export.weeklyBundle'), F.setting)}</p>`;
    return html`${start}${messageView(state.notes.week, 'week')}${saidView(state, 'week', weekOutcome(state.follow.week))}${state.confirm?.part === 'week' ? confirmView(state.confirm) : ''}${auto}${foldersView(w.folders, ctx)}${phone ? '' : linksView(state, ctx, locked)}`;
  });
}
