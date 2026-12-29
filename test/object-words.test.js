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
    'This is not a scam', "This isn't a scam", 'This isn’t a scam', 'no scam or fraud here', 'never secure', 'without a laptop', 'यह scam नहीं है', 'बिना password के', 'Yeh tool nahi bhai',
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
    ['Yeh scam nahi balki password ki galti hai', 'kite_shield'],
    ['Bill nahi hai toh warranty nahi', 'CashRegister_01'],
    ['Sirf password nahi, OTP bhi maangte hain', 'kite_shield'],
    ['Koi bhi password safe nahi hai', 'kite_shield'],
    ['Koi password yaad nahi rakhta', 'kite_shield'],
    ['Koi bhi hacker andar nahi aa sakta', 'kite_shield'],
    ['Koi bhi laptop slow nahi hota', 'classic_laptop'],
  ]);
});

test('what is denied of a thing is not the thing itself', () => {
  all([
    ['Parcel nahi aaya', 'cardboard_box_01'],
    ['Bug nahi mila', 'classic_laptop'],
    ['Payment nahi ho raha', 'CashRegister_01'],
    ['Mere paas paise nahi hai', 'CashRegister_01'],
    ['Kisi ke paas password nahi hai', 'kite_shield'],
    ['Na bill mila na warranty card', 'CashRegister_01'],
    ['Suno na bill bhar do na', 'CashRegister_01'],
    ['Laptop nahi hai? Phone chalega.', 'classic_laptop'],
    ['Payment nahi kiya toh service band', 'CashRegister_01'],
    ['Refund nahi hoga', 'CashRegister_01'],
    ['Delivery nahi hogi aaj', 'cardboard_box_01'],
    ['Coding nahi karni padti', 'classic_laptop'],
    ['Deadline mat bhoolo', 'alarm_clock_01'],
    ['Koi hacker aapka password nahi chura sakta', 'kite_shield'],
    ['WiFi ka password मत माँगो', 'kite_shield'],
  ]);
  all([['Password mat do', 'kite_shield'], ['Anjaan ko paise mat bhejo', 'CashRegister_01'], ['Bank kabhi password nahi maangta', 'kite_shield']]);
});

test('a danger that is not there is no object, also without "yeh" or "koi"; a thing that is missing stays', () => {
  all(['Scam nahi hai', 'Virus nahi hai', 'Is app mein virus nahi hai', 'Scam ya fraud nahi hai', 'Code mein bug nahi hai'].map((line) => [line, null]));
  all([['Scam nahi hai, par password badlo', 'kite_shield'], ['Bill nahi hai mere paas', 'CashRegister_01'], ['Parcel nahi hai ghar pe', 'cardboard_box_01']]);
});

test('"No password is safe" is about passwords; "No password is needed" is not', () => {
  all([['No password is safe', 'kite_shield'], ['No laptop is perfect', 'classic_laptop'], ['No refund is coming', 'CashRegister_01']]);
  all([['No password is really safe', 'kite_shield'], ['No password is ever fully safe', 'kite_shield']]);
  all(['No password is needed', 'No password is asked', 'No password is stored', 'No password is really needed', 'No password is even required', 'No laptop is necessary', 'No laptop is required', 'No virus was found', 'No password was found', 'No password is sent', 'No password is given', 'No password was taken', 'No password was stolen', 'No scam is involved', 'There is no scam'].map((line) => [line, null]));
});

test('to open or press something on a screen names no object', () => {
  all([
    'Chrome mein Settings kholiye', 'Browser khol kar dekho', 'Website pe click kar do', 'Chrome mein jao, phir Settings kholo', 'Laptop pe yeh button dabao', 'Website par tap karo',
    'Open Chrome and go to Settings', 'Now press the button on your laptop', 'Chrome खोलो',
  ].map((line) => [line, null]));
  assert.equal(show('Chrome mein Settings kholiye').word, 'CHROME', 'its name can still stand in letters');
});

test('an order takes away only the screen it happens on', () => {
  all([
    ['Laptop slow hai to yeh button dabao', 'classic_laptop'],
    ['Agar laptop slow hai to Task Manager kholo', 'classic_laptop'],
    ['Scam se bachna hai to Settings mein jao', 'mousetrap'],
    ['Bill download karna hai to website kholo', 'CashRegister_01'],
    ['Bank mein jao aur paise jama karo', 'CashRegister_01'],
    ['Market mein jao aur laptop kharido', 'classic_laptop'],
    ['Darwaza kholo aur parcel lo', 'cardboard_box_01'],
    ['Almari kholo aur purana camera nikalo', 'vintage_video_camera'],
    ['Settings kholo password badlo aur hacker se bacho', 'kite_shield'],
    ['Open your wallet and count the money', 'CashRegister_01'],
    ['Tap to pay se paise kaise kat jaate hain', 'CashRegister_01'],
    ['Shop mein jao', 'CashRegister_01'],
    ['Bill pe click karo', 'CashRegister_01'],
    ['Open source browser hai', 'classic_laptop'],
    ['Is website pe mat jao, scam hai', 'mousetrap'],
    ['Parcel ruka hai, link kholo', 'cardboard_box_01'],
    ['Scam se bachna hai? Settings kholo.', 'mousetrap'],
    ['Scam se bachna hai toh Settings kholo', 'mousetrap'],
    ['Chrome kholo. Phir apna password badlo.', 'kite_shield'],
    ['Yeh parcel kholo', 'cardboard_box_01'],
    ['Apna laptop kholo', 'classic_laptop'],
    ['Laptop ko kholo', 'classic_laptop'],
    ['Laptop ka dhakkan kholo', 'classic_laptop'],
    ['Parcel ko kholo', 'cardboard_box_01'],
    ['Parcel ko dhyan se kholo', 'cardboard_box_01'],
    ['Cash register kholo aur paise gino', 'CashRegister_01'],
    ['Shop mein jao aur bill lo', 'CashRegister_01'],
    ['Ek link pe click kar diya aur scam ho gaya', 'mousetrap'],
    ['Anjaan link kholna scam mein phasna hai', 'mousetrap'],
    ['Company ne coding model sabke liye khol diya', 'classic_laptop'],
    ['Open source software hai', 'classic_laptop'],
    ['Scam wala link kabhi mat kholo', 'mousetrap'],
    ['"Document kholo" wali chat', 'binder_notebook'],
  ]);
});
