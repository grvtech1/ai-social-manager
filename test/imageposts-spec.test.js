import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateImagePost, accentWords, slideText, IMAGE_POST_KINDS } from '../src/imageposts/spec.js';

const source = { id: 's1', url: 'https://blog.google/products/gemini/gmail-reply/', publisher: 'Google', title: 'Gemini in Gmail drafts replies', publishedAt: '2026-10-12T08:00:00Z', evidenceId: 'ev_1' };

function newsPost(over = {}) {
  return {
    kind: 'news',
    language: 'hinglish',
    title: 'Gemini Gmail reply',
    slides: [
      { type: 'cover', badge: 'AI NEWS', hook: '*Gemini* ab aapki email ka reply likhega', sub: 'Gmail mein naya button aaya hai' },
      { type: 'point', heading: 'Kya badla?', body: 'Gmail mein "Help me reply" button aaya hai jo poori email padhkar reply draft karta hai.', sourceIds: ['s1'] },
      { type: 'steps', heading: 'Kaise use karein', steps: ['Email kholo', '"Help me reply" dabao', 'Tone chuno aur bhejo'] },
      { type: 'cta', headline: 'Save karo, kaam aayega', sub: 'Roz ek AI update ke liye follow karo' },
    ],
    caption: 'Gmail mein Gemini ab reply draft karta hai. Kaise use karein, slides mein dekho.',
    hashtags: ['#AI', '#Gemini', 'Gmail'],
    sources: [source],
    ...over,
  };
}

test('a well-formed news post passes and hashtags are normalised to one leading #', () => {
  const r = validateImagePost(newsPost());
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.deepEqual(r.value.hashtags, ['#AI', '#Gemini', '#Gmail']);
  assert.deepEqual(IMAGE_POST_KINDS, ['news', 'daily', 'work']);
});

test('the first slide must be the cover and the last the call to action', () => {
  const p = newsPost();
  const r = validateImagePost({ ...p, slides: [p.slides[1], p.slides[0], p.slides[2], p.slides[3]] });
  assert.equal(r.ok, false);
  assert.match(r.issues.join(' '), /cover/);
  const r2 = validateImagePost({ ...p, slides: [p.slides[0], p.slides[1], p.slides[3], p.slides[2]] });
  assert.equal(r2.ok, false);
  assert.match(r2.issues.join(' '), /call to action|cta/i);
});

test('news needs at least one source and every fact slide must cite a known source', () => {
  assert.equal(validateImagePost(newsPost({ sources: [] })).ok, false);
  const p = newsPost();
  const unknown = validateImagePost({ ...p, slides: p.slides.map((s) => (s.type === 'point' ? { ...s, sourceIds: ['s9'] } : s)) });
  assert.equal(unknown.ok, false);
  assert.match(unknown.issues.join(' '), /s9/);
  const uncited = validateImagePost({ ...p, slides: p.slides.map((s) => (s.type === 'point' ? { ...s, sourceIds: [] } : s)) });
  assert.equal(uncited.ok, false);
  assert.match(uncited.issues.join(' '), /source/);
});

test('a daily or work use-case post may have no sources; a prompt slide is allowed', () => {
  const r = validateImagePost({
    kind: 'work', language: 'hinglish', title: 'Meeting notes',
    slides: [
      { type: 'cover', badge: 'OFFICE HACK', hook: 'Meeting ke *notes* 2 minute mein', sub: null },
      { type: 'compare', heading: 'Pehle vs ab', before: '30 minute notes likhna', after: '2 minute mein AI summary' },
      { type: 'prompt', label: 'Yeh prompt copy karo', prompt: 'Is meeting transcript ka 5 point summary banao, har point ke saath owner aur deadline likho.', note: 'ChatGPT, Gemini, Claude sab mein chalega' },
      { type: 'cta', headline: 'Save karo', sub: null },
    ],
    caption: 'Meeting notes ka sabse aasaan tareeka. Prompt slide 3 par hai, save kar lo.',
    hashtags: [], sources: [],
  });
  assert.equal(r.ok, true, JSON.stringify(r.issues));
});

test('slide text rejects emoji, links and control characters (the slide fonts cannot draw emoji)', () => {
  const p = newsPost();
  const withEmoji = validateImagePost({ ...p, slides: p.slides.map((s) => (s.type === 'cover' ? { ...s, hook: 'Gemini ab reply likhega 🚀' } : s)) });
  assert.equal(withEmoji.ok, false);
  const withLink = validateImagePost({ ...p, slides: p.slides.map((s) => (s.type === 'point' ? { ...s, body: 'Details: https://example.com dekho' } : s)) });
  assert.equal(withLink.ok, false);
  const withControl = validateImagePost({ ...p, title: 'bad\u0007title' });
  assert.equal(withControl.ok, false);
});

test('limits: 4 to 9 slides, at most 5 hashtags, a caption Instagram accepts', () => {
  const p = newsPost();
  assert.equal(validateImagePost({ ...p, slides: p.slides.slice(0, 3) }).ok, false);
  const nine = [p.slides[0], ...Array.from({ length: 7 }, () => p.slides[1]), p.slides[3]];
  assert.equal(validateImagePost({ ...p, slides: nine }).ok, true, 'room for his own screenshot');
  const many = [p.slides[0], ...Array.from({ length: 8 }, () => p.slides[1]), p.slides[3]];
  assert.equal(validateImagePost({ ...p, slides: many }).ok, false);
  assert.equal(validateImagePost({ ...p, hashtags: ['#a1', '#b2', '#c3', '#d4', '#e5', '#f6'] }).ok, false);
  assert.equal(validateImagePost({ ...p, caption: 'x'.repeat(2201) }).ok, false);
});

test('a slide may name an icon only from the app\'s own set; old posts without icons stay valid', () => {
  const p = newsPost();
  const withIcon = { ...p, slides: p.slides.map((s) => (s.type === 'point' ? { ...s, icon: 'rocket' } : s)) };
  const ok = validateImagePost(withIcon);
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  assert.equal(ok.value.slides[1].icon, 'rocket');
  const bad = { ...p, slides: p.slides.map((s) => (s.type === 'point' ? { ...s, icon: 'not-an-icon' } : s)) };
  assert.equal(validateImagePost(bad).ok, false);
  assert.equal(validateImagePost(p).ok, true);
});

test('a caption never carries a link (Instagram does not make it clickable; the source is named instead)', () => {
  const p = newsPost();
  for (const caption of [`${p.caption} Padho: https://blog.google/x`, `${p.caption} Details www.example.com par`]) {
    const r = validateImagePost({ ...p, caption });
    assert.equal(r.ok, false);
    assert.match(r.issues.join(' '), /link/);
  }
  assert.equal(validateImagePost({ ...p, caption: `${p.caption}\n\nSource: Google` }).ok, true);
});

test('stars mark a word or a short run of words; an unclosed star marks nothing', () => {
  const flags = (t) => accentWords(t).map((x) => `${x.w}${x.accent ? '+' : ''}`).join(' ');
  assert.equal(flags('abhi sirf *paid users* ke liye'), 'abhi sirf paid+ users+ ke liye');
  assert.equal(flags('*Gemini*, *Claude*!'), 'Gemini,+ Claude!+');
  assert.equal(flags('yeh *khula reh gaya'), 'yeh khula reh gaya');
  assert.equal(flags('2*3 = 6'), '23 = 6');
  assert.deepEqual(slideText({ type: 'point', heading: 'H', body: 'sirf *paid users* ke liye' }), ['H', 'sirf paid users ke liye']);
});

test('his screenshot is a slide of its own (an asset id, never a path); it cannot be the cover or the ending', () => {
  const p = newsPost();
  const shot = { type: 'shot', assetId: 'ast_0mabc123def', heading: 'Mere account mein', caption: null };
  const ok = validateImagePost({ ...p, slides: [p.slides[0], shot, ...p.slides.slice(1)] });
  assert.equal(ok.ok, true, JSON.stringify(ok.issues));
  assert.deepEqual(slideText(shot), ['Mere account mein']);
  assert.equal(validateImagePost({ ...p, slides: [p.slides[0], { ...shot, assetId: '../../secrets/key' }, ...p.slides.slice(1)] }).ok, false);
  assert.equal(validateImagePost({ ...p, slides: [shot, ...p.slides.slice(1)] }).ok, false);
});

test('a comparison table: every row has one cell per column, and in news it cites its sources', () => {
  const p = newsPost();
  const table = { type: 'table', heading: 'API daam', columns: ['Opus 5.5', 'Gemini 4 Argon'], rows: [{ label: 'Input', cells: ['$4', '*$2*'] }, { label: 'Output', cells: ['$20', '$10'] }], note: null, sourceIds: ['s1'] };
  const check = (t) => validateImagePost({ ...p, slides: [p.slides[0], t, ...p.slides.slice(1)] });
  assert.equal(check(table).ok, true, JSON.stringify(check(table).issues));
  const short = check({ ...table, rows: [{ label: 'Input', cells: ['$4'] }, table.rows[1]] });
  assert.equal(short.ok, false);
  assert.match(short.issues.join(' '), /1 cells for 2 columns/);
  assert.match(check({ ...table, sourceIds: [] }).issues.join(' '), /news fact needs a source/);
  assert.ok(slideText(table).includes('Input: $4 | $2'));
});

test('accentWords marks *starred* words and slideText lists every visible line', () => {
  assert.deepEqual(accentWords('*Gemini* ab *reply* likhega!'), [
    { w: 'Gemini', accent: true }, { w: 'ab', accent: false }, { w: 'reply', accent: true }, { w: 'likhega!', accent: false },
  ]);
  const lines = slideText(newsPost().slides[2]);
  assert.ok(lines.includes('Kaise use karein'));
  assert.ok(lines.includes('Email kholo'));
});
