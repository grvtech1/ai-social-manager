// Deliberately small surface over the real UI3 script models and line pictures.
import { html } from './core/html.js';
import { fromLooks } from './features/script/script.data.js';
import { frameView } from './features/script/lines.view.js';
import { clock, headline, menuLooks } from './features/script/lines.model.js';

const csrf = document.querySelector('meta[name="csrf-token"]').content;
const samples = document.querySelector('#samples');
const status = document.querySelector('#status');
const workspace = document.querySelector('#workspace');
const base = () => `/api/content/${encodeURIComponent(samples.value)}`;
let script;

async function request(path, method = 'GET', body) {
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    body: JSON.stringify(body),
  });
  if (res.status === 401) location.replace('/');
  const answer = await res.json();
  if (!answer.ok) throw new Error(answer.error?.message || 'Please reload the sample.');
  return answer.data;
}

function draw() {
  const looks = menuLooks(script);
  workspace.innerHTML = String(html`<div class="sgrid">
    <section class="hpanel"><h2>Choose the opening</h2>
      ${script.hooks.map((hook) => html`<button type="button" class="sample-hook" data-hook="${hook.index}" aria-pressed="${String(hook.chosen)}">
        <b>${hook.chosen ? 'In use' : 'Try this opening'}</b><span>${hook.text}</span>
        <small>${hook.checksPassed} of ${hook.checksTotal} script checks passed</small>
      </button>`)}
    </section>
    <section class="lpanel"><div class="lh"><h2>${headline(script)}</h2>
      ${script.unplanned ? html`<button class="btn k" id="plan" type="button">Plan remaining looks</button>` : html`<span class="tag">All lines planned</span>`}
    </div>
    <div class="lines">${script.lines.map((line) => html`<div class="ln${line.role === 'hook' ? ' hot' : ''}">
      <span class="n">${line.n}</span><span class="tm">${clock(line.at)}</span><div class="say">${line.narration}
      ${line.reason ? html`<small>${line.reason}</small>` : ''}</div>
      <div class="lk"><select data-line="${line.lineId}" aria-label="Look for line ${line.n}">
        <option value="" disabled>Pick a look</option>${looks.map((l) => html`<option value="${l.key}"${l.key === line.look ? html` selected` : ''}>${l.label}</option>`)}
      </select>${frameView(line.frame)}</div>
    </div>`)}</div></section></div>`);
}

async function update(change, focus) {
  if (workspace.inert) return;
  workspace.inert = true;
  samples.disabled = true;
  status.textContent = change ? 'Saving…' : 'Opening the sample…';
  try {
    if (change) await change();
    script = fromLooks(await request(base() + '/looks?hooks=answers'));
    draw();
    status.textContent = change ? 'Saved for this trial.' : 'Choose an opening or change the look of any line.';
  } catch (err) {
    workspace.replaceChildren();
    status.textContent = err.message + ' ';
    const reload = document.createElement('button');
    reload.className = 'btn';
    reload.textContent = 'Reload';
    reload.onclick = () => location.reload();
    status.append(reload);
  } finally {
    samples.disabled = false;
    workspace.inert = false;
    if (focus) workspace.querySelector(focus)?.focus({ preventScroll: true });
  }
}

samples.onchange = () => update();
workspace.onclick = (event) => {
  const button = event.target.closest('button');
  if (button?.id === 'plan') return update(() => request(base() + '/looks/plan', 'POST', {}), '[data-line]');
  const hook = script.hooks.find((h) => String(h.index) === button?.dataset.hook);
  if (hook && !hook.chosen) update(() => request(base() + '/hooks/choose', 'POST', {
    index: hook.index, versionId: script.versionId, text: hook.text,
  }), `[data-hook="${hook.index}"]`);
};
workspace.onchange = ({ target }) => {
  const line = script.lines.find((l) => l.lineId === target.dataset.line);
  if (line) update(() => request(base() + '/looks/' + encodeURIComponent(line.lineId), 'PUT', {
    rev: line.rev, look: target.value,
  }), `[data-line="${CSS.escape(line.lineId)}"]`);
};

try {
  for (const sample of await request('/api/content')) samples.add(new Option(sample.title, sample.id));
  await update();
} catch {
  status.textContent = 'Could not open the samples. Please reload this page.';
}
