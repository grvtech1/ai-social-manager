// importgraph.mjs - the files a scene really depends on: its ES-import closure (static + literal dynamic imports) and the spec assets it names.
// Used by segkey.mjs so that editing a helper used by one chapter changes only the cache keys of the windows that show that chapter.
//   importClosure(entryFile, { specDir })  -> sorted absolute paths (entry included); bare ('three') and 'engine/...' imports are skipped:
//                                              'engine/*' lives in page/ (hashed as a whole), 'three' is the pinned vendor build.
//   assetRefs(text, assets, rel)           -> absolute asset source files whose published path appears in the text
// Not followed (documented limit): imports whose specifier is built at run time (import(`./x-${n}.js`)).
import fs from 'node:fs';
import path from 'node:path';

const RE = [
  /\bimport\s+(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"]+)['"]/g,      // import x from 'a' | import {x} from 'a' | import 'a'
  /\bexport\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g,        // export * from 'a' | export {x} from 'a'
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,                        // import('a')
];

/** every import specifier written in `src` (comments are not stripped on purpose: a commented-out import only makes the key more conservative) */
export function specifiers(src) {
  const out = new Set();
  for (const re of RE) { re.lastIndex = 0; let m; while ((m = re.exec(src))) out.add(m[1]); }
  return [...out];
}

function resolveFile(from, spec, specDir) {
  let base;
  if (spec.startsWith('./') || spec.startsWith('../')) base = path.resolve(path.dirname(from), spec);
  else if (spec.startsWith('/reel/')) base = path.resolve(specDir, spec.slice('/reel/'.length));    // the page serves the project at /reel/
  else return null;                                                                                  // bare, engine/, /vendor/, /assets/: not project code
  for (const c of [base, base + '.js', base + '.mjs', path.join(base, 'index.js')]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

export function importClosure(entry, { specDir }) {
  const seen = new Set(), stack = [path.resolve(entry)];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !fs.existsSync(f)) continue;
    seen.add(f);
    for (const s of specifiers(fs.readFileSync(f, 'utf8'))) { const r = resolveFile(f, s, specDir); if (r) stack.push(r); }
  }
  return [...seen].sort();
}

/** spec.assets maps a published path ("plates/x.jpg") to a source file; any text naming the published path depends on that file */
export function assetRefs(text, assets, rel) {
  const out = [];
  for (const [pub, src] of Object.entries(assets || {})) if (text.includes(pub)) out.push(rel(src));
  return out.sort();
}

/** files the scene code loads at run time from the reel folder by a literal '/reel/<path>' URL (images, json, models): their bytes change pixels too */
export function reelFileRefs(text, specDir) {
  const out = new Set(), re = /['"`]\/reel\/([^'"`?#\s]+)['"`]/g; let m;
  while ((m = re.exec(text))) { const f = path.resolve(specDir, m[1]); if (fs.existsSync(f) && fs.statSync(f).isFile()) out.add(f); }
  return [...out].sort();
}
