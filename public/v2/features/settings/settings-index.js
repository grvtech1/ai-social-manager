// Phase 1 (settings-ux): a path → { section, tab, label } map built from FIELDS (voice/brand/rules), AI_FIELDS (ai)
// and SYSTEM_FIELDS (system). Used by settings strips and the route's ?field= param to validate and produce deep links.
// Pure: no DOM, no network. fieldHref(path) returns #/settings/<section>?tab=<tab>&field=<path> for a known path,
// or #/settings for unknown or dangerous input (never used raw in a querySelector — always look up first).
import { FIELDS } from './settings-b.fields.js';
import { AI_FIELDS } from './ai.model.js';
import { SYSTEM_FIELDS } from './system.model.js';
import { STRINGS } from '../../strings/en.js';

const Tb = STRINGS.settingsB;
const Ta = STRINGS.settingsA;

// Which system.model.js group maps to which tab in the System section.
const SYS_TAB = Object.freeze({ backup: 'advanced', kaggle: 'advanced', clips: 'advanced', research: 'research', reports: 'research' });

const _map = {};

// Voice, Brand and Rules (settings-b.fields.js FIELDS)
for (const [section, tabs] of Object.entries(FIELDS)) {
  for (const [tab, defs] of Object.entries(tabs)) {
    for (const def of defs) {
      _map[def.path] = Object.freeze({ section, tab, label: Tb.f[def.path]?.label ?? def.path });
    }
  }
}

// AI section: all AI_FIELDS groups live under the 'ai' tab
for (const specs of Object.values(AI_FIELDS)) {
  for (const spec of specs) {
    _map[spec.path] = Object.freeze({ section: 'ai', tab: 'ai', label: Ta.ai.fields[spec.key]?.label ?? spec.key });
  }
}

// System section: each group maps to a tab (advanced or research)
for (const [group, specs] of Object.entries(SYSTEM_FIELDS)) {
  const tab = SYS_TAB[group] ?? 'advanced';
  for (const spec of specs) {
    _map[spec.path] = Object.freeze({ section: 'system', tab, label: Ta.system.fields[spec.key]?.label ?? spec.key });
  }
}

/** path → { section, tab, label }. Frozen: covers every editable field in FIELDS, AI_FIELDS and SYSTEM_FIELDS. */
export const INDEX = Object.freeze(_map);

/**
 * The deep link for a settings field. Returns `#/settings/<section>?tab=<tab>&field=<path>` when
 * the path is in the index, or `#/settings` for unknown, empty, non-string or dangerous input.
 * Always look up in INDEX before using the result in any querySelector.
 */
export function fieldHref(path) {
  if (typeof path !== 'string' || !path) return '#/settings';
  const entry = Object.prototype.hasOwnProperty.call(_map, path) ? _map[path] : null;
  if (!entry) return '#/settings';
  return `#/settings/${entry.section}?tab=${entry.tab}&field=${path}`;
}
