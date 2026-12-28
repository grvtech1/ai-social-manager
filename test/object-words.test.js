// Which words of a spoken line may name a 3D object (src/reels/object-words.js), through the chooser that uses them. Pure. Made-up lines only.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { whatToShow } from '../src/reels/what-to-show.js';

const show = (narration, more = {}) => whatToShow({ narration, ...more });
const object = (narration) => show(narration)?.object ?? null;
const all = (cases) => { for (const [line, want] of cases) assert.equal(object(line), want, line); };

test('a long name is read before the short words in it', () => {
  all([
    ['Security camera sab dekh raha hai', 'security_camera_01'],
    ['Ghar ke security cameras check karo', 'security_camera_01'],
    ['Naya security-camera aaya', 'security_camera_01'],
    ['Fire alarm baj gaya', 'fire_alarm'],
    ['Purana alarm clock lao', 'alarm_clock_01'],
    ['Cash register khaali hai', 'CashRegister_01'],
    ['Security sabse zaroori hai', 'kite_shield'],
    ['Naya camera aaya', 'vintage_video_camera'],
  ]);
  assert.equal(show('Security camera sab dekh raha hai').why, 'Security camera, because you say: security camera.');
});

test('a long name whose model is not on this PC does not turn into the short word in it', () => {
  assert.equal(show('security camera dekho', { objects: ['kite_shield', 'vintage_video_camera'] }), null);
});

test('a denied word names no object', () => {
  all([
    'Yeh tool nahi', 'Yeh tool nahi hai', 'Koi scam nahi', 'koi scam ya fraud nahin hai', 'Yeh security camera nahi hai', 'koi software install nahi karna',
    'Laptop pe nahi, phone pe', 'link pe click mat karo', 'yeh tool mat lo', 'yeh scam to nahi hai', 'mehenga software nahi chahiye', 'Security camera ki zaroorat nahi', 'You do not need a laptop', 'bina password ke chalta hai', 'bina kisi extra software ke', 'password ke bina chalta hai',
    'This is not a scam', "This isn't a scam", 'This isn’t a scam', 'no scam or fraud here', 'never secure', 'without a laptop', 'यह scam नहीं है', 'बिना password के',
  ].map((line) => [line, null]));
});

test('a denial reaches only its own word: the other words of the line still count', () => {
  all([
    ['Ye free nahi, par password lagta hai', 'kite_shield'],
    ['Ye tool nahi, scam hai', 'mousetrap'],
    ['Nahi, ye scam hai', 'mousetrap'],
    ['Password badlo, nahi toh hacker aayega', 'kite_shield'],
    ['Yeh scam hai ya nahi', 'mousetrap'],
    ['Yeh laptop pe nahi chalega', 'classic_laptop'],
    ['Woh bug abhi theek nahi hua', 'classic_laptop'],
    ['Hacker bina login kiye aa gaya', 'kite_shield'],
    ['Yeh tool free nahi hai', 'metal_tool_chest'],
    ['Never share your password', 'kite_shield'],
    ['Yeh scam nahi lagta, par scam hi hai', 'mousetrap'],
    ['Yeh tool nahi download karna, bug hai', 'classic_laptop'],
  ]);
});

test('what is denied of a thing is not the thing itself', () => {
  all([
    ['Parcel nahi aaya', 'cardboard_box_01'],
    ['Bug nahi mila', 'classic_laptop'],
    ['Deadline mat bhoolo', 'alarm_clock_01'],
    ['Koi hacker aapka password nahi chura sakta', 'kite_shield'],
    ['WiFi ka password मत माँगो', 'kite_shield'],
  ]);
  all([['Password mat do', 'kite_shield'], ['Anjaan ko paise mat bhejo', 'CashRegister_01'], ['Bank kabhi password nahi maangta', 'kite_shield']]);
});

test('to open or press something on a screen names no object', () => {
  all([
    'Chrome mein Settings kholiye', 'Browser khol kar dekho', 'Website pe click kar do', 'Chrome mein jao, phir Settings kholo', 'Laptop pe yeh button dabao', 'Website par tap karo',
    'Open Chrome and go to Settings', 'Now press the button on your laptop', 'Chrome खोलो',
  ].map((line) => [line, null]));
  assert.equal(show('Chrome mein Settings kholiye').word, 'CHROME', 'its name can still stand in letters');
});

test('only the part of the line that gives the instruction is left out', () => {
  all([
    ['Parcel ruka hai, link kholo', 'cardboard_box_01'],
    ['Scam se bachna hai? Settings kholo.', 'mousetrap'],
    ['Scam se bachna hai toh Settings kholo', 'mousetrap'],
    ['Chrome kholo. Phir apna password badlo.', 'kite_shield'],
    ['Yeh parcel kholo', 'cardboard_box_01'],
    ['Apna laptop kholo', 'classic_laptop'],
    ['Shop mein jao aur bill lo', 'CashRegister_01'],
    ['Ek link pe click kar diya aur scam ho gaya', 'mousetrap'],
    ['Anjaan link kholna scam mein phasna hai', 'mousetrap'],
    ['Company ne coding model sabke liye khol diya', 'classic_laptop'],
    ['Open source software hai', 'classic_laptop'],
    ['Scam wala link kabhi mat kholo', 'mousetrap'],
    ['"Document kholo" wali chat', 'binder_notebook'],
  ]);
});
