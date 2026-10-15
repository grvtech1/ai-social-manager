import { api, act, html, mount, badge, modal, field, state, toast } from '../lib.js';

export async function render(el) {
  async function load() {
    const [slots, topics] = await Promise.all([api('GET', '/api/calendar'), api('GET', '/api/topics?status=candidate')]);
    const weeks = {};
    for (const s of slots) {
      const d = new Date(`${s.date}T00:00:00Z`);
      const monday = new Date(d);
      monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      (weeks[monday.toISOString().slice(0, 10)] ??= []).push(s);
    }
    const mix = state.settings?.contentMix ?? {};
    mount(el, html`
      <div class="view-head">
        <div><h1>30-day editorial calendar</h1><p class="muted">Mix hypothesis: ${mix.tutorial}% tutorials · ${mix.news}% verified news · ${mix.experiment}% experiments/comparisons (edit in Setup). One experiment variable per week. News is filled only 1–2 days ahead so it stays fresh.</p></div>
        <div class="row"><button class="btn" data-gen="fill">Fill empty days</button><button class="btn" data-gen="replan">Re-plan unstarted slots</button></div>
      </div>
      ${!slots.length ? html`<div class="empty">No calendar yet. <button class="btn primary" data-gen="fill">Generate 30 days</button></div>` : ''}
      ${Object.entries(weeks).map(([wk, list]) => {
        const exp = list.find((s) => s.experiment)?.experiment;
        return html`<div class="calendar-week"><div class="spread"><h2>Week of ${wk}</h2>${exp ? html`<span class="badge info">Experiment: ${exp.variable.replace(/_/g, ' ')}</span>` : html`<span class="badge">Baseline week</span>`}</div>
          ${list.map((s) => html`<div class="slot ${s.pillar}">
            <div><strong>${s.date}</strong><div class="small muted">${new Date(`${s.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })}</div><div class="row small">${badge(s.status)}</div></div>
            <div>
              <div><strong>${s.title}</strong></div>
              <div class="small muted">${s.pillar} · ${s.series ?? '—'} · ${s.format ?? ''} · ~${s.duration_s ?? '?'}s · ${s.kind === 'evergreen' ? 'evergreen' : 'time-sensitive'} · viewer action: ${s.viewer_action ?? '—'}</div>
              ${s.problem ? html`<div class="small">Problem: ${s.problem}</div>` : ''}
              ${s.hook ? html`<div class="small">Hook: “${s.hook}”</div>` : ''}
              <div class="small">Assets: ${s.assets_needed ?? '—'}</div>
              ${s.sources.length ? html`<div class="small">Sources: ${s.sources.map((x, i) => html`${i ? ', ' : ''}<a href="${x.url}" target="_blank" rel="noopener noreferrer">${x.publisher}</a>`)}</div>` : ''}
              ${s.experiment ? html`<div class="small">Experiment: <strong>${s.experiment.variable.replace(/_/g, ' ')} = ${s.experiment.variant}</strong></div>` : ''}
              ${s.notes ? html`<div class="help">${s.notes}</div>` : ''}
            </div>
            <div class="stack">
              ${s.content_id ? html`<a class="btn sm" href="#/studio/${s.content_id}">Open in studio</a>` : html`<button class="btn sm primary" data-produce="${s.id}" ${s.topic_id ? '' : 'disabled'} title="${s.topic_id ? 'Make the video for this slot' : 'Pick a topic first'}">Produce</button><button class="btn sm" data-pick="${s.id}">${s.topic_id ? 'Change topic' : 'Pick topic'}</button>`}
              <button class="btn sm ghost" data-edit="${s.id}">Edit</button>
            </div>
          </div>`)}</div>`;
      })}
    `);
    el.querySelectorAll('[data-gen]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const r = await api('POST', '/api/calendar/generate', { days: 30, overwrite: b.dataset.gen === 'replan' });
        await load();
        return r;
      }, (r) => `Planned ${r.created} slot(s) from ${r.start} to ${r.end}`);
    });
    el.querySelectorAll('[data-produce]').forEach((b) => {
      b.onclick = () => act(b, async () => {
        const r = await api('POST', `/api/calendar/${b.dataset.produce}/produce`);
        location.hash = `#/studio/${r.item.id}`;
      });
    });
    el.querySelectorAll('[data-pick]').forEach((b) => {
      b.onclick = () => {
        const close = modal('Pick a topic for this slot', html`<p class="small muted">Ranked by the explainable score (see Research for the breakdown).</p>
          ${field({ label: 'Topic', name: 'topic', type: 'select', options: topics.map((t) => ({ value: t.id, label: `${t.score.toFixed(2)} · ${t.pillar} · ${t.title.slice(0, 80)}` })) })}
          <button class="btn primary" data-go type="button">Use topic</button>`.toString(), {
          onMount: (body) => {
            body.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
              await api('PUT', `/api/calendar/${b.dataset.pick}`, { topic_id: body.querySelector('[name=topic]').value });
              close();
              await load();
            }, 'Topic set');
          },
        });
      };
    });
    el.querySelectorAll('[data-edit]').forEach((b) => {
      const s = slots.find((x) => x.id === b.dataset.edit);
      b.onclick = () => {
        const close = modal(`Edit ${s.date}`, html`
          ${field({ label: 'Title', name: 'title', value: s.title })}${field({ label: 'Hook', name: 'hook', value: s.hook ?? '' })}
          ${field({ label: 'Date', name: 'date', type: 'date', value: s.date })}
          ${field({ label: 'Status', name: 'status', type: 'select', value: s.status, options: ['planned', 'in_production', 'done', 'skipped'] })}
          ${field({ label: 'Notes', name: 'notes', type: 'textarea', value: s.notes ?? '' })}
          <button class="btn primary" data-go type="button">Save</button>`.toString(), {
          onMount: (body) => {
            body.querySelector('[data-go]').onclick = (e) => act(e.target, async () => {
              const v = (n) => body.querySelector(`[name=${n}]`).value;
              await api('PUT', `/api/calendar/${s.id}`, { title: v('title'), hook: v('hook'), date: v('date'), status: v('status'), notes: v('notes') });
              close();
              await load();
            }, 'Saved');
          },
        });
      };
    });
  }
  await load();
}

export { toast };
