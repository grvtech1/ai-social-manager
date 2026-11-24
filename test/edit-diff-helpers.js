// Shared builders for the edit-diff tests. The package is synthetic (test/fixtures/edit-diff-package.json).
import fs from 'node:fs';
import { applyEditorCommand } from '../src/content/edit-project.js';

const FIXTURE = JSON.parse(fs.readFileSync(new URL('./fixtures/edit-diff-package.json', import.meta.url), 'utf8'));

export const baseProject = () => ({ package: structuredClone(FIXTURE) });

/** A new project with `change(packageCopy)` applied; the input is untouched. */
export function withPackage(project, change) {
  const copy = structuredClone(project);
  change(copy.package);
  return copy;
}

/** The project after real editor commands (so the diff is checked against what the app itself produces). */
export function afterCommands(project, ...commands) {
  return commands.reduce((current, c) => {
    const [command, context] = Array.isArray(c) ? c : [c, {}];
    return applyEditorCommand(current, command, context).project;
  }, project);
}

/** Two words per second on a take: w0 0.0-0.4, w1 0.5-0.9 ... */
export const takeWords = (count) => Array.from({ length: count }, (_, i) => ({ text: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }));

/** Old video clock of the fixture: six points of 8 s each (hook 0-8 ... cta 40-48). */
export const SCENE_CLOCK = ['hook', 's2', 's3', 's4', 's5', 'cta'].map((sceneId, i) => ({ sceneId, start: i * 8, end: i * 8 + 8 }));

export const baseContext = () => ({ scenes: SCENE_CLOCK, duration: 48, takeWords: { tk_a: takeWords(48), tk_b: takeWords(48) } });

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const only = (items, kind) => items.filter((i) => i.kind === kind);
