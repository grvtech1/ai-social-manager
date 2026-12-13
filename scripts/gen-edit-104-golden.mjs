// Writes test/fixtures/edit-104-golden.json: buildEdit's output for review 104 at 1x and 1.05x, as the code plans it
// now. Run once before a change to buildEdit that must not move anything without speed ranges (edit-plan-golden.test.js).
import fs from 'node:fs';
import { edit104 } from '../test/edit-104-fixture.js';

const out = new URL('../test/fixtures/edit-104-golden.json', import.meta.url);
const golden = { normal: edit104(), fast: edit104({ speed: 1.05 }) };
fs.writeFileSync(out, `${JSON.stringify(golden)}\n`);
process.stdout.write(`wrote ${out.pathname}: ${golden.normal.segments.length} parts, ${golden.normal.seconds} s / ${golden.fast.seconds} s\n`);
