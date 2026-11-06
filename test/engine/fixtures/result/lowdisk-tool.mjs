// helper for fix1-tools.test.mjs: runs another tool of the runner on a machine that reports 100 MB free on every drive. node lowdisk-tool.mjs <tool.mjs> <that tool's arguments>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const real = fs.statfsSync;
fs.statfsSync = (p, o) => ({ ...real(p, o), bavail: 100 * 1048576 / 4096, bsize: 4096 });
const [tool, ...rest] = process.argv.slice(2);
const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'src', 'reels', 'engine', tool);
process.argv = [process.argv[0], file, ...rest];                         // the tool reads its own arguments (and its name) from argv
await import(pathToFileURL(file).href);
