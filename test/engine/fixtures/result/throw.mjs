// helper for result.test.mjs: a programming error inside the tool body must still end with a RESULT line (code internal). node throw.mjs
import { runMain } from '../../../../src/reels/engine/lib/result.mjs';

await runMain('render', async () => { const o = null; return o.boom; });
