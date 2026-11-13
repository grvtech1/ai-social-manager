// A page the video quotes was flagged "changed" by the re-check: on the NEW UI he clears it in the Checks tab ("Page still says this"),
// as the old Studio did under More -> Sources. Before 13 Nov the new UI had no way to do it: the video stayed blocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDocument } from './v2-fake-dom.mjs';

globalThis.document = createDocument();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const core = await import('../public/v2/shared/status-model.js');
const api = await import('../public/v2/features/videos/videos.api.js');
const model = await import('../public/v2/features/videos/qc-accept.model.js');
const detailView = await import('../public/v2/features/videos/detail.view.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const S = (x) => String(x);
const NOW = Date.parse('2026-11-13T09:00:00Z');

const FRESH = { id: 'sources.fresh', label: 'Time-sensitive sources can be checked', group: 'Accuracy', status: 'fail', detail: 'Some sources are uncaptured or their latest check failed.', fix: 'Open this video\'s More → Sources.' };

function fixture({ state = 'review_required', checks = [{ id: 's1', status: 'changed', confirmable: true }] } = {}) {
  return {
    item: { id: 'c1', title: 'A video', state, current_version_id: 'v1', target_platforms_json: '["youtube","instagram"]' },
    version: { id: 'v1', version_no: 6, package: { scenes: [], sources: [
      { id: 's1', title: 'Claude Fable and Mythos 5.2', publisher: 'Anthropic', url: 'https://www.anthropic.com/claude-fable-and-mythos-5-2' },
      { id: 's2', title: 'Pricing', publisher: 'Anthropic', url: 'javascript:alert(1)' },
    ] } },
    render: { id: 'r1', duration_s: 70 },
    qc: { id: 'q1', render_id: 'r1', result: 'fail', checks: [{ id: 'p1', label: 'Passed one', group: 'g', status: 'pass', detail: '' }, FRESH] },
    urls: { video: '/media/v.mp4' },
    next: { action: 'fix', text: 'Fix the check.' },
    qcOverridable: [], reviewRequired: true,
    qcAccept: { renderId: 'r1', versionId: 'v1', acceptable: [], hard: [{ id: 'sources.fresh', why: 'The video would state something that is not true or not backed.' }], accepted: null, stale: null, privacy: null, screens: { checked: null, stale: null } },
    sourceChecks: checks.map((c) => ({ evidenceId: `ev_${c.id}`, note: 'Page changed since it was captured: 314 pts no longer on the page', ...c, sourceId: c.id })),
  };
}
const videoOf = (d) => core.toVideo(d.item, { posts: [], jobs: [] });
const panelOf = (d) => S(detailView.checksPanelHtml(api.buildDetailModel(d, videoOf(d), { now: NOW, tz: 'Asia/Kolkata', ticked: new Set(), tickedKey: '', screens: { key: '', groups: [] } })));

test('sourcesToConfirm: a flagged page the owner may clear, with its title, safe link and the finding', () => {
  const list = model.sourcesToConfirm(fixture());
  assert.deepEqual(list.map((s) => s.id), ['s1']);
  assert.equal(list[0].title, 'Claude Fable and Mythos 5.2');
  assert.equal(list[0].url, 'https://www.anthropic.com/claude-fable-and-mythos-5-2');
  assert.match(list[0].note, /314 pts/);
});

test('sourcesToConfirm: nothing for a page that is not flagged, a removed page, or a video going out or out', () => {
  assert.deepEqual(model.sourcesToConfirm(fixture({ checks: [{ id: 's1', status: 'active', confirmable: false }] })), []);
  assert.deepEqual(model.sourcesToConfirm(fixture({ checks: [{ id: 's1', status: 'retracted', confirmable: false }] })), []);
  assert.deepEqual(model.sourcesToConfirm(fixture({ state: 'published' })), []);
  assert.deepEqual(model.sourcesToConfirm(fixture({ state: 'uploading' })), []);
  assert.deepEqual(model.sourcesToConfirm({}), []);
});

test('a link that is not http(s) is shown as text, never as a link', () => {
  const d = fixture({ checks: [{ id: 's2', status: 'changed', confirmable: true }] });
  assert.equal(model.sourcesToConfirm(d)[0].url, null);
  assert.doesNotMatch(panelOf(d), /javascript:/);
});

test('the Checks tab shows the page, its link, what was found and a "Page still says this" button wired to confirm-source', () => {
  const panel = panelOf(fixture());
  assert.match(panel, /1 page this video quotes needs your check/);
  assert.match(panel, /href="https:\/\/www\.anthropic\.com\/claude-fable-and-mythos-5-2" target="_blank" rel="noopener noreferrer"/);
  assert.match(panel, /314 pts no longer on the page/);
  assert.match(panel, /data-action="confirm-source" data-source="s1"/);
  assert.match(panel, />Page still says this</);
});

test('no flagged page: no such section (the panel is unchanged)', () => {
  const panel = panelOf(fixture({ checks: [{ id: 's1', status: 'active', confirmable: false }] }));
  assert.doesNotMatch(panel, /confirm-source|needs your check|need your check/);
});

test('a title, note or link with quotes or tags is escaped; a link with a space, quote or tag is no link', () => {
  const d = fixture();
  d.version.package.sources[0] = { id: 's1', title: '<img src=x onerror=alert(1)> "quoted"', publisher: 'A', url: 'https://example.com/a" onmouseover="alert(1)' };
  d.sourceChecks[0].note = '<script>alert(1)</script>';
  assert.equal(model.sourcesToConfirm(d)[0].url, null, 'a quote in the link: not a link');
  const panel = panelOf(d);
  assert.doesNotMatch(panel, /<img src=x|<script>alert|onmouseover=/);
  d.version.package.sources[0].url = 'https://example.com/a b';
  assert.equal(model.sourcesToConfirm(d)[0].url, null, 'a space in the link: not a link');
});

test('the click is wired: the route has the confirm-source action, the api posts to the confirm route, the strings exist', () => {
  const route = fs.readFileSync(new URL('../public/v2/features/videos/videos.route.js', import.meta.url), 'utf8');
  assert.match(route, /'confirm-source':\s*\(b\) => busy\(b, fix\(\(\) => data\.confirmSource\(st\.selected, b\.dataset\.source\), T\.accept\.sourceDone\)\)/);
  const apiSrc = fs.readFileSync(new URL('../public/v2/features/videos/videos.api.js', import.meta.url), 'utf8');
  assert.match(apiSrc, /\/sources\/\$\{enc\(sourceId\)\}\/confirm/);
  assert.equal(typeof api.confirmSource, 'function');
  for (const k of ['sourcesBody', 'sourceNote', 'sourceBtn', 'sourceDone']) assert.ok(STRINGS.videos.accept[k], k);
});
