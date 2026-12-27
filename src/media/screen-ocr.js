// Windows WinRT OCR for screen-recording frames: reads sampled PNGs and returns
// word-level bounding boxes in the PNG's pixels.
// File paths travel as JSON on stdin (runPowerShell `input`) — never embedded in
// the script body, because Windows logs script text in the PowerShell event log.
import { runPowerShell } from '../core/powershell.js';
import { AppError } from '../core/errors.js';

// ---------------------------------------------------------------------------
// PowerShell script — fixed, no file paths interpolated here
// ---------------------------------------------------------------------------

// The AsTask / IAsyncOperation`1 reflection pattern lets us call WinRT async
// APIs synchronously from a .NET/PowerShell context. Proven on this laptop
// (23 Oct 2026): ~0.6 s per 1080×1920 frame + ~1.5 s process start.
// The backtick in IAsyncOperation`1 is JavaScript's template-literal delimiter,
// so the script is built by concatenating two raw strings around it (same technique
// as the proven spike: ocr-spike.mjs).
export const OCR_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US'))
if ($null -eq $engine) { throw 'no en-US OCR engine' }
$paths = [Console]::In.ReadToEnd() | ConvertFrom-Json
$out = foreach ($p in $paths) {
  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $lines = foreach ($l in $res.Lines) { @{ text = $l.Text; words = @(foreach ($w in $l.Words) { $r = $w.BoundingRect; @{ t = $w.Text; x = [int]$r.X; y = [int]$r.Y; w = [int]$r.Width; h = [int]$r.Height } }) } }
    @{ file = $p; w = $bmp.PixelWidth; h = $bmp.PixelHeight; lines = @($lines) }
  } finally { $stream.Dispose() }
}
ConvertTo-Json -InputObject @($out) -Depth 6 -Compress
`;

// Separate availability-check script: tries to create the en-US engine and
// prints "ok" if it succeeds. Shorter process start than the full OCR script.
const AVAIL_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage(
  [Windows.Globalization.Language]::new('en-US'))
if ($null -eq $engine) { Write-Output 'no' } else { Write-Output 'ok' }
`;

// Maximum files per PowerShell process (spec: ≤40 per chunk)
const CHUNK_SIZE = 40;

// ---------------------------------------------------------------------------
// ocrAvailable — cached per process
// ---------------------------------------------------------------------------

let _available = null;

/**
 * Whether a Windows en-US OCR engine can be created on this machine.
 * A yes is kept for the process; a no is asked again next time (a slow or busy PowerShell once must not switch the
 * privacy scan off until the app restarts).
 */
export async function ocrAvailable() {
  if (_available) return true;
  if (process.platform !== 'win32') return false;
  try {
    const result = await runPowerShell(AVAIL_SCRIPT, { timeoutMs: 20_000 });
    _available = result.trim() === 'ok';
  } catch {
    _available = false;
  }
  return _available;
}

// ---------------------------------------------------------------------------
// ocrFrames
// ---------------------------------------------------------------------------

/**
 * Run Windows OCR on an array of PNG files.
 * Returns one result per file: { file, w, h, lines: [{ text, words: [{ t, x, y, w, h }] }] }
 * Throws AppError('ocr_unavailable') when no OCR engine is present.
 * Throws AppError('ocr_failed') when PowerShell errors on a chunk.
 */
export async function ocrFrames(files, { signal } = {}) {
  // Check abort before any work
  if (signal?.aborted) throw signal.reason ?? new Error('aborted');

  if (!await ocrAvailable()) {
    throw new AppError('ocr_unavailable', 'Windows OCR (en-US) is not available on this machine', {
      hint: 'Install the English language pack: Settings → Time & Language → Language → English.',
    });
  }

  const results = [];
  for (let i = 0; i < files.length; i += CHUNK_SIZE) {
    if (signal?.aborted) throw signal.reason ?? new Error('aborted');

    const chunk = files.slice(i, i + CHUNK_SIZE);
    let raw;
    try {
      raw = await runPowerShell(OCR_SCRIPT, {
        input: JSON.stringify(chunk),
        timeoutMs: 120_000,
        heavy: true,
      });
    } catch (err) {
      throw new AppError('ocr_failed', `OCR failed on chunk starting at index ${i}: ${err.message}`, {
        hint: 'Check that the input files are valid PNGs and accessible.',
        details: { chunkStart: i, cause: err.message },
      });
    }

    let pages;
    try {
      pages = JSON.parse(raw);
    } catch {
      // Never what was read (it may be a private detail): errors travel to logs and the screen.
      throw new AppError('ocr_failed', `OCR returned invalid JSON for chunk starting at index ${i}`, {
        details: { chunkStart: i },
      });
    }

    results.push(...pages);
  }

  return results;
}
