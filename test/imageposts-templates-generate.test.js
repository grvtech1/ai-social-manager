// Writing a post in a template: the AI is told the template's story and gets a schema with only the slides that
// template draws; a valid answer becomes the post in that template; an answer that breaks the template's rules is
// retried once with the exact problems. The AI is a fake function: no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { prepareImagePost, writeImagePostSpec } from '../src/imageposts/generate.js';
import { autoDraftImagePosts } from '../src/imageposts/jobs.js';
import { getImagePost } from '../src/imageposts/store.js';
import { TEMPLATE_SAMPLES } from '../src/imageposts/templates/samples.js';

const db = freshDb('templates-generate');
const settings = settingsFor(db, { ai: { provider: 'template', freeFallbacks: false } });
const secrets = { has: () => false, get: async () => null };
const clone = (x) => JSON.parse(JSON.stringify(x));
/** What the AI sends back: the sample's words (the app adds kind, template, language and sources). */
const answerFrom = (id) => {
  const { title, slides, caption, hashtags } = clone(TEMPLATE_SAMPLES[id]);
  return { title, slides, caption, hashtags };
};

test('the AI is told the template\'s story and gets only the slides that template draws', async () => {
  for (const [id, kind, theme] of [['chat', 'daily', 'WhatsApp ya family message likhwana'], ['mistake', 'work', 'email ka professional reply'], ['top3', 'daily', 'kaunsa AI kis kaam ka']]) {
    const post = prepareImagePost(db, settings, { kind, theme, template: id });
    let asked = null;
    const callAi = async (args) => {
      asked = args;
      return { data: answerFrom(id), provider: 'fake', model: 'fake-1', usd: 0 };
    };
    const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
    assert.equal(spec.template, id);
    assert.match(asked.system, /TEMPLATE:/);
    assert.match(asked.schemaName, new RegExp(`image-post\\.${id}\\.`));
    const types = (asked.schema.shape.slides.element.options ?? []).map((o) => o.shape.type.value);
    for (const t of new Set(TEMPLATE_SAMPLES[id].slides.map((s) => s.type))) assert.ok(types.includes(t), `${id}: the AI may write ${t}`);
    assert.ok(!types.includes('shot'), 'the AI never makes a screenshot or photo slide');
  }
  const post = prepareImagePost(db, settings, { kind: 'daily', theme: 'trip aur travel plan banana', template: 'chat' });
  let system = '';
  await writeImagePostSpec({ db, secrets, settings, post, aiReady: true, callAi: async (a) => { system = a.system; return { data: answerFrom('chat'), provider: 'f', model: 'f', usd: 0 }; } });
  for (const words of ['chat', 'stamp', 'RISHTA', '[square brackets]', 'teaser']) assert.ok(system.includes(words), `chat prompt mentions ${words}`);
});

test('a classic post is written as before: no template block, the classic schema', async () => {
  const post = prepareImagePost(db, settings, { kind: 'work', theme: 'Excel formula likhwana' });
  assert.equal(post.template, 'classic');
  let asked = null;
  const callAi = async (args) => {
    asked = args;
    return {
      data: {
        title: 'Excel formula', caption: 'Excel formula ab AI se likhwao, prompt slide 3 par.', hashtags: ['#AI'],
        slides: [
          { type: 'cover', badge: 'OFFICE HACK', hook: 'Excel *formula* 10 second mein', sub: null },
          { type: 'steps', heading: 'Kaise', steps: ['Sheet ka kaam likho', 'Prompt paste karo'] },
          { type: 'prompt', label: 'Copy karo', prompt: 'Mujhe Excel formula chahiye jo [kaam] kare.', note: null },
          { type: 'cta', headline: 'Save karo', sub: null },
        ],
      },
      provider: 'fake', model: 'f', usd: 0,
    };
  };
  const { spec } = await writeImagePostSpec({ db, secrets, settings, post, callAi, aiReady: true });
  assert.equal(spec.template, 'classic');
  assert.doesNotMatch(asked.system, /TEMPLATE:/);
  assert.equal(asked.schemaName, 'image-post.v2');
});

test('an answer that breaks the template\'s rules is retried once with the exact problems', async () => {
  const p = prepareImagePost(db, settings, { kind: 'daily', theme: 'nayi language seekhna', template: 'quiz' });
  const good = answerFrom('quiz');
  // a daily quiz has no sources: drop them from the sample's fact slides
  good.slides = good.slides.map((s) => ({ ...s, sourceIds: [] }));
  const noOptions = clone(good);
  delete noOptions.slides[0].options;
  const calls = [];
  const callAi = async (args) => {
    calls.push(args);
    return { data: calls.length === 1 ? noOptions : good, provider: 'fake', model: 'f', usd: 0 };
  };
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings, post: p, callAi, aiReady: true });
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /options/);
  assert.equal(generation.attempts, 2);
  assert.deepEqual(spec.slides[0].options, ['HAAN', 'NAHI']);
});

test('daily drafts use the template setting, and Auto when that template does not suit the kind', async () => {
  db.run("UPDATE image_posts SET state = 'rejected'");
  const ids = [];
  const make = async ({ postId }) => { ids.push(postId); };
  const work = settingsFor(db, { imagePosts: { autoDraftPerDay: 1, autoKinds: ['work'], template: 'mistake', maxWaitingForReview: 9 } });
  await autoDraftImagePosts({ db, settings: work, make });
  assert.equal(getImagePost(db, ids[0]).template, 'mistake');
  const daily = settingsFor(db, { imagePosts: { autoDraftPerDay: 1, autoKinds: ['daily'], template: 'breaking', maxWaitingForReview: 9 } });
  await autoDraftImagePosts({ db, settings: daily, make });
  assert.equal(ids.length, 2);
  assert.ok(['chat', 'quiz', 'top3', 'classic'].includes(getImagePost(db, ids[1]).template), 'Breaking News is only for news: Auto picks for the daily draft');
});
