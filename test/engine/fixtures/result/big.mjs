// helper for result.test.mjs: 200 KB of ordinary output, then the RESULT line, through runMain. node big.mjs
import { runMain } from '../../../../src/reels/engine/lib/result.mjs';

await runMain('render', async () => {
  const line = 'x'.repeat(99) + '\n';
  for (let i = 0; i < 2000; i++) process.stdout.write(line);
  return { message: 'big done' };
});
