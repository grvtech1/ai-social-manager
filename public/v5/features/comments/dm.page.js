// App v5 Comments, tool "Comment to DM": for one video the word, the message and the link; what is connected; a check that sends nothing.
// Off unless he switches it on, and switching it on asks first. The server decides what a phone may change.
import { html } from '../../core/html.js';
import { fmt } from '../../strings/en.js';
import { COM } from '../../strings/en.comments.js';
import { formOf, ruleOf, problemOf, asksFirst, askText, sameRule, readiness } from './dm.model.js';

const D = COM.dm;
export const title = D.title;
export const lead = D.lead;

export const readyView = (d) => html`<section class="cm-ready" aria-labelledby="cm-ready-h"><h2 id="cm-ready-h">${D.ready.heading}</h2><ul>
  ${readiness(d).map((r) => html`<li class="${r.ok ? 'cm-yes' : 'cm-no'}"><span aria-hidden="true">${r.ok ? '✓' : '✗'}</span> ${r.text}</li>`)}</ul>
  ${readiness(d).some((r) => !r.ok) ? html`<a class="cm-link" href="#/settings">${D.ready.fix}</a>` : ''}</section>`;

export const chooseView = (videos, id) => html`<label class="cm-field">${D.video}<select id="cm-dm-video"><option value="">${D.choose}</option>
  ${videos.map((v) => html`<option value="${v.id}"${v.id === id ? html` selected` : ''}>${v.title}${v.rule?.enabled === 1 ? ' (on)' : ''}</option>`)}</select></label>`;

export function ruleView(v) {
  const f = formOf(v.rule);
  const c = v.counts ?? {};
  return html`<form class="cm-form cm-slip-form" id="cm-dm">
    <p class="cm-hint">${v.posts?.length ? D.live : D.notYet}</p>
    ${v.rule?.problem ? html`<p class="cm-bad">${fmt(D.problem, { why: v.rule.problem })}</p>` : ''}
    <label class="cm-tick"><input type="checkbox" name="every"${f.every ? html` checked` : ''}> ${D.every}</label>
    <label class="cm-field">${D.word}<input type="text" name="words" value="${f.words}" maxlength="200" autocomplete="off"></label>
    <label class="cm-field">${D.message}<textarea name="message" rows="4" maxlength="900">${f.message}</textarea></label>
    <label class="cm-field">${D.link}<input type="url" name="link" value="${f.link}" maxlength="500" autocomplete="off"></label>
    <label class="cm-field">${D.publicReply}<input type="text" name="publicReply" value="${f.publicReply}" maxlength="300" autocomplete="off"></label>
    <label class="cm-tick cm-on-tick"><input type="checkbox" name="enabled"${f.enabled ? html` checked` : ''}> ${D.on}</label>
    <div id="cm-dm-ask"></div>
    <p class="cm-acts"><button type="submit" class="btn y cm-main">${D.save}</button><button type="button" class="btn" id="cm-dm-check">${D.check}</button></p>
    <div id="cm-dm-out"></div>
    ${v.rule ? html`<p class="cm-hint">${fmt(D.counts, { sent: c.sent ?? 0, failed: c.failed ?? 0, skipped: c.skipped ?? 0 })}</p>` : ''}
  </form>`;
}

export const askView = (form, { wasOn = false } = {}) => html`<div class="cm-ask confirm" role="alertdialog" aria-labelledby="cm-on-h" aria-describedby="cm-on-why">
  <p class="cm-ask-h" id="cm-on-h">${wasOn ? D.changeHead : D.confirmHead}</p><p id="cm-on-why">${askText(form)}</p>
  <p class="cm-ask-acts"><button type="button" class="btn y" data-dm="yes">${wasOn ? D.changeYes : D.confirmYes}</button><button type="button" class="btn" data-dm="no" data-cancel>${D.confirmNo}</button></p></div>`;

/** What the dry run found, never "nobody" after a reading that failed. */
export function checkView(r, why) {
  if (r.problems?.length) return html`<p class="cm-bad">${fmt(D.checkFailed, { why: why({ message: r.problems.map((p) => p.problem).join('. ') }) })}</p>`;
  // A sentence is the reason nothing was looked at; a number is how many comments were passed over, and the list still stands.
  if (typeof r.skipped === 'string') return html`<p class="cm-warn">${r.skipped}</p>`;
  if (r.wouldSend?.length) {
    return html`<p>${r.wouldSend.length === 1 ? D.would.one : fmt(D.would.other, { n: r.wouldSend.length })}</p>
      <ul class="cm-would">${r.wouldSend.map((w) => html`<li><b>${w.username}</b> ${w.text}</li>`)}</ul>`;
  }
  return html`<p>${r.checkedPosts ? D.nobody : D.notLive}</p>`;
}

const readForm = (form) => ({
  every: form.elements.every.checked, words: form.elements.words.value, message: form.elements.message.value, link: form.elements.link.value,
  publicReply: form.elements.publicReply.value, enabled: form.elements.enabled.checked,
});

export function mount(root, { api, params, say, why }) {
  let alive = true;
  let list = null;
  let video = null;
  let busy = false;
  let asked = null; // the rule the question on screen describes; "Yes" saves exactly that
  root.innerHTML = String(html`<p class="cm-hint">${D.loading}</p>`);
  const bad = (words) => html`<p class="cm-bad" role="alert">${words}</p>`;
  const out = (markup) => {
    const at = root.querySelector('#cm-dm-out');
    at.innerHTML = String(markup);
    say(at.textContent.trim());
  };

  function draw(note = '') {
    const rule = video ? ruleView(video) : list.videos.length ? '' : html`<p class="cm-hint">${D.noVideos}</p>`;
    root.innerHTML = String(html`${readyView(list)}${list.videos.length ? chooseView(list.videos, video?.id ?? '') : ''}<div id="cm-dm-rule">${rule}</div>`);
    if (note) out(note);
  }

  async function choose(id, note) {
    if (!id) { video = null; draw(); return; }
    try {
      const one = await api.dmOne(id);
      if (!alive) return;
      video = { ...list.videos.find((v) => v.id === id), ...one, id };
      list = { ...list, globalEnabled: one.globalEnabled, connected: one.connected, scope: one.scope, videos: list.videos.map((v) => (v.id === id ? { ...v, rule: one.rule } : v)) };
      draw(note);
    } catch (err) {
      if (alive) root.querySelector('#cm-dm-rule').innerHTML = String(bad(fmt(D.loadFailed, { why: why(err) })));
    }
  }

  api.dmList().then((d) => {
    if (!alive) return;
    list = { ...d, videos: d.videos ?? [] };
    const first = list.videos.find((v) => v.id === params?.id) ?? list.videos.find((v) => v.rule?.enabled === 1) ?? list.videos[0];
    draw();
    if (first) choose(first.id);
  }, (err) => { if (alive) root.innerHTML = String(bad(fmt(D.loadFailed, { why: why(err) }))); });

  async function save(form) {
    if (busy) return;
    busy = true;
    const id = video.id;
    const button = root.querySelector('#cm-dm button[type="submit"]');
    button.disabled = true;
    button.textContent = D.saving;
    try {
      const saved = await api.dmSave(id, ruleOf(form, video.rule));
      if (!alive) return;
      await choose(id, html`<p class="cm-ok">${saved?.enabled === 1 ? D.savedOn : D.savedOff}</p>`);
    } catch (err) {
      if (!alive) return;
      out(bad(fmt(D.failed, { why: why(err) })));
      button.disabled = false;
      button.textContent = D.save;
    } finally {
      busy = false;
    }
  }

  root.addEventListener('change', (ev) => { if (ev.target.id === 'cm-dm-video') choose(ev.target.value); });
  // He changed the form while asked: the question no longer describes it, so it goes.
  root.addEventListener('input', (ev) => {
    if (!asked || !ev.target.closest('#cm-dm') || ev.target.closest('#cm-dm-ask')) return;
    asked = null;
    root.querySelector('#cm-dm-ask').innerHTML = '';
  });
  root.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const form = readForm(ev.target);
    const problem = problemOf(form);
    if (problem) { out(bad(problem)); return; }
    if (!asksFirst(form, video.rule)) { save(form); return; }
    const ask = root.querySelector('#cm-dm-ask');
    asked = form;
    ask.innerHTML = String(askView(form, { wasOn: video.rule?.enabled === 1 }));
    ask.querySelector('[data-dm="no"]').focus();
    say(askText(form));
  });
  root.addEventListener('click', async (ev) => {
    const answer = ev.target.closest('[data-dm]')?.dataset.dm;
    if (answer) {
      const form = root.querySelector('#cm-dm');
      root.querySelector('#cm-dm-ask').innerHTML = '';
      if (answer === 'yes' && asked) save(asked);
      else form.elements.enabled.focus();
      asked = null;
      return;
    }
    const check = ev.target.closest('#cm-dm-check');
    if (!check || busy) return;
    if (!sameRule(readForm(root.querySelector('#cm-dm')), video.rule)) { out(html`<p class="cm-warn">${D.checkSaved}</p>`); return; }
    const saveButton = root.querySelector('#cm-dm button[type="submit"]');
    busy = true;
    check.disabled = true;
    saveButton.disabled = true; // a Save pressed now would be dropped without a word
    check.textContent = D.checking;
    try {
      const found = await api.dmCheck(video.id);
      if (alive) out(checkView(found, why));
    } catch (err) {
      if (alive) out(bad(fmt(D.checkFailed, { why: why(err) })));
    }
    busy = false;
    check.disabled = false;
    saveButton.disabled = false;
    check.textContent = D.check;
  });

  return () => { alive = false; };
}
