// helper for result.test.mjs: a tool body that throws an EngineError of the given code, as a library (session, paths, assemble ...) does. node code.mjs <tool> <code>
import { runMain, EngineError } from '../../../../src/reels/engine/lib/result.mjs';

const [tool, code] = process.argv.slice(2);
await runMain(tool, async () => { throw new EngineError(code, `fixture: ${code}`, { drive: 'C:/', freeMB: 10, urls: ['http://example.test/'] }); });
