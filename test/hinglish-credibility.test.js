// Hype and invented-experience checks understand Hinglish and Hindi, not only English. A first-person
// test claim is fine when the video shows the real recording of it (then a person confirms it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';
import { contentChecks } from '../src/qc/checks.js';

const settings = settingsFor(freshDb());
const base = packageFromIdea(getIdea('token-basics'), settings);
const saying = (line, extra = {}) => ({ ...base, ...extra, scenes: base.scenes.map((s, i) => (i === 1 ? { ...s, narration: line } : s)) });
const status = (pkg, id) => contentChecks(pkg, { settings, evidence: [] }).find((c) => c.id === id);

test('Hinglish and Hindi hype is caught like English hype', () => {
  for (const line of ['Ye trick 100% kaam karegi, guarantee hai.', 'Ghar baithe lakhon kamao is AI se.', 'यह तरीका 100% काम करेगा।']) {
    assert.equal(status(saying(line), 'language.hype').status, 'fail', line);
  }
  for (const line of ['Ye feature bawaal hai.', 'Ye secret jugaad koi nahi batayega.', 'यह तो धमाका है।']) {
    assert.equal(status(saying(line), 'language.hype').status, 'warn', line);
  }
  assert.equal(status(saying('Settings kholo, phir Memory mein jao.'), 'language.hype').status, 'pass');
});

test('Hinglish first-person test claims need the real recording', () => {
  for (const line of ['Maine test kiya, ye sach mein kaam karta hai.', 'Humne try kiya aur result aaya.', 'मैंने खुद टेस्ट किया।']) {
    assert.equal(status(saying(line), 'content.no_fake_experience').status, 'fail', line);
  }
  assert.equal(status(saying('Tum khud test karke dekho.'), 'content.no_fake_experience').status, 'pass', 'telling the viewer to test is fine');
  // With a real screen recording of the test in the video, a person confirms it instead.
  const recorded = saying('Maine test kiya, ye dekho.');
  const withDemo = { ...recorded, scenes: recorded.scenes.map((s, i) => (i === 2 ? { ...s, broll: { kind: 'recording', assetId: 'ast_demo00001' } } : s)) };
  const c = status(withDemo, 'content.no_fake_experience');
  assert.equal(c.status, 'manual');
  assert.match(c.detail, /recording/);
});

test('"हमने करके देखा" is a test claim too', () => {
  assert.equal(status(saying('हमने खुद टेस्ट करके देखा।'), 'content.no_fake_experience').status, 'fail');
});
