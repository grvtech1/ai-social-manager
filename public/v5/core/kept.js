// The shell loads this code from /b/<hash>/v5/..., which the browser keeps for good (src/web/asset-map.js). A module or a
// picture that the code names by its whole path gets the same start, so it is kept too. With plain paths nothing is added.
export const startOf = (moduleUrl) => new URL(moduleUrl).pathname.match(/^\/b\/[\w-]+(?=\/v5\/)/)?.[0] ?? '';

const START = startOf(import.meta.url);

export const kept = (path) => START + path;
