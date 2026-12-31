// Free space, the screen's pure side (no DOM, no network): what the list shows, what is ticked, the words of the question and of the
// answer, and the line a screen shows for a video whose file was deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFilms, filmsModel, filmsTarget, filmsPlan, filmsOutcome, oldIds, NO_FILM_PICKS } from '../public/v5/features/settings/ops.films.model.js';
import { filmsView } from '../public/v5/features/settings/ops.films.view.js';
import { planOf, partOfKind } from '../public/v5/features/settings/ops.model.js';
import { goneLine, goneView } from '../public/v5/ui/film-gone.js';
import { filmsAnswer, FILMS_NOW } from './free-space-screen-seed.mjs';

const data = () => readFilms(filmsAnswer());
const picks = (over = {}) => ({ ...NO_FILM_PICKS, open: true, ...over });
const idle = { busy: null, confirm: null, notes: {}, src: { films: { status: 'ready', data: data(), reading: false } } };
const view = (state = {}, p = picks()) => String(filmsView({ ...idle, ...state }, { timeZone: 'UTC', picks: { films: p } }));
const text = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim();

test('a damaged row is left out, an address that is not the app\'s own is not used, a damaged answer is no list', () => {
  const answer = filmsAnswer();
  answer.rows.push({ id: '', bytes: 1 }, { id: 'cnt_x', bytes: 'many', files: 1, postedAt: '2026-11-01T00:00:00Z' });
  answer.rows[0].coverUrl = 'https://example.test/x.jpg';
  answer.rows[0].links.push({ platform: 'youtube', url: 'javascript:alert(1)' });
  const got = readFilms(answer);
  assert.deepEqual(got.rows.map((r) => r.id), ['cnt_new', 'cnt_old']);
  assert.equal(got.rows[0].coverUrl, null);
  assert.equal(got.rows[0].links.length, 1);
  assert.equal(readFilms({ rows: 'x' }), null);
  assert.equal(readFilms(null), null);
});

test('oldest posted comes first and nothing is ticked at the start; largest first is one press', () => {
  const m = filmsModel(data(), NO_FILM_PICKS);
  assert.deepEqual(m.rows.map((r) => r.id), ['cnt_old', 'cnt_new']);
  assert.ok(m.rows.every((r) => !r.ticked));
  assert.deepEqual(m.ticked, { count: 0, bytes: 0 });
  assert.equal(m.bytes, 1_500_000_000, 'the line counts the videos that cannot be deleted yet too');
  assert.deepEqual(m.copies, { count: 1, bytes: 200_000_000 });
  assert.deepEqual(filmsModel(data(), picks({ sort: 'big' })).rows.map((r) => r.id), ['cnt_new', 'cnt_old']);
});

test('"more than 30 days" ticks by the day it was posted', () => {
  assert.deepEqual(oldIds(data(), FILMS_NOW), ['cnt_old']);
  assert.deepEqual(oldIds(data(), Date.parse('2026-12-12T10:00:00Z')), [], 'exactly 30 days is not more than 30 days');
});

test('the question counts files and bytes of what is ticked, and sends only those ids', () => {
  const target = filmsTarget('films', data(), picks({ ticked: ['cnt_old', 'cnt_gone'] }));
  assert.deepEqual(target, { what: 'films', ids: ['cnt_old'] });
  const plan = filmsPlan(target, data());
  assert.equal(plan.title, 'Delete 2 video files (500.0 MB) from this computer?');
  assert.equal(plan.effect, 'They stay where you posted them. The script, cover, captions and results stay here. This cannot be undone.');
  assert.equal(plan.confirmLabel, 'Delete them');
  assert.equal(plan.cancelLabel, 'Keep them');
  assert.deepEqual(plan.request, { method: 'POST', path: '/api/films/delete', body: { ids: ['cnt_old'], what: 'films', files: 2 } });
  assert.equal(filmsPlan(filmsTarget('films', data(), NO_FILM_PICKS), data()), null, 'nothing ticked, no question');
});

test('the copies button asks about the Facebook copies only, with no tick needed', () => {
  const plan = filmsPlan(filmsTarget('copies', data(), NO_FILM_PICKS), data());
  assert.equal(plan.title, 'Delete 1 Facebook copy (200.0 MB) from this computer?');
  assert.deepEqual(plan.request.body, { ids: ['cnt_old'], what: 'copies', files: 1 });
});

test('his paired phone may ask for this one; every other change stays with the laptop', () => {
  const plan = planOf('films-delete', { what: 'films', ids: ['cnt_old'] }, { films: data() }, { phone: true });
  assert.equal(partOfKind('films-delete'), 'cleanup');
  assert.equal(plan.allowed, true);
  assert.equal(plan.request.path, '/api/films/delete');
  assert.equal(planOf('prune', undefined, {}, { phone: true }).allowed, false);
});

test('the answer is said in words: what was freed, what another program held, what stayed', () => {
  assert.deepEqual(filmsOutcome({ videos: 12, files: 12, bytes: 1_400_000_000, held: 0, stayed: 0 }), { tone: 'ok', text: 'Freed 1.40 GB. 12 video files deleted.' });
  assert.deepEqual(filmsOutcome({ videos: 1, files: 1, bytes: 5_000_000, held: 2, stayed: 1 }), { tone: 'info', text: 'Freed 5.0 MB. 1 video file deleted. 2 files stayed because another program was using them. 1 video stayed: something new waits for it.' });
  assert.equal(filmsOutcome({ files: 0, bytes: 0, held: 1, stayed: 0 }).text, 'Nothing was deleted. 1 file stayed because another program was using it.');
  assert.equal(filmsOutcome({ files: 1, bytes: 5_000_000 }, 'copies').text, 'Freed 5.0 MB. 1 Facebook copy deleted.', 'the video is still here');
  assert.equal(filmsOutcome({ files: 3, bytes: 5_000_000 }, 'copies').text, 'Freed 5.0 MB. 3 Facebook copies deleted.');
  assert.equal(filmsOutcome({}).text, 'The app answered, but did not say what was deleted. What is shown now is what is there.');
});

test('closed: one line with the size and "See them"; no list, and nothing at all when no posted video is here', () => {
  const closed = view({}, NO_FILM_PICKS);
  assert.match(text(closed), /^Videos you already posted take 1\.50 GB on this computer\. See them$/);
  assert.doesNotMatch(closed, /type="checkbox"/);
  assert.equal(view({ src: { films: { status: 'ready', data: readFilms({ rows: [], later: { count: 0, bytes: 0 } }) } } }), '');
});

test('open: the copies first, then each video with an empty box, cover, title, day, links and size; the foot says nothing is ticked', () => {
  const markup = view();
  const said = text(markup);
  assert.match(said, /Only the copies made for Facebook: 200\.0 MB\. Delete the copies/);
  assert.match(said, /Oldest first Largest first Tick all posted more than 30 days ago/);
  assert.match(said, /Made-up reel A Posted 12 Nov YouTube Instagram Facebook 500\.0 MB/);
  assert.match(said, /1 more video \(100\.0 MB\) cannot be deleted yet/);
  assert.equal((markup.match(/type="checkbox"/g) ?? []).length, 2);
  assert.doesNotMatch(markup, / checked/);
  assert.match(markup, /<img src="\/files\/media\/renders\/a\/cover\.jpg"/);
  assert.match(said, /Nothing is ticked Delete ticked videos$/);
  assert.match(markup, /data-key="films"[^>]*aria-disabled="true"/);
  assert.doesNotMatch(markup, /style=/);
});

test('the foot always says how much is ticked', () => {
  const markup = view({}, picks({ ticked: ['cnt_old', 'cnt_new'] }));
  assert.match(text(markup), /2 videos, 1\.40 GB Delete ticked videos$/);
  assert.doesNotMatch(markup, /data-key="films"[^>]*aria-disabled/);
  assert.equal((markup.match(/ checked/g) ?? []).length, 2);
});

test('a title is text, never markup', () => {
  const answer = filmsAnswer();
  answer.rows[0].title = '"><img src=x onerror=alert(1)>';
  assert.doesNotMatch(view({ src: { films: { status: 'ready', data: readFilms(answer) } } }), /<img src=x/);
});

test('the question stands where it was asked, "Keep them" first', () => {
  const words = filmsPlan({ what: 'films', ids: ['cnt_old'] }, data());
  const markup = view({ confirm: { kind: 'films-delete', part: 'cleanup', target: { what: 'films', ids: ['cnt_old'] }, words } });
  assert.match(markup, /class="films-foot"><div class="confirm ops-confirm films-ask" role="alertdialog"/);
  assert.match(markup, /data-ops="cancel"[^]*>Keep them<\/button><button[^>]*data-ops="confirm"[^>]*>Delete them</);
  const copies = view({ confirm: { kind: 'films-delete', part: 'cleanup', target: { what: 'copies', ids: ['cnt_old'] }, words } });
  assert.match(copies, /class="films-copies">[^]*role="alertdialog"[^]*class="films-tools"/);
  assert.doesNotMatch(copies, /class="films-foot"><div/);
});

test('what came of the press is still said when nothing is left to list; a failed read offers Try again', () => {
  const notes = { cleanup: { tone: 'ok', kind: 'films-delete', place: 'films', text: 'Freed 1.40 GB. 2 video files deleted.' } };
  const none = readFilms({ rows: [], later: { count: 0, bytes: 0 } });
  assert.match(text(view({ notes, src: { films: { status: 'ready', data: none } } })), /^Freed 1\.40 GB\. 2 video files deleted\.$/);
  const failed = view({ src: { films: { status: 'failed', data: null } } });
  assert.match(text(failed), /The list of posted videos could not be read\. Try again/);
  assert.match(failed, /data-ops="retry" data-part="cleanup"/);
});

test('the line for a deleted film names the day and where to watch it', () => {
  const gone = { at: '2027-01-03T09:00:00.000Z', links: [{ platform: 'youtube', url: 'https://youtu.be/aaa' }, { platform: 'instagram', url: 'https://example.test/i' }, { platform: 'facebook', url: 'https://example.test/f' }] };
  assert.equal(text(String(goneLine(gone, 'UTC'))), 'The video file was deleted from this computer on 3 Jan 2027. Watch it on YouTube, Instagram and Facebook.');
  assert.equal(text(String(goneLine({ at: gone.at, links: [] }, 'UTC'))), 'The video file was deleted from this computer on 3 Jan 2027.');
  assert.equal(String(goneLine(null)), '');
  const box = String(goneView(gone, '/files/media/renders/a/cover.jpg', 'UTC'));
  assert.match(box, /<img class="film-gone-cover" src="\/files\/media\/renders\/a\/cover\.jpg"/);
  assert.doesNotMatch(box, /<video/);
});
