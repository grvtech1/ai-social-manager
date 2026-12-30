// UI3 step 9 (S1): Picture posts, the list and the post as markup. Pure views: model in, markup out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listModel } from '../public/v5/features/pictures/pictures.list.model.js';
import { listLoading, listError, listView } from '../public/v5/features/pictures/pictures.list.view.js';
import { pictureModel } from '../public/v5/features/pictures/picture.model.js';
import { pictureError, pictureLoading, picturePlain, pictureView } from '../public/v5/features/pictures/picture.view.js';

const row = (id, state, over = {}) => ({ id, title: `Post ${id}`, state, slides: 4, cover: `/files/p/${id}/1.png`, slideImages: [], publishLive: [], publishMissing: [], ...over });
const files = (n) => Array.from({ length: n }, (_, i) => ({ n: i + 1, jpg: `/files/p/ip_v/${i + 1}.jpg` }));
const detail = (over = {}) => ({ id: 'ip_v', title: 'Three AI tools', state: 'review', slideFiles: files(4), slideText: [['Cover'], ['Two']], caption: 'A caption\n#AI', renderIssues: [], job: null, ...over });
const noStyle = (markup) => assert.doesNotMatch(String(markup), /\sstyle=|<style|<script|\son[a-z]+=/i);

test('the list: one row for each post, a link to its page, its state word and its one next step', () => {
  const html = String(listView(listModel([row('ip_a', 'review'), row('ip_b', 'published')])));
  assert.equal((html.match(/class="pic-row"/g) ?? []).length, 2);
  assert.match(html, /href="#\/pictures\/ip_a"/);
  assert.match(html, /Look and approve/);
  assert.match(html, /<h1[^>]*>Carousel/);
  assert.match(html, /2 picture posts/);
  assert.match(html, /1 waits for you/);
  assert.match(html, /<img src="\/files\/p\/ip_a\/1\.png" alt=""/);
  assert.deepEqual([...html.matchAll(/<h2[^>]*>([^<]+) <span>(\d+)</g)].map(([, title, n]) => [title, n]), [['Waiting for you', '1'], ['Posted', '1']], 'each part under its heading');
  noStyle(html);
});

test('the list escapes titles and sets a language mark only when the title needs it', () => {
  const html = String(listView(listModel([row('ip_a', 'review', { title: '<img src=x onerror=alert(1)>' }), row('ip_b', 'review', { title: 'यह पोस्ट है' })])));
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /lang="hi"/);
});

test('the list is a place of its own with no way back to Videos, says when it shows only the newest 60, and a row without a picture shows a plain tile', () => {
  const sixty = Array.from({ length: 60 }, (_, i) => row(`ip_${i}`, 'published', { cover: null }));
  const html = String(listView(listModel(sixty)));
  assert.doesNotMatch(html, /href="#\/videos"/);
  assert.match(html, /Showing the newest 60/);
  assert.match(html, /class="pic-thumb-none"/);
});

test('the list: empty, loading and a failed read each say one thing, and Try again sends nothing by itself', () => {
  const empty = String(listView(listModel([])));
  assert.match(empty, /No picture posts yet\./);
  assert.match(empty, /Pick a story or a trick\./);
  assert.match(empty, /<a class="btn y pic-newbtn" href="#\/pictures\/new"[^>]*>New picture post<\/a>/, 'the one main button starts a post');
  assert.match(String(listLoading()), /Opening…/);
  assert.match(String(listLoading()), /aria-busy="true"/);
  const bad = String(listError('the app did not answer'));
  assert.match(bad, /role="alert"/);
  assert.match(bad, /the app did not answer/);
  assert.match(bad, /data-act="retry"/);
});

test('the post: the real 4:5 picture, the strip of slides, the caption as posted, and the title with its state', () => {
  const html = String(pictureView(pictureModel(detail())));
  assert.match(html, /<h1[^>]*>Three AI tools<\/h1>/);
  assert.match(html, /class="pic-frame"/);
  assert.match(html, /<img class="pic-img" src="\/files\/p\/ip_v\/1\.jpg" alt="Slide 1 of 4: Cover"/);
  assert.equal((html.match(/class="pic-thumb"/g) ?? []).length, 4);
  assert.match(html, /aria-current="true"/);
  assert.match(html, /Slide 1 of 4/);
  assert.match(html, /Caption, as it will be posted/);
  assert.match(html, /A caption\n#AI/);
  assert.match(html, /Your turn/);
  assert.match(html, /href="#\/pictures"/);
  noStyle(html);
});

test('the strip has one tab stop (the slide on show); the others are reached with the arrow keys', () => {
  const html = String(pictureView(pictureModel(detail()), { active: 2 }));
  assert.equal((html.match(/class="pic-thumb"[^>]*tabindex="0"/g) ?? []).length, 1);
  assert.match(html, /data-slide="2"[^>]*aria-current="true"|aria-current="true"[^>]*data-slide="2"/);
  assert.match(html, /Slide 3 of 4/);
  assert.match(html, /src="\/files\/p\/ip_v\/3\.jpg"/);
});

test('the post draws no control for text editing, undo, copying, removing or making: those come in later steps', () => {
  const html = String(pictureView(pictureModel(detail())));
  assert.doesNotMatch(html, /\b(Undo|Redo|Remove|Duplicate|Copy|Move earlier|Move later|Make a picture|Rewrite|Add a)\b/);
  assert.doesNotMatch(html, /<textarea|contenteditable/);
});

test('being drawn: the last slides stay, dimmed, with the drawing note; nothing is offered', () => {
  const before = pictureModel(detail());
  const m = pictureModel(detail({ state: 'generating', slideFiles: [], job: { type: 'imagepost.make', status: 'running' } }), { keep: before.slides });
  const html = String(pictureView(m));
  assert.match(html, /pic-frame is-dimmed/);
  assert.match(html, /role="status"[^>]*>Drawing your post…/);
  assert.match(html, /Being drawn/);
  assert.match(html, /aria-busy="true"/);
  assert.equal((html.match(/class="pic-thumb"/g) ?? []).length, 4);
});

test('a post with no pictures and no caption opens: a plain frame and a plain caption note', () => {
  const html = String(pictureView(pictureModel({ id: 'ip_o', title: 'Old art', state: 'review', spec: null, caption: null, slideFiles: [] })));
  assert.match(html, /class="pic-frame is-empty"/);
  assert.match(html, /This post has no pictures yet\./);
  assert.match(html, /No caption is saved for this post\./);
  assert.doesNotMatch(html, /class="pic-thumb"/);
  assert.doesNotMatch(html, /data-nav=/, 'no arrows with nothing to move between');
});

test('an unknown state is printed as written; a failure shows the server\u2019s reason', () => {
  assert.match(String(pictureView(pictureModel(detail({ state: 'parked_for_legal' })))), /parked_for_legal/);
  assert.match(String(pictureView(pictureModel(detail({ state: 'failed', lastError: 'The AI did not answer in time' })))), /The AI did not answer in time/);
});

test('render notes show as one plain line each; a caption with markup is escaped', () => {
  const html = String(pictureView(pictureModel(detail({ caption: '<script>x</script>', renderIssues: ['Slide 2: the heading was shortened'] }))));
  assert.match(html, /The app noticed: Slide 2: the heading was shortened/);
  assert.doesNotMatch(html, /<script>/);
});

test('loading keeps the 4:5 box so nothing jumps; errors and bad addresses say one thing', () => {
  const loading = String(pictureLoading());
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /pic-frame is-empty/);
  assert.match(loading, /Opening…/);
  assert.match(String(pictureError('the app did not answer')), /data-act="retry"/);
  assert.match(String(picturePlain('This address is not a picture post.')), /role="alert"/);
});

test('a posted post says "Caption, as posted"; one still to be posted says "as it will be posted"', () => {
  const html = (state) => String(pictureView(pictureModel({ ...detail(), state })));
  assert.match(html('published'), /Caption, as posted</);
  assert.doesNotMatch(html('published'), /as it will be posted/);
  assert.match(html('approved'), /Caption, as it will be posted</);
});
