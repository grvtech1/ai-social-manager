// Release 11, Home round (made-up data): one small picture of a video for every screen, a setup list in plain words that
// counts only what he can do, a way into today's brief, quiet repeated rows on Videos, a title on Results.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-r11-home.test.js
import { freshDb } from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { listContent } from '../src/content/store.js';
import { listExtras } from '../src/web/content-list.js';
import { toVideo } from '../public/v2/shared/status-model.js';
import { pictureOf, slipWords, videoPicture } from '../public/v5/ui/video-picture.js';
import { videoLines } from '../public/v5/core/find.model.js';
import { briefModel } from '../public/v5/ui/brief.model.js';
import { linesView } from '../public/v5/ui/find.view.js';
import { preflightRows } from '../public/v5/features/home/home.model.js';
import { bandView, briefLinkView } from '../public/v5/features/home/home.view.js';
import { hisRows } from '../public/v5/features/home/fix-places.js';
import { videosPage } from '../public/v5/features/videos/videos.model.js';
import { pageView } from '../public/v5/features/videos/videos.view.js';

const at = '2026-12-20T10:00:00.000Z';

test('one picture: the cover, else the still of his take, else the first words on a slip', () => {
  const cover = String(videoPicture({ title: 'Gemini can do it', coverUrl: '/files/c.png', frameUrl: '/api/takes/ast_abc123/frame?t=0' }));
  assert.match(cover, /<img src="\/files\/c\.png" alt=""/);
  const still = String(videoPicture({ title: 'Gemini can do it', coverUrl: null, frameUrl: '/api/takes/ast_abc123/frame?t=0' }));
  assert.match(still, /<img src="\/api\/takes\/ast_abc123\/frame\?t=0"/);
  const slip = String(videoPicture({ title: 'Gemini can now do your work for free', coverUrl: null }));
  assert.match(slip, /<span class="pt"[^>]*>Gemini can now do…<\/span>/);
  assert.doesNotMatch(slip, /<img/);
  assert.equal(pictureOf({ coverUrl: null }), '');
  assert.equal(slipWords('  Two   words '), 'Two words');
  assert.equal(slipWords(''), '');
  assert.match(String(videoPicture({ title: ' gemini can', coverUrl: null }, { tiny: true })), /<span class="pt initial" aria-hidden="true">G<\/span>/);
});

test('GET /api/content: a video with no cover gets the still of its newest measured take', () => {
  const db = freshDb('r11-still');
  const item = (id) => db.run("INSERT INTO content_items (id, title, language, state, created_at, updated_at) VALUES (?, ?, 'en', 'scripted', ?, ?)", id, `Title ${id}`, at, at);
  const take = (id, content, meta, made) => db.run(
    `INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
     VALUES (?, 'take_video', ?, 't.webm', 'aaaa', 'user_upload', 'owned', '[]', 1, 0, 1, ?, ?, ?)`,
    id, path.join(paths.data, 'uploads', `${id}.webm`), content, made, meta);
  ['one', 'two', 'three'].forEach(item);
  take('ast_older01', 'one', JSON.stringify({ takeLook: { seconds: 4 } }), '2026-12-20T10:00:00.000Z');
  take('ast_newer01', 'one', JSON.stringify({ takeLook: { seconds: 5 } }), '2026-12-21T10:00:00.000Z');
  take('ast_unmeas1', 'two', '{}', at);
  take('ast_damaged', 'three', '{not json', at);
  const rows = new Map(listExtras(db, listContent(db, {}), paths.data).map((r) => [r.id, r]));
  assert.equal(rows.get('one').frameUrl, '/api/takes/ast_newer01/frame?t=0');
  assert.equal(rows.get('two').frameUrl, null, 'no still until the take is measured');
  assert.equal(rows.get('three').frameUrl, null, 'a damaged record is no still, never an error');
});

test('toVideo keeps only the address of a take still', () => {
  assert.equal(toVideo({ id: 'a', frameUrl: '/api/takes/ast_abc123/frame?t=0' }).frameUrl, '/api/takes/ast_abc123/frame?t=0');
  for (const bad of ['https://elsewhere/x.jpg', '/api/settings', 7, undefined]) assert.equal(toVideo({ id: 'a', frameUrl: bad }).frameUrl, null, String(bad));
});

test('Search: a video line has the small picture, other lines have none', () => {
  const lines = videoLines('gemini', [{ id: 'v1', title: 'Gemini can do it', href: '#/make/v1', note: '', coverUrl: '/files/c.png', frameUrl: null }]);
  const out = String(linesView(lines, 0));
  assert.match(out, /<span class="find-pic"[^>]*><img src="\/files\/c\.png"/);
  const plain = String(linesView([{ kind: 'screen', label: 'Results', href: '#/results', sub: '' }], 0));
  assert.doesNotMatch(plain, /find-pic/);
});

const CHECKS = [
  { id: 'ffmpeg', level: 'block', message: 'The video tools are missing, so videos cannot be made', fix: 'Run the app setup again: the same setup step you ran when you first installed the app.' },
  { id: 'whisper', level: 'warn', message: 'Offline speech reading is not set up', fix: 'Set its program and model folder in the tools file of the app.' },
  { id: 'zonos', level: 'warn', message: 'Your cloned voice is not set up on this PC', fix: 'Check the voice folders in the tools file of the app.' },
];

test('setup: what only a technician can do says so and is not counted as his', () => {
  const rows = preflightRows({ checks: CHECKS });
  assert.deepEqual(hisRows(rows).map((r) => r.id), ['ffmpeg']);
  const out = String(bandView(rows, { done: 4, total: 6, open: ['facebook', 'phone'] }));
  const [head, list] = out.split('</summary>');
  assert.match(head, /Setup needs 1 thing</, 'one count: his own');
  assert.doesNotMatch(out, /tools file/, 'no words of a technician');
  assert.match(list, /With it, scripts can be spoken in your own voice/);
  assert.equal(list.match(/A technician sets this up\. It is not counted as yours\./g).length, 2);
  assert.ok(list.indexOf('data-row="ffmpeg"') < list.indexOf('data-row="whisper"'), 'his own first');
  assert.doesNotMatch(out, /of 6/, 'one number in the list');
  assert.match(list, /Not set up yet:/);
});

test('setup: with only a technician\'s rows the line is quiet, and the six steps keep their count', () => {
  const out = String(bandView(preflightRows({ checks: CHECKS.slice(1) }), { done: 4, total: 6, open: ['facebook', 'phone'] }));
  assert.match(out, /<details class="band tech-only/);
  assert.match(out, /2 things wait for a technician/);
  assert.match(out, /4 of 6 setup steps are done/);
});

test('Home has a quiet way into today\'s brief only when there is one', () => {
  assert.match(String(briefLinkView({ sections: [{ key: 'last', title: 'Last video', lines: ['x'] }] })), /<button type="button" class="tlink brief-link" data-brief>Read today’s brief<\/button>/);
  assert.equal(String(briefLinkView({ sections: [] })), '');
  assert.equal(String(briefLinkView(null)), '');
});

const video = (n, over = {}) => toVideo({ id: `v${n}`, title: `Demo video ${n}`, state: 'review_required', updated_at: `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`, renderedAt: at, ...over });

test('Videos: after the first three that need him, the repeated rows are quiet', () => {
  const page = videosPage(Array.from({ length: 14 }, (_, i) => video(i + 1)), { tab: 'needs' });
  const out = String(pageView(page));
  assert.equal(out.match(/<li class="vc"/g).length, 3);
  assert.equal(out.match(/<li class="vc vq"/g).length, 11, 'all of them are still there');
  assert.match(out, /<li class="vq-head"><h3>11 more, when these are done<\/h3><\/li>/);
  const four = String(pageView(videosPage(Array.from({ length: 4 }, (_, i) => video(i + 1)), { tab: 'needs' })));
  assert.doesNotMatch(four, / vq|vq-head/, 'four rows stay as they are');
});

test('the two phrases the app\'s sheet rewrites are still the ones brief.js writes (they would stop silently)', () => {
  const source = fs.readFileSync(new URL('../src/planning/brief.js', import.meta.url), 'utf8');
  for (const phrase of [': Community.', '; pull now on Home via ⟳.']) assert.ok(source.includes(phrase), `brief.js still writes ${phrase}`);
  const said = briefModel({ sections: [{ key: 'comments', title: 'Comments', lines: ['2 comments awaiting a reply: Community.'] }, { key: 'numbers', title: 'Numbers', lines: ['asking again; pull now on Home via ⟳.'] }] })
    .points.flatMap((p) => p.lines);
  assert.deepEqual(said, ['2 comments awaiting a reply: Comments.', 'asking again.']);
});
