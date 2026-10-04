// Comment triage for a Hinglish audience: a viewer's correction or question written in Hinglish
// must not land in the "other" pile (a missed correction is a trust risk).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js';
import { classifyComment } from '../src/community/comments.js';

const all = (category, comments) => {
  for (const c of comments) assert.equal(classifyComment(c), category, `"${c}"`);
};

test('Hinglish and Hindi corrections are caught', () => {
  all('correction', ['Bhai ye galat hai, cookies se account delete nahi hota', 'ye sahi nahi hai', 'aisa nahi hota bhai', 'Ye info purani hai', 'यह गलत है', 'video mein mistake hai']);
});

test('Hinglish questions are caught wherever the question word sits', () => {
  all('question', ['ye kaise karte hain', 'Gemini Notebook free hai kya', 'kyun nahi chal raha mere phone mein', 'iska link kahan milega', 'prompt bata do bhai', 'कैसे करें']);
});

test('Hinglish praise, spam and abuse', () => {
  all('praise', ['bahut badhiya bhai', 'Shukriya, kaam aa gaya', 'kya baat hai', 'mast video', 'dhanyavaad sir']);
  all('spam', ['Ghar baithe paise kamao, whatsapp karo 98xxxx']);
  all('sensitive', ['tu pagal hai kya', 'bewakoof insaan']);
});

test('English comments are classified as before', () => {
  assert.equal(classifyComment('This is wrong, the limit changed'), 'correction');
  assert.equal(classifyComment('How do I add a source?'), 'question');
  assert.equal(classifyComment('Thanks, very helpful'), 'praise');
  assert.equal(classifyComment('check my channel'), 'spam');
  assert.equal(classifyComment('first'), 'other');
  assert.equal(classifyComment(null), 'other');
});
