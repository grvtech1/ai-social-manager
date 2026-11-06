// Absolute paths must never reach an error message the UI or a job log shows (moved here from reels-render.js,
// which still re-exports it, so the audio mixer does not have to import the whole HyperFrames job for one function).

/**
 * Strip absolute paths from a string so they never appear in error messages.
 * Replaces drive-letter paths (C:\... or C:/...), file: URLs (file:///C:/dir/a.js, file://server/share/a.js) and UNC paths
 * (\\server\share\... or //server/share/...) with <path>.
 * Only the path itself goes, never the reason after it ("C:\x\music.wav: Invalid data found" keeps its reason).
 * A path is: the drive, then folder names that end in a separator (these MAY contain spaces, so
 * C:\Users\Gaurav\Documents\Deops mentor\x is stripped whole — test E), then a last name that ends at the next
 * whitespace, colon, quote, backtick or parenthesis. A last file name that itself contains a space therefore
 * keeps its tail; callers that know the exact file replace it literally first.
 */
const PATH_FOLDERS_AND_NAME = String.raw`(?:[^\\/\n"'\x60):]*[\\/])*[^\s\\/"'\x60):]*`;
// file: URLs first: node prints one for a failed import, and it holds a drive path or a host. Any letter case.
const FILE_URL = new RegExp(String.raw`file:[\\/]{2,3}(?:[A-Za-z]:[\\/])?${PATH_FOLDERS_AND_NAME}`, 'gi');
// A drive letter stands alone: not the "s:" of "https:" (that would cut a web address in two).
const DRIVE_PATH = new RegExp(String.raw`(?<![A-Za-z])[A-Za-z]:[\\/]${PATH_FOLDERS_AND_NAME}`, 'g');
const UNC_PATH = new RegExp(String.raw`\\\\${PATH_FOLDERS_AND_NAME}`, 'g');
// //server/share/a.txt: a UNC path with forward slashes. Not the "//" of "https://" and not a comment ("// note").
const SLASH_UNC_PATH = new RegExp(String.raw`(?<![:\w/\\])//[^\s\\/"'\x60):]+/${PATH_FOLDERS_AND_NAME}`, 'g');

export function stripAbsPaths(text) {
  return text.replace(FILE_URL, '<path>').replace(DRIVE_PATH, '<path>').replace(UNC_PATH, '<path>').replace(SLASH_UNC_PATH, '<path>');
}
