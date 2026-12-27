// My looks: the settings of a footage effect saved under a name, offered on every video's Edit screen. A preference, not
// part of any video: no version, approval or render changes. Kept in the settings table under one key.
//   GET  /api/effect-looks          -> { looks: [{ id, name, effect, params }] }
//   POST /api/effect-looks          { name, effect, params } -> { looks }   (a name he has is replaced)
//   POST /api/effect-looks/remove   { id } -> { looks }
import { z } from 'zod';
import { invalid } from '../core/errors.js';
import { newId, nowIso, parseJson } from '../core/util.js';
import { EFFECTS, readEffect } from '../footage-fx/registry.js';
import { ok, readJson } from './http.js';

const KEY = 'footageLooks';
const MOST = 24;
const BODY_LIMIT = 4096;
const Look = z.object({ name: z.string().trim().min(1).max(40), effect: z.string().max(40), params: z.record(z.string().max(40), z.unknown()) }).strict();
const Remove = z.object({ id: z.string().max(60) }).strict();

async function bodyOf(req, schema, message) {
  const parsed = schema.safeParse(await readJson(req, BODY_LIMIT));
  if (!parsed.success) throw invalid(message);
  return parsed.data;
}

/** The look as it is kept: its settings checked like an effect's; a text (the word on a stamp) belongs to one video. */
function checked({ name, effect, params }) {
  if (!Object.hasOwn(EFFECTS, effect)) throw invalid('This app does not know this effect.');
  const { version, recipe } = EFFECTS[effect];
  if (readEffect({ effect, v: version, params }).refuse) throw invalid('These settings do not fit this effect.');
  return { name, effect, params: Object.fromEntries(Object.entries(params).filter(([n]) => !['text', 'page'].includes(recipe.controls[n].kind))) };
}

export function registerEffectLooks(router, { db }) {
  const list = () => {
    const stored = parseJson(db.get('SELECT value_json FROM settings WHERE key = ?', KEY)?.value_json, []);
    return Array.isArray(stored) ? stored : [];
  };
  const keep = (looks) => {
    db.run('INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
      KEY, JSON.stringify(looks), nowIso());
    return looks;
  };

  router.get('/api/effect-looks', (_req, res) => ok(res, { looks: list() }));

  router.post('/api/effect-looks', async (req, res) => {
    const look = checked(await bodyOf(req, Look, 'Give the look a name of 1 to 40 letters.'));
    const looks = list();
    const had = looks.find((l) => l.name === look.name);
    if (!had && looks.length >= MOST) throw invalid(`You have ${MOST} saved looks. Remove one first.`);
    const item = { id: had?.id ?? newId('look'), ...look };
    ok(res, { looks: keep(had ? looks.map((l) => (l === had ? item : l)) : [...looks, item]) });
  });

  router.post('/api/effect-looks/remove', async (req, res) => {
    const { id } = await bodyOf(req, Remove, 'Say which look to remove.');
    ok(res, { looks: keep(list().filter((l) => l.id !== id)) });
  });
}
