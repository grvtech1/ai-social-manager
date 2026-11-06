// child of crash.test.mjs: assemble windows (REEL_TEST_CRASH_AT may kill this process before the output is renamed). node asmchild.mjs <json: {scratch, wins, out, exact?, f0?, f1?}>
import { assembleWindows } from '../../../../src/reels/engine/lib/assemble.mjs';

const { scratch, wins, out, exact = false, f0 = wins[0].f0, f1 = wins[wins.length - 1].f1 } = JSON.parse(process.argv[2]);
const r = assembleWindows({ scratch, wins, f0, f1, fps: 30, out, exact });
console.log('ASSEMBLED ' + JSON.stringify({ bytes: r.bytes, sha256: r.sha256 }));
