// Which commit the app was started from, so that an update can prove that the new code runs (scripts/deploy.ps1). Read from git's own
// files: the start of the app waits for no other program. Ask once, at the start: later the folder may hold a newer commit already
// while the app still runs the old one.
import fs from 'node:fs';
import path from 'node:path';

const read = (file) => {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
};

/** The full commit id, or null when this folder does not say it. */
export function runningCommit(root) {
  const dot = path.join(root, '.git');
  const link = /^gitdir: (.+)$/m.exec(read(dot))?.[1]; // a worktree: .git is a file that names its folder
  const dir = link ? path.resolve(root, link) : dot;
  const common = path.resolve(dir, read(path.join(dir, 'commondir')) || '.');
  const head = read(path.join(dir, 'HEAD'));
  const ref = /^ref: (refs\/.+)$/.exec(head)?.[1];
  const packed = () => read(path.join(common, 'packed-refs')).split('\n').find((line) => line.slice(41) === ref)?.slice(0, 40);
  const id = ref ? read(path.join(common, ref)) || packed() : head;
  return /^[0-9a-f]{40}$/.test(id ?? '') ? id : null;
}
