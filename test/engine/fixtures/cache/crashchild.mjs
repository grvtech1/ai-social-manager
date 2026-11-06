// child of crash.test.mjs: commit one window (REEL_TEST_CRASH_AT may kill this process half way). node crashchild.mjs <json: {scratch, w, part, man}>
import { commitWindow } from '../../../../src/reels/engine/lib/windows.mjs';

const { scratch, w, part, man } = JSON.parse(process.argv[2]);
commitWindow(scratch, w, part, man);
console.log('COMMITTED');
