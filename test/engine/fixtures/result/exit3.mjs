// helper for result.test.mjs: a library that calls process.exit(3) by itself (requireFreeSpace) must still leave a RESULT line (disk_low). node exit3.mjs
import { runMain } from '../../../../src/reels/engine/lib/result.mjs';

await runMain('render', async () => { console.log('about to stop'); process.exit(3); });
