// Words that turn a claim round: a denial, "less" for "more", "a year" for "a month", another actor (25 Dec 2026, after the review of the credit
// check). Each row of the tables in src/scripting/claim-meaning.js has a case here. Every page is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { claimProof } from '../src/scripting/fact-proof.js';
import { figuresIn, numbersIn } from '../src/research/figures.js';
import { PROTECTED_CHECKS } from '../src/learning/registry.js';

const proof = (text, excerpt, language = 'hi') => claimProof({ language, sources: [{ id: 's1', publisher: 'Acme', evidenceId: 'ev1' }], claims: [{ id: 'c1', text, type: 'fact', sourceIds: ['s1'] }] }, { ev1: { excerpt } })[0];
const each = (name, expected, cases) => {
  for (const [claim, page, language] of cases) {
    test(`${name}: "${claim}" / "${page.replace(/\n/g, ' | ')}"`, () => {
      const p = proof(claim, page, language);
      assert.equal(p.status, expected, JSON.stringify(p));
    });
  }
};

const REPORTED = 'They reported 100 zero-days.';
each('every form of "theek" is a fix', 'review', [
  ['Scanner ne 100 bugs thik kiye', REPORTED], ['100 zero-days thik kar diye', REPORTED], ['100 zero-days theek hue', REPORTED],
  ['100 zero-days theek ho chuke hain', REPORTED], ['100 zero-days theek ho gaye', REPORTED],
]);
each('a Hindi verb the app cannot read is not proven when the page names an action', 'review', [
  ['Acme ke 100 zero-days chura liye gaye', REPORTED], ['Acme ne 100 zero-days nipta diye', REPORTED], ['Acme ne 100 zero-days nakaare', REPORTED],
  ['Acme ne 19 models banaye', 'Acme tested 19 models from five labs.'], ['Acme ne 77 patches banaye', 'Acme rejected 77 patches sent by users.'], ['Acme ne 50 videos chhupaye', 'Acme uploaded 50 videos.'],
  ['Acme ke 50 videos leak ho gaye', 'Acme uploaded 50 videos.'],
]);
each('the same Hindi claims with a verb the page has, or no action on the page, stay quoted', 'quoted', [
  ['Acme ne 100 zero-days report kiye', REPORTED], ['Acme ne 60 shehron mein service shuru ki', 'Acme started the service in 60 cities.'],
  ['Acme ne 100 naye tools train kiye', 'Acme trained 100 new tools.'],
]);

test('percent and rupee words in Hinglish are units; a RuPay card is no rupee', () => {
  assert.deepEqual(figuresIn('12 pratishat, 12 fisadi, 12 feesadi').map((f) => f.unit), ['%', '%', '%']);
  assert.deepEqual(numbersIn('5 pratishat log').map((f) => f.value), [5], 'a one-digit percent is a figure, like "5%"');
  assert.deepEqual(figuresIn('499 rupaiye, 499 rupiye, 499 rupye, 499 rupaya, 499 rupaiya, 499 rupaye').map((f) => f.unit), Array(6).fill('₹'));
  assert.deepEqual(figuresIn('70 crore RuPay cards').map((f) => f.unit), ['']);
});
each('units said in Hinglish', 'quoted', [
  ['Revenue 12 pratishat badha', 'Revenue rose 12% in the quarter.'], ['Plan 499 rupaiye ka hai', 'The plan costs ₹499.'], ['Plan 499 rupye ka hai', 'The plan costs ₹499.'],
  ['70 crore RuPay cards chal rahe hain', 'India has 70 crore RuPay cards.'],
]);
each('cards are not rupees', 'partial', [['70 crore RuPay cards chal rahe hain', 'The deal is worth ₹70 crore.']]);

each('a denial, a doubt or a failure is no proof', 'review', [
  ['Acme fixed 100 bugs', 'None of the 100 bugs were fixed by Acme.'], ['Acme fixed 100 bugs', 'It is false that Acme fixed 100 bugs.'],
  ['Acme fixed 100 bugs', 'Acme denied reports that it fixed 100 bugs.'], ['Acme fixed 100 bugs', 'Acme refused to say whether it had fixed 100 bugs.'],
  ['Acme fixed 100 bugs', 'Acme declined to say it fixed 100 bugs.'], ['Acme fixed 100 bugs', 'Rumours that Acme fixed 100 bugs are untrue.'],
  ['Acme ne 100 bugs fix kiye', 'Acme failed to fix 100 bugs.'], ['Acme ne 100 bugs fix kiye', 'Neither team fixed 100 bugs.'],
  ['Acme ne 100 bugs fix kiye', 'Yeh jhooth hai ki Acme ne 100 bugs fix kiye.'],
]);
each('a denial on both sides is the same sentence; "false positives" deny nothing', 'quoted', [
  ['Acme ne 100 bugs fix karne se mana kiya', 'Acme refused to fix 100 bugs.'], ['Tool ne 100 false positives hataye', 'The tool removed 100 false positives.'],
]);

each('the opposite verb is no proof', 'review', [
  ['Revenue 12% gira', 'Revenue rose 12% in the quarter.'], ['Revenue 12% badha', 'Revenue fell 12% in the quarter.'], ['Prices 20% kam hue', 'Prices went up 20%.'],
  ['Users 30% ghate', 'Users increased 30%.'], ['Revenue rose 12%', 'Revenue dropped 12%.'], ['Acme hired 500 people', 'Acme fired 500 people.'],
  ['Acme ne 500 log hire kiye', 'Acme laid off 500 people.'], ['Acme ne 500 log nikale', 'Acme hired 500 people.'], ['Acme ne 1,500 cars bechi', 'Acme bought 1,500 cars.'],
  ['Acme ne 1,500 cars khareedi', 'Acme sold 1,500 cars.'], ['Acme won 25 cases', 'Acme lost 25 cases.'], ['Acme 25 cases haari', 'Acme won 25 cases.'],
  ['Acme ne 300 stores khole', 'Acme closed 300 stores.'], ['Acme ne 300 stores band kiye', 'Acme opened 300 stores.'], ['Acme ne 100 customers khoye', 'Acme gained 100 customers.'],
  ['Acme has 100 customers', 'Acme lost 100 customers.'], ['Acme ke 300 stores hain', 'Acme closed 300 stores.'], ['Acme mein 500 log hain', 'Acme fired 500 people.'],
]);
each('the same verb in the other language is proof', 'quoted', [
  ['Revenue 12% badha', 'Revenue grew 12%.'], ['Revenue 12% gir gaya', 'Revenue declined 12%.'], ['Prices 20% kam hue', 'Prices were cut by 20%.'],
  ['Acme ne 500 log hire kiye', 'Acme recruited 500 people.'], ['Acme ne 500 log nikale', 'Acme laid off 500 workers.'], ['Acme ne 1,500 cars bechi', 'Acme sold 1,500 cars.'],
  ['Acme ne 40 startups khareede', 'Acme bought 40 startups.'], ['Acme ne 25 cases jeete', 'Acme won 25 cases.'], ['Acme ne 25 cases haare', 'Acme lost 25 cases.'],
  ['Acme ne 300 stores khole', 'Acme opened 300 stores.'], ['Acme ne 300 stores band kiye', 'Acme closed 300 stores.'], ['Acme ne 100 customers khoye', 'Acme lost 100 customers.'],
  ['Acme ne 100 customers jode', 'Acme gained 100 customers.'],
]);
each('more verbs that do not stand for each other', 'review', [
  ['Acme ka profit 11% badha', 'The profit at Acme slipped 11%.'], ['Acme ka profit 11% badha', 'The profit at Acme plunged 11%.'], ['Acme ka profit 11% gira', 'The profit at Acme surged 11%.'],
  ['Acme 25 tests mein fail hua', 'Acme passed 25 tests.'], ['Acme passed 25 tests', 'Acme failed 25 tests.'], ['Accident mein 40 log mare', 'The accident injured 40 people.'],
  ['40 log bach gaye', 'The accident killed 40 people.'], ['40 log ghayal hue', 'The accident killed 40 people.'], ['Acme ne 50 videos hataye', 'Users uploaded 50 videos.'], ['Acme ne 50 videos bheje', 'Acme removed 50 videos.'],
  ['Company ki revenue 18% badhi', 'Revenue shrank 18% from last year.'], ['Company ki revenue 18% giri', 'Revenue: 18% above last year.'],
  ['Acme ne startup ko $650 million mein kharida', 'Acme sold the startup for $650 million.'], ['Acme ne 50 shops kharidi', 'Acme sold 50 shops.'],
  ['Subscription 25% mehnga ho gaya', 'The subscription is 25% off this week.'], ['Subscription 25% sasta hua', 'The subscription is 25% more expensive now.'],
  ['Acme ne 15 models jaari kiye', 'Acme issued 15 warnings.'],
  ['Acme ko 2.3 million records mile', 'Attackers stole 2.3 million records from Acme.'], ['Acme ne 1.8 million accounts banaye', 'Acme banned 1.8 million accounts.'],
  ['23 lakh logon ka data leak hua', 'The new rule protects the data of 2.3 million people.'],
  ['Acme ko 50 records mile', 'Attackers stole 50 records from Acme.'], ['Acme ne 50 accounts banaye', 'Acme banned 50 accounts.'], ['Acme ki kamai $42 billion rahi', 'Acme lost $42 billion last year.'],
]);
each('money or a job that is gone is lost; people who went somewhere are not', 'quoted', [
  ['38 lakh rupaye chale gaye', 'The family lost ₹38 lakh in the scam.'], ['₹38 lakh chale gaye', 'The family lost ₹38 lakh in the scam.'],
  ['500 logon ki naukri gayi', '500 people lost their jobs.'], ['500 logon ki naukri chali gayi', '500 people lost their jobs.'],
]);
each('money or a job that is gone is lost; people who went somewhere are not', 'review', [
  ['Acme ke 500 log Goa chale gaye', 'Acme lost 500 people last year.'], ['Acme ke 500 customers chale gaye Goa', 'Acme lost 500 customers last year.'],
  ['500 logon ki naukri gayi', 'Acme lost 500 customers.'], ['500 logon ki naukri gayi', 'Acme hired 500 people.'],
]);
each('a job that is gone was cut by somebody', 'quoted', [
  ['500 logon ki naukri gayi', 'Acme laid off 500 people.'], ['500 logon ki naukri gayi', 'Acme cut 500 jobs.'], ['500 logon ki naukri gayi', 'Acme let go of 500 employees.'],
]);

const GONE_MONEY = '38 lakh rupaye chale gaye';
each('money is lost only where the page says a loss', 'quoted', [
  'The family lost ₹38 lakh.', 'Victims lose ₹38 lakh a day.', 'He ended up losing ₹38 lakh.', 'The family reported a loss of ₹38 lakh.', 'The company posted a net loss of ₹38 lakh.', "Acme's net loss was ₹38 lakh.",
  'In all, ₹38 lakh was stolen.', 'The gang stole ₹38 lakh.', 'The gang siphoned ₹38 lakh from the account.', 'He was duped of ₹38 lakh.', 'He was cheated of ₹38 lakh.', 'He was cheated out of ₹38 lakh.',
  'The gang defrauded a retired teacher of ₹38 lakh.', 'The gang swindled ₹38 lakh.', 'He was robbed of ₹38 lakh.', 'He was conned out of ₹38 lakh.', 'He was scammed out of ₹38 lakh.',
  'Parivaar se ₹38 lakh ki thagi hui.', 'Gang ne ₹38 lakh thag liye.', 'Parivaar ne ₹38 lakh gawaye.', 'Parivaar ne ₹38 lakh gawa diye.', 'Parivaar ke ₹38 lakh chale gaye.', 'Gang ne ₹38 lakh udaa liye.', 'Gang ne ₹38 lakh loot liye.',
  'परिवार से ₹38 lakh की ठगी हुई।', 'परिवार ने ₹38 lakh गंवाए।',
].map((page) => [GONE_MONEY, page]));
const NO_LOSS = ['The family gave ₹38 lakh to charity.', 'The house costs ₹38 lakh.', 'Police recovered ₹38 lakh.', 'The family won ₹38 lakh.'];
const LOSS_CLAIMS = [GONE_MONEY, 'Parivaar se ₹38 lakh ki thagi hui', 'Parivaar ne ₹38 lakh gawaye', 'Gang ne ₹38 lakh thag liye', 'Gang ne ₹38 lakh udaa liye', 'Gang ne ₹38 lakh loot liye', 'Gang ne ₹38 lakh chura liye', 'परिवार से ₹38 lakh की ठगी हुई'];
each('money is lost only where the page says a loss', 'review', [...LOSS_CLAIMS, 'The family lost ₹38 lakh'].flatMap((claim) => NO_LOSS.map((page) => [claim, page, claim.startsWith('The') ? 'en' : 'hi'])));
// every loss word, said after an amount: a price on the page is no proof of it, a loss is
const LOST_WORDS = ['ka nuksan hua', 'ka nuksaan hua', 'nuksan', 'nuksaan', 'ka ghata hua', 'ka ghaata hua', 'doob gaye', 'dub gaye', 'doob gaya', 'dub gaya', 'doob gayi', 'haar gaye', 'chali gayi', 'chori hue', 'ki chori hui', 'loss', 'ka loss hua',
  'का नुकसान हुआ', 'का घाटा हुआ', 'डूब गए', 'डूब गये', 'डूब गया'].map((w) => `38 lakh rupaye ${w}`);
each('a loss is no price', 'review', [...LOST_WORDS, '38 lakh rupaye leak hue', '38 lakh rupaye hataye', '38 lakh rupaye hata diye', '38 lakh rupaye removed', '38 lakh rupaye deleted'].map((claim) => [claim, 'The house costs ₹38 lakh.']));
each('a loss is a loss', 'quoted', LOST_WORDS.map((claim) => [claim, 'The family reported a loss of ₹38 lakh.']));
each('a loss is a loss', 'quoted', [
  ['Company ko 38 lakh rupaye ka nuksaan hua', "The company's net loss was ₹38 lakh."], ['Company ko 38 lakh rupaye ka ghata hua', "The company's net loss was ₹38 lakh."], ['Company ko ₹38 lakh ka nuksaan hua', 'The company posted a ₹38 lakh loss.'],
  [GONE_MONEY, 'Company ko ₹38 lakh ka nuksaan hua.'], [GONE_MONEY, 'Company ko ₹38 lakh ka ghata hua.'], [GONE_MONEY, 'Parivaar ke ₹38 lakh doob gaye.'], [GONE_MONEY, 'कंपनी को ₹38 lakh का नुकसान हुआ।'], [GONE_MONEY, 'कंपनी को ₹38 lakh का घाटा हुआ।'], [GONE_MONEY, 'परिवार के ₹38 lakh डूब गए।'],
  ['38 lakh rupaye hataye', 'The bank removed ₹38 lakh from the account.'],
]);
each('every way to say the loss is backed by "lost"', 'quoted', LOSS_CLAIMS.map((claim) => [claim, 'The family lost ₹38 lakh to the gang.']));

each('more verbs that say the same', 'quoted', [
  ['Acme ne 25 tests paas kiye', 'Acme passed 25 tests.'], ['Accident mein 40 log mare', 'The accident killed 40 people.'], ['40 log ghayal hue', 'The accident injured 40 people.'], ['40 log bach gaye', 'All in all, 40 people survived the accident.'],
  ['23 lakh logon ka data leak hua', 'The breach exposed the data of 2.3 million people.'],
  ['Limit 128 GB tak badh gayi', 'The limit was raised to 128 GB.'],
  ['Company ki revenue 18% badhi', 'The company saw revenue growth of 18% last year.'], ['Kharcha 18% ghata', 'Costs came down 18% after the change.'],
  ['Acme ne startup ko $650 million mein kharida', 'Acme agreed to the $650 million acquisition of the startup, and it bought the brand too.'],
  ['Acme ne startup ko $650 million mein kharida', 'Acme bought the startup for $650 million.'], ['Subscription 25% mehnga ho gaya', 'The subscription price went up 25%.'],
  ['Subscription 25% sasta hua', 'The subscription is 25% cheaper now.'], ['Ab tak 5 million copies bik chuki hain', 'More than 5 million copies have been sold so far.'],
  ['Government ne 59 apps ban kiye', 'The government banned 59 apps.'], ['Researchers ne 27 kamzoriyan dhundhi', 'Researchers found 27 vulnerabilities in the router.'],
  ['Acme ke 48,000 employees hain', 'Acme employs 48,000 people.'],
  ['Acme ne 15 patches jaari kiye', 'Acme issued 15 patches.'], ['70 crore RuPay cards jaari hue', 'Banks issued 70 crore RuPay cards.'],
  ['Acme ne 50 videos hataye', 'Acme deleted 50 videos.'], ['Acme ne 50 patches bheje', 'Acme submitted 50 patches.'], ['Acme ne 19 tools banaye', 'Acme developed 19 tools.'], ['Hackers ne 50 records chura liye', 'Attackers stole 50 records.'],
  ['Acme ne 50 accounts band kiye', 'Acme banned 50 accounts.'], ['Acme ne 60 shops shuru ki', 'Acme started 60 shops.'], ['Acme ne 500 employees ko nikala', 'Acme is cutting 500 jobs.'], ['Acme ne 500 logon ko tool diya', 'Acme gave the tool to 500 people.'],
]);
each('a forecast is not a fact', 'review', [
  ['Acme ke 90% users khush hain', 'Acme expects 90% of users to be happy.'], ['Acme ne $140 million uthaye', 'Acme is hoping to raise $140 million.'], ['Acme bought the firm for $135 million', 'Acme is in talks to buy the firm for $135 million.'],
]);
each('a forecast told as one', 'quoted', [['Acme ko ummeed hai ki 90% users khush rahenge', 'Acme expects 90% of users to be happy.']]);
each('a plan is not a deed', 'review', [
  ['Acme hired 500 people', 'Acme was going to hire 500 people.'], ['Acme hired 500 people', 'Acme plans to hire 500 people.'], ['Acme ne 500 log hire kiye', 'Acme will hire 500 people next year.'], ['Acme ne 500 log hire kiye', 'Acme may hire 500 people.'],
  ['Acme ne 1,500 cars bechi', 'Acme expects to sell 1,500 cars.'], ['Acme 500 log hire karegi', 'Acme hired 500 people.'],
]);
each('a plan told as a plan', 'quoted', [
  ['The test found 100 bugs', 'What was going to be a quiet test found 100 bugs.'],
  ['Acme 500 log hire karegi', 'Acme plans to hire 500 people next year.'], ['Acme 500 log hire karne wali hai', 'Acme will hire 500 people.'], ['Plan ₹499 ka hai', 'The plan will cost ₹499.'],
]);

each('more, less and "up to" are three claims', 'review', [
  ['Less than 50 people work at Acme', 'More than 50 people work at Acme.'], ['Acme mein 50 se kam log hain', 'Acme has more than 50 people.'], ['Acme mein 50 se zyada log hain', 'Acme has fewer than 50 people.'],
  ['Acme mein 50 se kam log hain', 'Acme has 50 people.'], ['Acme mein 50 se zyada log hain', 'Acme has 50 people.'], ['Acme hired 50 people', 'Acme hired up to 50 people.'],
  ['50% discount hai', 'Get up to 50% off.'], ['Kam se kam 50 log hain', 'Acme has under 50 people.'],
]);
each('the same limit in other words', 'quoted', [
  ['Acme mein 50 se kam log hain', 'Acme has fewer than 50 people.'], ['Acme mein 50 se zyada log hain', 'Acme has over 50 people.'], ['Acme mein 50+ log hain', 'Acme has more than 50 people.'],
  ['50% tak discount hai', 'Get up to 50% off.'], ['Acme mein 50 log hain', 'Acme has more than 50 people.'], ['Kam se kam 50 log hain', 'Acme has at least 50 people.'], ['50 se kam log bache hain', 'Fewer than 50 people remain.'],
]);
each('one end of a range is not the figure', 'review', [
  ['Acme has 100 shops', 'Acme has 50 to 100 shops.'], ['Acme ke 50 shops hain', 'Acme has 50-100 shops.'], ['Acme ke 50 shops hain', 'Acme has between 50 and 100 shops.'],
]);
each('a whole range, a rise and a sale to shops', 'quoted', [
  ['Acme ke 50 se 100 shops hain', 'Acme has 50 to 100 shops.'], ['Acme ke 100 shops ho gaye', 'Acme grew from 50 to 100 shops.'], ['Plan ₹99 ka hai', 'Acme sells the plan at ₹99 to 20 shops.'],
]);
each('a price a month is not a price a year', 'review', [
  ['Plan ₹499 saal ka hai', 'The plan costs ₹499 per month.'], ['The plan costs ₹499 a year', 'The plan costs ₹499 a month.'], ['Mahine ka ₹4,999', 'The plan costs ₹4,999 per year.'],
  ['Free plan mein 25 messages roz', 'The free plan has 25 messages a month.'], ['Plan ₹99 hafte ka hai', 'The plan costs ₹99 a day.'],
]);
each('the same period in the other language', 'quoted', [
  ['Har mahine 499 rupaye lagenge', 'The plan costs ₹499 a month.'], ['Saal ka ₹4,999', 'The plan costs ₹4,999 annually.'], ['Plan ₹499 mahine ka hai', 'The plan is ₹499/month, billed yearly.'],
  ['Free plan mein 25 messages roz', 'The free plan has 25 messages a day.'], ['Plan ₹99 hafte ka hai', 'The plan costs ₹99 per week.'],
]);
each('better than whom', 'review', [
  ['Insaanon se 2x tez hai', 'It is 2x faster than other models.'], ['It is 2x faster than humans', 'It is 2x faster than other models.'], ['GPT-4 se 2x tez hai', 'It is 2x faster than Claude.'],
  ['Pichle model se 2x tez hai', 'It is 2x faster than humans.'],
]);
each('better than the same one', 'quoted', [
  ['Insaanon se 2x tez hai', 'It is 2x faster than humans.'], ['GPT-4 se 2x tez hai', 'It is 2x faster than GPT-4.'], ['Pichle model se 2x tez hai', 'It is 2x faster than the prior model.'],
]);
each('who did it', 'review', [
  ['OpenAI ne 100 bugs dhoondhe', 'Google found 100 bugs in the tool, OpenAI said.'], ['OpenAI ne 100 bugs dhoondhe', 'OpenAI said that Google found 100 bugs in the tool.'], ['OpenAI ne 100 bugs dhoondhe', 'Google found 100 bugs in the tool.'],
  ['OpenAI ne 100 bugs dhoondhe', 'Google found 100 bugs in the OpenAI app.'],
]);
each('the same actor, or one the page does not name', 'quoted', [
  ['OpenAI ne 100 bugs dhoondhe', 'OpenAI said it found 100 bugs in the tool.'], ['OpenAI ne 100 bugs dhoondhe', 'Researchers found 100 bugs in the tool.'], ['OpenAI ne 100 bugs dhoondhe', 'Together, they found 100 bugs.'], ['OpenAI ne 100 bugs dhoondhe', 'Google thanked OpenAI, which found 100 bugs.'],
]);

const PRICES = 'Free plan\n₹0\nPro plan\n₹1,499\nTeam plan\n₹4,999';
each('a price of another row', 'review', [
  ['Pro plan ₹4,999 ka hai', PRICES], ['Team plan ₹1,499 ka hai', PRICES], ['Nova 9 Max ₹1,34,900 ka hai', 'Nova 9\n₹1,34,900\nNova 9 Max\n₹1,49,900'], ['Nova 9 ₹1,49,900 ka hai', 'Nova 9\n₹1,34,900\nNova 9 Max\n₹1,49,900'],
  ['Team plan ₹1,499 ka hai', 'The Pro plan costs ₹1,499 and the Team plan costs ₹4,999.'],
]);
each('a price of its own row', 'quoted', [
  ['Pro plan ₹1,499 ka hai', PRICES], ['Team plan ₹4,999 ka hai', PRICES], ['Nova 9 Max ₹1,49,900 ka hai', 'Nova 9\n₹1,34,900\nNova 9 Max\n₹1,49,900'], ['Pro plan ₹1,499 ka hai', 'Pro plan\nBest for one shop\n₹1,499\nTeam plan\n₹4,999'],
  ['Team plan ₹4,999 ka hai', 'The Pro plan costs ₹1,499 and the Team plan costs ₹4,999.'], ['Pro plan ₹1,499 ka hai', '₹1,499\nPro plan'],
]);

each('one thing under two names', 'quoted', [
  ['Acme mein 500 log kaam karte hain', 'Acme has 500 employees.'], ['Acme ke 500 employees hain', 'Acme has a staff of 500 workers.'], ['Acme ke 500 customers hain', 'Acme has 500 users.'], ['Acme ke 500 customers hain', 'Acme serves 500 clients.'],
  ['50 photos bana sakte ho', 'You can create 50 images.'], ['50 tasveerein bana sakte ho', 'You can create 50 pictures.'], ['40 bhashaon mein chalta hai', 'It works in 40 languages.'], ['20 deshon mein hai', 'It is in 20 countries.'],
  ['60 shehron mein hai', 'It is in 60 cities.'], ['200 dukaanein hain', 'Acme runs 200 stores.'], ['Acme ne 90 bugs fix kiye', 'Acme released fixes for 90 vulnerabilities.'], ['Acme fixed 90 flaws', 'Acme shipped security patches for 90 flaws.'],
]);
each('two things when the page tells them apart, or by nature', 'review', [
  ['Acme ke 500 customers hain', 'Acme has 500 users. Only 40 are paying customers.'], ['Acme ke 500 employees hain', 'Acme has 500 customers.'], ['50 photos bana sakte ho', 'You can create 50 videos.'],
  ['20 deshon mein hai', 'It is in 20 cities.'], ['20 deshon mein launch hua', 'It launched in 20 cities.'], ['Acme ne 90 bugs fix kiye', 'Acme will release fixes for 90 vulnerabilities.'], ['Acme ne 90 bugs fix kiye', 'Acme is asking for fixes for 90 vulnerabilities.'],
]);

test('many claims against a hostile page stay within one limit of work', () => {
  const page = 'and the team found bugs on 100 servers, with 250 partners and 375 tools and '.repeat(2600);
  const claims = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, text: `Acme fixed 100 zero-days, 250 flaws and 375 bugs in round ${i}`, type: 'fact', sourceIds: ['s1'] }));
  const started = performance.now();
  const rows = claimProof({ language: 'hi', sources: [{ id: 's1', evidenceId: 'ev1' }], claims }, { ev1: { excerpt: page } });
  assert.ok(rows.every((r) => r.status === 'review'));
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
});

test('figures said in words count towards the limit of work too', () => {
  const page = 'and the team found bugs on 100 servers, with 200 partners and 300 tools and '.repeat(2600);
  const claims = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, text: 'Acme ne sau zero-days, do sau flaws aur teen sau bugs theek kiye', type: 'fact', sourceIds: ['s1'] }));
  const started = performance.now();
  const rows = claimProof({ language: 'hi', sources: [{ id: 's1', evidenceId: 'ev1' }], claims }, { ev1: { excerpt: page } });
  const took = Math.round(performance.now() - started);
  assert.ok(rows.every((r) => r.status === 'review'));
  assert.ok(took < 5000, `took ${took} ms`);
});

test('a page that repeats a figure leaves room for the right sentence on another source, in either order', () => {
  const evidence = { ev1: { excerpt: 'The site runs on 100 servers. '.repeat(80) }, ev2: { excerpt: 'Acme fixed 100 bugs.' } };
  const sources = [{ id: 's1', evidenceId: 'ev1' }, { id: 's2', evidenceId: 'ev2' }];
  for (const sourceIds of [['s1', 's2'], ['s2', 's1']]) {
    const claims = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, text: 'Acme fixed 100 bugs', type: 'fact', sourceIds }));
    assert.deepEqual([...new Set(claimProof({ language: 'hi', sources, claims }, evidence).map((r) => r.status))], ['quoted'], sourceIds.join());
  }
});

test('the fact check is never muted by a learned rule', () => {
  assert.ok(PROTECTED_CHECKS.has('claims.quoted'));
});
