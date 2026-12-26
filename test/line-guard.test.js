// What an AI's new words for one line changed that must not change in silence: a figure, its unit, a "nahi", a name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lineChanges } from '../src/scripting/line-guard.js';

const none = (before, after, script) => assert.deepEqual(lineChanges(before, after, script), [], `${before}  ->  ${after}`);
const only = (before, after, want, script) => assert.deepEqual(lineChanges(before, after, script), [want], `${before}  ->  ${after}`);
const MEAN = 'check that they still mean the same.';

test('a changed figure is said with both figures, as each side writes it', () => {
  only('Isse har mahine 5,000 rupaye bachte hain.', 'Har mahine 50,000 rupaye ki bachat.', 'Your line says “5,000 rupaye”. These words say “50,000 rupaye”.');
  only('Yeh teen kaam karta hai.', 'Yeh paanch kaam kar leta hai.', 'Your line says “teen”. These words say “paanch”.');
  only('Isme 72% log galti karte hain.', 'Isme 27% log galti karte hain.', 'Your line says “72%”. These words say “27%”.');
  only('GPT-5.6 sab ke liye khula hai.', 'GPT-5.5 ab sab ke liye hai.', 'Your line says “GPT-5.6”. These words say “GPT-5.5”.');
});

test('a figure that is gone, and one that is new, are each said', () => {
  only('Yeh 3 galtiyan sab karte hain.', 'Yeh galtiyan sab karte hain.', '“3” is in your line, but not in these words.');
  only('Yeh sab ke liye hai.', 'Yeh 10 lakh logon ke liye hai.', '“10 lakh” is not in your line: these words add it.');
  assert.deepEqual(lineChanges('5 ghante mein 3 video.', '7 video roz.'), ['“5 ghante” is in your line, but not in these words.', '“3” is in your line, but not in these words.', '“7” is not in your line: these words add it.']);
});

test('a changed unit is a changed figure', () => {
  only('Yeh 5 ghante ka kaam hai.', 'Yeh 5 din ka kaam hai.', 'Your line says “5 ghante”. These words say “5 din”.');
  only('Isme 20% bachta hai.', 'Isme 20 rupaye bachte hain.', 'Your line says “20%”. These words say “20 rupaye”.');
  only('Do ghante lagenge.', 'Do din lagenge.', 'Your line says “Do ghante”. These words say “Do din”.');
});

test('the same figure said another way is no change', () => {
  none('Isse 5,000 rupaye bachte hain.', 'Bachat? Paanch hazaar rupaye.');
  none('Isse 5000 bachte hain.', 'Isse 5,000 bachte hain.');
  none('Sirf ₹499 mein.', 'Rs. 499 mein, bas.');
  none('Sirf ₹ 499 mein.', '499 rupaye mein.');
  none('Isme 72% log hain.', 'Isme 72 percent log hain.');
  none('Dedh lakh log dekh chuke hain.', '1.5 lakh log dekh chuke hain.');
  none('Yeh 2 ghante bachata hai.', 'Do ghante bach jaate hain.');
  none('Three tools, ek kaam.', 'Ek kaam ke liye teen tools.');
  none('20 hazaar log.', '20,000 log.');
  none('2026 mein yeh aaya.', 'Yeh 2026 ka hai.');
});

test('everyday words are no figures: "kar do", "ek", "one"', () => {
  none('Isko band kar do.', 'Ek kaam karo, isko band karo.');
  none('One more thing, isko dekho.', 'Isko dekho.');
  none('Mere saath dekho.', 'Dekho.');
});

test('a list of numbers is read number by number', () => {
  none('Sau, do sau, teen sau.', 'Teen sau, do sau ya sau.');
  only('Sau, do sau, teen sau.', 'Sau, do sau, chaar sau.', 'Your line says “teen sau”. These words say “chaar sau”.');
});

test('a "nahi" that is gone, or new, is said: the sentence may now mean the opposite', () => {
  only('Yeh free nahi hai.', 'Yeh free hai.', `Your line says “nahi”. These words do not: ${MEAN}`);
  only('Password share mat karo.', 'Password share karo.', `Your line says “mat”. These words do not: ${MEAN}`);
  only('Yeh free hai.', 'Yeh free nahi hai.', `These words say “nahi”. Your line does not: ${MEAN}`);
  only('Yeh free nahi hai, aur safe bhi nahi.', 'Yeh free nahi hai, par safe hai.', `Your line has 2 words like “nahi”, these words have 1: ${MEAN}`);
});

test('one "not" for another is no change', () => {
  none('Isme login nahi chahiye.', 'Bina login ke chalta hai.');
  none("Don't share it.", 'Never share it.');
  none('Yeh safe hai na?', 'Yeh safe hai?');
});

test('a name that is gone or new is said', () => {
  only('Kal Gemini mein yeh aaya.', 'Kal is tool mein yeh aaya.', 'The name “Gemini” is in your line, but not in these words.');
  only('Kal isme yeh aaya.', 'Kal OpenAI ne yeh diya.', 'The name “OpenAI” is not in your line: these words add it.');
  assert.deepEqual(lineChanges('Kal Gemini mein yeh aaya.', 'Kal Claude mein yeh aaya.').length, 2);
});

test('a name that starts the line is known from the rest of the script', () => {
  const script = 'Aaj Gemini dekhte hain.\nGemini ab free hai.';
  only('Gemini ab free hai.', 'Yeh ab free hai.', 'The name “Gemini” is in your line, but not in these words.', script);
  none('Pricing alag hai.', 'Daam alag hai.', script);
});

test('the same name in other letters, and "AI", are no change', () => {
  none('Kal OpenAI ne yeh diya.', 'Yeh kal Open AI ne diya.');
  none('Isme Chrome khol lo.', 'chrome khol lo.');
  none('Isme AI sab karta hai.', 'Isme sab apne aap hota hai.');
});

test('nothing to compare is no change', () => {
  none('', '');
  none(null, undefined);
  none('Bas itna hi.', 'Bas itna hi.');
});
