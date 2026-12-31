// While a post is being sent or a video is made, the laptop must not fall asleep by itself. Windows wants a program to say so
// (SetThreadExecutionState: learn.microsoft.com/windows/win32/api/winbase/nf-winbase-setthreadexecutionstate). Node cannot call it, so a small
// PowerShell does, for as long as the job runs. It then waits for its input to close: the job's end closes it, and so does the app closing or
// dying. The process ends, and Windows counts its request no more. No install, no admin right, no power setting is changed.
// Closing the lid or pressing the power button still puts the laptop to sleep: no program may stop that.
import { spawn } from 'node:child_process';
import { behind } from './priority.js';

// The jobs that send a post, or do long work on this laptop: making a video or a preview, drawing and checking a riso reel, hearing and
// scanning a recording (up to hours), and the upload of a cloud render. Not the ones that only ask a server: the laptop may sleep between.
export const AWAKE_JOB_TYPES = Object.freeze([
  'publish.post', 'imagepost.publish', 'imagepost.publish_facebook',
  'content.render', 'content.preview', 'content.fb_version', 'editor.range', 'editor.range-draft', 'editor.window-preview', 'editor.delivery',
  'reels.render', 'engine.reels', 'shot.render', 'veo.assemble',
  'riso.timeline', 'riso.stills', 'riso.from_content', 'riso.pick', 'riso.render', 'riso.gate',
  'takes.transcribe', 'takes.join', 'takes.face', 'screen.analyze',
  'cloud.dispatch',
]);

const STAY_AWAKE = 0x80000001; // ES_CONTINUOUS | ES_SYSTEM_REQUIRED: the system stays up; the screen may still turn off
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  "Add-Type -Namespace Asm -Name Power -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint flags);'",
  `if ([Asm.Power]::SetThreadExecutionState([uint32]${STAY_AWAKE}) -eq 0) { throw 'Windows refused the request' }`,
  '$null = [Console]::In.ReadToEnd()',
].join('\n');
const ARGS = Object.freeze(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')]);
const END_GRACE_MS = 10_000; // a helper that has not ended this long after its input closed is ended

/**
 * For the worker: keepAwake(jobType) returns the function that lets the laptop sleep again, or null when nothing is held. A helper that
 * cannot start never stops the job: one line goes to the log.
 */
export function createKeepAwake({ log, platform = process.platform, spawnImpl = spawn }) {
  const off = spawnImpl === spawn && process.env.ASM_NO_KEEP_AWAKE === '1'; // the test suite (test/env.mjs): no real helper
  return (jobType) => {
    if (off || platform !== 'win32' || !AWAKE_JOB_TYPES.includes(jobType)) return null;
    let told = false;
    const cannot = (why) => {
      if (told) return;
      told = true;
      log.warn('The laptop could not be kept awake; the job goes on', { job: jobType, why });
    };
    let child;
    try {
      child = behind(spawnImpl('powershell.exe', [...ARGS], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }));
    } catch (err) {
      cannot(err.message);
      return null;
    }
    // Before anything else: a child that could not start emits `error` later, and an unheard one would end the app.
    child.on('error', (err) => cannot(err.message));
    // Out of file handles, Windows gives a child without pipes: nothing is held. A helper that has an input gets it closed, so it ends.
    if (!child.stdin || !child.stderr) {
      child.stdin?.on('error', () => {}).end();
      cannot('PowerShell started without its pipes');
      return null;
    }
    let said = '';
    let over = false;
    let killer = null;
    child.stderr.on('data', (d) => { said = `${said}${d}`.slice(0, 200); });
    child.stdin.on('error', () => {}); // it may have ended already; `exit` reports why
    child.on('exit', (code) => {
      clearTimeout(killer);
      if (!over || code > 0) cannot(`PowerShell ended with code ${code} ${said.trim()}`.trim());
    });
    return () => {
      if (over) return;
      over = true;
      child.stdin.end();
      killer = setTimeout(() => child.kill(), END_GRACE_MS);
      killer.unref?.();
    };
  };
}
