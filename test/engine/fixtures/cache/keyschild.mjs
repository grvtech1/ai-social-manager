// child of contentkey.test.mjs: the window keys of a spec in THIS process (REEL_CACHE selects the engine cache folder) and how many of its windows are cached.
// node keyschild.mjs <spec> <scratch base>
import { loadSpec, mouthPath } from '../../../../src/reels/engine/lib/spec.mjs';
import { windowKeys } from '../../../../src/reels/engine/lib/segkey.mjs';
import { renderSettings, keyOpts } from '../../../../src/reels/engine/lib/settings.mjs';
import { readWindow } from '../../../../src/reels/engine/lib/windows.mjs';

const [spec, base] = process.argv.slice(2);
const S = loadSpec(spec), cfg = renderSettings(S, [spec, '--scratch', base, '--reel-id', 'demo', '--seg', '3']);
const wins = windowKeys(S, keyOpts(cfg, mouthPath(S, null)));
console.log(JSON.stringify({ scratch: cfg.scratch, wins, hits: wins.filter((w) => readWindow(cfg.scratch, w)).length }));
