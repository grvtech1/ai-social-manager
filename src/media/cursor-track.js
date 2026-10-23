// Cursor tracking for laptop screen recordings.
// Spawns a long-running PowerShell script that samples Cursor.Position + Control.MouseButtons
// every ~28 ms via System.Windows.Forms.  No keyboard API: no GetAsyncKeyState, no GetKeyState,
// no RegisterHotKey, no WH_KEYBOARD hook.  Duration cap comes via a child env var.
//
// IMPLEMENTATION NOTE: Loading System.Windows.Forms via Add-Type drains the process stdin,
// so we cannot use -Command - with stdin piping.  We write the script to a temp .ps1 file
// and run it with -File.  WinForms also hijacks Console.Out on load; we restore it with a
// new AutoFlush StreamWriter before writing any output.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

// ---- PowerShell script (exported so tests can verify no keyboard API is present) ----

// The script is executed from a temp .ps1 file so WinForms' stdin-drain has no effect.
// After Add-Type, we restore Console.Out to a new AutoFlush StreamWriter (WinForms hijacks it).
// The maxMs env var lets the script self-terminate; Node kills it early on stopCursorTrack.
// No keyboard API (no GetAsyncKeyState, no GetKeyState, no RegisterHotKey, no WH_KEYBOARD).
const SCRIPT_LINES = [
  '$ProgressPreference = "SilentlyContinue"',
  'Add-Type -AssemblyName System.Windows.Forms',
  // Restore Console.Out — WinForms hijacks it; without this no loop output escapes the pipe.
  '$_out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput())',
  '$_out.AutoFlush = $true',
  '[Console]::SetOut($_out)',
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  '$maxMs  = [long]$env:CURSOR_TRACK_MAX_MS',
  '$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
  '$_out.WriteLine("$($screen.Width) $($screen.Height)")',
  '$sw = [System.Diagnostics.Stopwatch]::StartNew()',
  'while ($sw.ElapsedMilliseconds -lt $maxMs) {',
  '    $pos = [System.Windows.Forms.Cursor]::Position',
  '    $btn = [System.Windows.Forms.Control]::MouseButtons',
  '    $b   = if ($btn -band [System.Windows.Forms.MouseButtons]::Left) { 1 } else { 0 }',
  '    $_out.WriteLine("$($sw.ElapsedMilliseconds) $($pos.X) $($pos.Y) $b")',
  '    Start-Sleep -Milliseconds 28',
  '}',
];

export const CURSOR_SCRIPT = SCRIPT_LINES.join('\n');

// ---- Process management ----

const BASE_PS_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];

// Running tracks: id → { proc, scriptFile, lines: string[], pending: string, startedAt }
// `lines` accumulates complete output lines from the child's stdout in real time.
const tracks = new Map();

// Exposed for tests that need to enumerate or clean up live tracks.
export const _tracksForTest = tracks;

const newTrackId = () => `trk_${crypto.randomBytes(6).toString('hex')}`;

/**
 * Start a cursor-position sampler.  Only one may run at a time; a second call stops the first.
 * Returns { id, startedAt } immediately — the child process warms up asynchronously.
 */
export function startCursorTrack({ maxMs = 600_000 } = {}) {
  // Tear down any existing track before starting a new one.
  for (const existingId of [...tracks.keys()]) {
    stopCursorTrack(existingId);
  }

  const id = newTrackId();
  const startedAt = Date.now();

  // Write script to a temp .ps1 file — stdin piping is not viable because Add-Type
  // (System.Windows.Forms) drains the process stdin, consuming the rest of the script.
  const scriptFile = path.join(os.tmpdir(), `cur-${id}.ps1`);
  fs.writeFileSync(scriptFile, CURSOR_SCRIPT, 'utf8');

  const args = [...BASE_PS_ARGS, '-File', scriptFile];
  const proc = spawn('powershell.exe', args, {
    windowsHide: true,
    env: { ...process.env, CURSOR_TRACK_MAX_MS: String(maxMs) },
  });

  // Accumulate complete lines from stdout as they arrive — each line ends with \n.
  const entry = { proc, scriptFile, lines: [], pending: '', startedAt };
  proc.stdout.on('data', (chunk) => {
    entry.pending += chunk.toString('utf8');
    const parts = entry.pending.split('\n');
    entry.pending = parts.pop() ?? ''; // keep the incomplete tail
    for (const ln of parts) {
      const t = ln.trim();
      if (t) entry.lines.push(t);
    }
  });
  proc.stderr.on('data', () => {}); // discard PS verbose/error output
  proc.on('error', () => {});

  tracks.set(id, entry);
  return { id, startedAt };
}

/**
 * Stop the sampler for `id` and return its collected data.
 * Returns { bounds: { w, h }, samples: [[ms, x, y, b]], startedAt } or null when id is unknown.
 */
export function stopCursorTrack(id) {
  const entry = tracks.get(id);
  if (!entry) return null;

  tracks.delete(id);
  try { entry.proc.kill(); } catch { /* already exited */ }
  try { fs.rmSync(entry.scriptFile, { force: true }); } catch { /* best effort */ }

  // Snapshot whatever lines arrived before the kill.
  const lines = [...entry.lines];
  if (lines.length === 0) {
    return { bounds: { w: 0, h: 0 }, samples: [], startedAt: entry.startedAt };
  }

  // First line: "W H" — primary screen logical-pixel dimensions.
  const [bw, bh] = lines[0].split(/\s+/).map(Number);
  const bounds = { w: Number.isFinite(bw) ? bw : 0, h: Number.isFinite(bh) ? bh : 0 };

  // Remaining lines: "ms x y b"
  const samples = lines.slice(1)
    .map((ln) => ln.split(/\s+/).map(Number))
    .filter((s) => s.length === 4 && s.every(Number.isFinite));

  return { bounds, samples, startedAt: entry.startedAt };
}

// ---- Pure analysis functions ----

const DOUBLE_CLICK_GAP_MS = 300;  // two rising edges within 300 ms → one click
const PATH_BIN_MS = 100;          // 10 Hz: one path point per 100 ms

/**
 * Normalise raw cursor samples into a recording-relative event stream.
 *
 * @param {object} track  Return value of stopCursorTrack plus its startedAt.
 * @param {number} recStart  epoch ms when the MediaRecorder 'start' event fired.
 * @param {number} duration  Probed video duration in seconds (clamp ceiling).
 * @returns {{ path: [[t,nx,ny]], clicks: [[t,nx,ny]] }}
 */
export function cursorEvents(track, { recStart, duration }) {
  const { bounds, samples, startedAt } = track;
  const { w, h } = bounds;
  // Offset from track-elapsed-ms to recording-elapsed-ms.
  const offsetMs = recStart - startedAt;

  const path = [];
  const rawClicks = [];
  let prevBtn = 0;
  let lastPathRelMs = -Infinity;

  for (const [ms, x, y, b] of samples) {
    if (x < 0 || x >= w || y < 0 || y >= h) continue; // off-screen

    const relMs = ms - offsetMs;
    if (relMs < 0) continue; // before the recording started
    if (relMs / 1000 > duration) continue; // after it ended (the upload itself): never piled onto its last second

    const t = r2(relMs / 1000);
    const nx = r4(x / w);
    const ny = r4(y / h);

    // Path: downsample to ~10 Hz (one point per PATH_BIN_MS).
    if (relMs - lastPathRelMs >= PATH_BIN_MS) {
      path.push([t, nx, ny]);
      lastPathRelMs = relMs;
    }

    // Left-button rising edge → click candidate.
    if (b === 1 && prevBtn === 0) rawClicks.push([t, nx, ny]);
    prevBtn = b;
  }

  return { path, clicks: mergeDoubleClicks(rawClicks) };
}

/** Merge pairs of clicks that are within DOUBLE_CLICK_GAP_MS of each other. */
function mergeDoubleClicks(clicks) {
  if (clicks.length < 2) return clicks;
  const out = [clicks[0]];
  for (let i = 1; i < clicks.length; i++) {
    if ((clicks[i][0] - out[out.length - 1][0]) * 1000 > DOUBLE_CLICK_GAP_MS) {
      out.push(clicks[i]);
    }
  }
  return out;
}

/**
 * Convert cursor events into autozoom-compatible zoom-plan boxes.
 *
 * Each click gets a box ~0.24 × 0.18 centred on the click position, timed at click_t − lead.
 * A dwell (cursor stationary ≥ 0.8 s and ≥ 0.25 away from the last click) gets its own box.
 *
 * @returns {Array<{t,x1,y1,x2,y2,focus:boolean,click:boolean}>}
 */
export function cursorBoxes(events, { lead = 0.45 } = {}) {
  const { path, clicks } = events;
  const BW = 0.24;
  const BH = 0.18;

  const makeBox = (cx, cy, t, isClick) => ({
    t: r2(Math.max(0, t)),
    x1: r4(Math.max(0, cx - BW / 2)),
    y1: r4(Math.max(0, cy - BH / 2)),
    x2: r4(Math.min(1, cx + BW / 2)),
    y2: r4(Math.min(1, cy + BH / 2)),
    focus: true,
    click: isClick,
  });

  const boxes = clicks.map(([ct, cx, cy]) => makeBox(cx, cy, ct - lead, true));

  // Dwell detection: scan path for runs where position barely moves.
  const DWELL_S = 0.8;
  const RADIUS = 0.05;
  const MIN_DIST = 0.25;

  let i = 0;
  while (i < path.length) {
    const [t0, x0, y0] = path[i];
    let j = i + 1;
    while (j < path.length) {
      const dx = path[j][1] - x0;
      const dy = path[j][2] - y0;
      if (Math.sqrt(dx * dx + dy * dy) > RADIUS) break;
      j++;
    }

    const dur = path[j - 1][0] - t0;
    if (dur >= DWELL_S) {
      let sumX = 0;
      let sumY = 0;
      for (let k = i; k < j; k++) { sumX += path[k][1]; sumY += path[k][2]; }
      const cx = sumX / (j - i);
      const cy = sumY / (j - i);

      const endT = path[j - 1][0];
      const last = [...clicks].reverse().find(([ct]) => ct <= endT);
      const dist = last ? Math.sqrt((cx - last[1]) ** 2 + (cy - last[2]) ** 2) : Infinity;

      if (dist > MIN_DIST) {
        boxes.push(makeBox(cx, cy, t0 + dur / 2 - lead, false));
      }
      i = j;
    } else {
      i++;
    }
  }

  return boxes;
}

const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;
