// object-pick.test.mjs - E1 3D objects: the object of a shot is chosen by the MEANING of the spoken line (lib/object-pick.mjs), never by the longest word, and never at random.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pickObject, OBJECT_IDS, explainPick } from '../../src/reels/engine/lib/object-pick.mjs';
import { MODELS_DIR as MODELS } from '../../src/reels/engine/lib/paths.mjs';

const id = (line, o) => pickObject(line, o)?.id ?? null;

test('every object id is a model folder that exists, and every model folder has an object', () => {
  const have = fs.readdirSync(MODELS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual([...OBJECT_IDS].sort(), have);
  for (const o of OBJECT_IDS) assert.ok(fs.existsSync(path.join(MODELS, o, `${o}_1k.gltf`)), o);
});

test('the meaning of the line picks the object, in English and in Hinglish', () => {
  const cases = [
    ['Google ne Chrome update kiya', 'classic_laptop'],            // the old rule showed the word GOOGLE
    ['Ye software bug sirf 5 line ke code se aaya', 'classic_laptop'],
    ['Ye scam bahut common hai, ek link pe click kiya aur paise gaye', 'mousetrap'],
    ['Server down ho gaya, outage poore din chala', 'fire_alarm'],
    ['Aapka data kaun dekh raha hai, privacy khatam', 'security_camera_01'],
    ['Ek simple trick jo kisi ne nahi bataya', 'lightbulb_led'],
    ['Apne account ko hackers se protect karo', 'kite_shield'],
    ['Aaj ka bill 500 rupees aaya, GST alag', 'CashRegister_01'],
    ['Naya feature launch ho gaya, sabko batao', 'Megaphone_01'],
    ['Deadline sirf 3 ghante door hai', 'alarm_clock_01'],
    ['Pehle roadmap banao, phir raasta dikhega', 'seadogs_compass'],
    ['Code ko docker container me package karke deploy karo', 'cardboard_box_01'],
    ['Ye 5 tools har developer ke paas hone chahiye', 'metal_tool_chest'],
    ['Apna resume ek PDF document me rakho', 'binder_notebook'],
    ['Ye video reel 30 second me shoot karo', 'vintage_video_camera'],
    ['Aaj ki news me ek ad ne sabko chauka diya', 'television_02'],
  ];
  for (const [line, want] of cases) assert.equal(id(line), want, line);
});

test('no match gives null (no random object, no longest word), also for empty, non-text and number-only input', () => {
  for (const line of ['Aaj ka din bahut accha hai', '', '   ', '12345', null, undefined, 42, {}]) assert.equal(pickObject(line), null, String(line));
});

test('only whole words match: a keyword inside another word does not count', () => {
  assert.equal(id('3 billion users ka timeline'), null);          // bill-ion, time-line
  assert.equal(id('Unlocked the keyboard'), null);                 // none of the meanings is a whole word
  assert.equal(id('Gemini leta hai 0.24 watt-hour'), null);       // a hyphenated word is one word: watt-hour is not an hour on a clock
  assert.equal(id('Updates aaye'), 'classic_laptop');             // a listed stem (update*) does count
});

test('more evidence wins; a tie goes to the keyword that comes first in the line; the same line always gives the same answer', () => {
  assert.equal(id('Bill ka price aur payment, deploy bhi'), 'CashRegister_01');   // 3 money words against 1 package word
  assert.equal(id('Sirf 5 minute me deploy karo'), 'alarm_clock_01');            // 1 against 1: "minute" comes first
  assert.equal(id('Deploy karo sirf 5 minute me'), 'cardboard_box_01');          // the same words, the other order
  const a = pickObject('Server down, bill, deploy'); const b = pickObject('Server down, bill, deploy');
  assert.deepEqual(a, b);
});

test('exclude keeps a reel from showing the same object twice: the next best meaning is taken, or null', () => {
  assert.equal(id('Chrome update aur bill', { exclude: ['classic_laptop'] }), 'CashRegister_01');
  assert.equal(id('Chrome update', { exclude: ['classic_laptop'] }), null);
});

test('the result says why: matched keywords, score, and a one-line reason a person can read', () => {
  const p = pickObject('Server down ho gaya, outage');
  assert.deepEqual(p.matched, ['down', 'outage']);
  assert.equal(p.score, 2);
  assert.match(explainPick(p), /fire_alarm.*down.*outage/);
  assert.equal(explainPick(null), 'no object: no keyword of any object is in the line');
});

test('Devanagari and upper case lines work the same', () => {
  assert.equal(id('SERVER DOWN'), 'fire_alarm');
  assert.equal(id('ये scam है'), 'mousetrap');
});
