// Who goes first when the laptop is busy: the app answers, its heavy work (videos, speech, the browser that takes pictures) goes behind
// it and behind his own programs. Windows runs a scheduled task below normal, and the app is started by one: with the laptop busy one
// answer took up to 19 s (27 Dec). A child gets a low class by itself only from a parent that is low, so each heavy one is put there here;
// what it starts itself follows it.
import os from 'node:os';
import { ChildProcess, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const { PRIORITY_NORMAL, PRIORITY_BELOW_NORMAL } = os.constants.priority;

function put(pid, priority) {
  try {
    os.setPriority(pid, priority);
  } catch {
    // it has ended already, or the system does not allow it: the work goes on in the class it has
  }
}

/** The app itself: the class of an ordinary program, whoever started it. */
export const answerFirst = () => put(process.pid, PRIORITY_NORMAL);

/** Puts a heavy program the app has just started behind the app, and gives it back. A stand-in of a test is left alone: its number may belong to any program. */
export function behind(child) {
  if (child instanceof ChildProcess && child.pid) put(child.pid, PRIORITY_BELOW_NORMAL);
  return child;
}

const run = promisify(execFile);
/** Runs a heavy program to its end, behind the app: execFile as a promise, with the same arguments, result and errors. */
export function runBehind(...args) {
  const ended = run(...args);
  behind(ended.child);
  return ended;
}
