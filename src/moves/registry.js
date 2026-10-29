// Move registry: loads move modules by id and version.
// Modules are registered at startup by importing them; the render path uses getMove(id, version).

const _cache = new Map();

export const registry = {
  /**
   * Register a move module (the `move` export from a lib/*.js file).
   * @param {{ id: string, version: number }} mod
   */
  register(mod) {
    if (!mod?.id || typeof mod.version !== 'number') throw new Error('Move module must have id (string) and version (number)');
    _cache.set(`${mod.id}@${mod.version}`, mod);
  },

  /**
   * Get a registered move by id and version. Throws if not registered.
   * @param {string} id
   * @param {number} version
   */
  get(id, version) {
    const key = `${id}@${version}`;
    const mod = _cache.get(key);
    if (!mod) throw new Error(`Move ${key} is not registered`);
    return mod;
  },

  /** All registered move modules. */
  list() {
    return [..._cache.values()];
  },

  /** Clear all registrations (test isolation). */
  clear() {
    _cache.clear();
  },
};

/**
 * Convenience alias.
 * @param {string} id
 * @param {number} version
 */
export function getMove(id, version) {
  return registry.get(id, version);
}
