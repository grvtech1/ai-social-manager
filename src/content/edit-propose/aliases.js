// R5 P3a (plan 3): short aliases instead of real ids. The model sees p1, l2, t1 only; what it writes is mapped back
// here, and an alias that is not in the map is refused, so no id, path or file name can come from the model.
import { MAX_LINES, MAX_POINTS } from './policy.js';

const KINDS = Object.freeze({ scene: { prefix: 'p', name: 'Point' }, line: { prefix: 'l', name: 'Line' }, take: { prefix: 't', name: 'Take' } });
const ID_FIELDS = Object.freeze({ sceneId: 'scene', lineId: 'line', takeId: 'take' });
const SHAPE = /^[plt][1-9]\d{0,3}$/;

const usable = (id) => typeof id === 'string' && id !== '' && id.length <= 60;
const unique = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter(usable))];
const table = (kind, ids) => ({
  toAlias: new Map(ids.map((id, i) => [id, `${KINDS[kind].prefix}${i + 1}`])),
  toReal: new Map(ids.map((id, i) => [`${KINDS[kind].prefix}${i + 1}`, id])),
});

/** Aliases for the ids given per kind ({ scene, line, take }: lists of real ids). Order decides the number. */
export function buildAliases({ scene, line, take } = {}) {
  return Object.freeze({ scene: table('scene', unique(scene)), line: table('line', unique(line)), take: table('take', unique(take)) });
}

const tableOf = (aliases, kind) => (Object.hasOwn(KINDS, kind) ? aliases?.[kind] : undefined);

/** The alias of a real id, or null. */
export const aliasOf = (aliases, kind, id) => tableOf(aliases, kind)?.toAlias.get(id) ?? null;

/** The real id of an alias, or null (unknown kind, unknown alias, anything that is not an alias). */
export const realId = (aliases, kind, alias) => (typeof alias === 'string' && SHAPE.test(alias) ? tableOf(aliases, kind)?.toReal.get(alias) ?? null : null);

/** Aliases for one project: its points, its script lines (as far as the model sees them) and the takes it uses. */
export function aliasesFor(project, takeIds) {
  const pkg = project?.package;
  const ids = (list, max) => (Array.isArray(list) ? list.slice(0, max).map((x) => x?.id) : []);
  return buildAliases({ scene: ids(pkg?.scenes, MAX_POINTS), line: ids(pkg?.takePlan?.lines, MAX_LINES), take: takeIds });
}

/** The command with every alias turned into its real id: { command }, or { reason } naming the alias that does not exist. */
export function resolveCommand(command, aliases) {
  const entries = [];
  for (const [key, value] of Object.entries(command)) {
    const kind = Object.hasOwn(ID_FIELDS, key) ? ID_FIELDS[key] : null;
    const real = kind ? realId(aliases, kind, value) : value;
    if (kind && real === null) return { reason: `${KINDS[kind].name} ${typeof value === 'string' && SHAPE.test(value) ? value : '?'} does not exist` };
    entries.push([key, real]);
  }
  return { command: Object.fromEntries(entries) };
}
