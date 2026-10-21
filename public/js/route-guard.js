// Pure route-generation guard: no browser globals, exported for tests.
// Each call to next() returns an opaque generation number; isCurrent(n) returns true
// only if no later call to next() has happened — used to stop a stale route() from
// mounting its view over a newer navigation.
export function makeRouteGuard() {
  let gen = 0;
  return {
    next: () => ++gen,
    isCurrent: (n) => n === gen,
  };
}
