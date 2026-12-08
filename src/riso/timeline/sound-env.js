// Which sound score.py makes is set in its environment; the episode says which one it wants (build.sh passes it on by hand).
import fs from 'node:fs';
import path from 'node:path';

const SWITCHES = ['SFX_V2', 'SOUND_V3'];

/** The sound switches the stage's episode.js turns on, for score.py's environment. */
export function soundEnv(stageDir) {
  const file = path.join(stageDir, 'episode.js');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return Object.fromEntries(SWITCHES.filter((name) => new RegExp(`^export const ${name} = true;`, 'm').test(text)).map((name) => [name, '1']));
}
