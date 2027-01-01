import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// One direct launch per existing harness. Remove an exception when its owner migrates it.
const legacy = {
  'api-shots-wiring.test.js': 'Shot route wiring',
  'api.test.js': 'HTTP and session guards',
  'fb-send-again-api.test.js': 'Facebook resend API',
  'fb-send-again-browser.test.js': 'Facebook resend browser flow',
  'imageposts-api.test.js': 'Image post routes',
  'imageposts-templates-api.test.js': 'Image template routes',
  'page-broll-api.test.js': 'Page capture API',
  'phone.test.js': 'Restricted phone access',
  'screen-upload.test.js': 'Screen recording upload',
  'storyboard-api.test.js': 'Storyboard routes',
  'ui-switch.test.js': 'Original UI selector',
  'v2-legacy-adapter-browser.test.js': 'Legacy adapter browser checks',
  'v2-shell-browser-util.mjs': 'Shared v2 browser shell',
  'v2-widgets-harness.mjs': 'Shared v2 widget harness',
  'v5-edit-browser.test.js': 'Existing Edit browser workflow',
  'v5-first-screen-browser.test.js': 'First screen browser checks',
  'v5-script-browser.test.js': 'Script browser workflow',
  'v5-shell-browser.test.js': 'Existing Home and Post screenshots',
  'v5-ui-switch.test.js': 'V5 switch and cookie checks',
};

test('detect direct and multiline server launches, including path variables', () => {
  for (const source of [
    "spawn(process.execPath, ['src/server.js'])",
    "spawn(process.execPath, ['src/start.js'])",
    "cp.spawnSync(process.execPath,\n [path.join(root, 'src', 'server.js')])",
    "const entry = new URL('../src/server.js', import.meta.url); fork(entry)",
    "const args = ['src/server.js']; execFile(process.execPath, args)",
    "import { spawn as start } from 'node:child_process'; start('node', ['src/server.js'])",
    "execSync('node ./src/server.js')",
  ]) assert.equal(launches(source), 1, source);
});

test('server imports count directly and through a path variable', () => {
  assert.equal(launches("await import('../src/server.js')"), 1);
  assert.equal(launches("const entry = '../src/server.js'; await import(entry)"), 1);
  assert.equal(launches("const file = '../src/server.js'; await import('./other.js')"), 0);
});

test('launching the start script counts but reading it does not', () => {
  assert.equal(launches("spawn(process.execPath, ['scripts/start.mjs'])"), 1);
  assert.equal(launches("fork('start.mjs')"), 1);
  assert.equal(launches("readFileSync('scripts/start.mjs'); spawn('ffmpeg', ['-version'])"), 0);
});

test('comments, assertions, quoted snippets and unrelated launches are harmless', () => {
  const source = [
    "// spawn('node', ['src/server.js'])",
    "/* fork('src/server.js') */",
    "const sample = \"spawn('node', ['src/server.js'])\";",
    "assert.match(readFileSync('../src/server.js'), /listen/);",
    "spawn('ffmpeg', ['-version']);",
  ].join('\n');
  assert.equal(launches(source), 0);
});

test('only the W3.2 helper and the named pre-existing harnesses start the app', () => {
  const root = import.meta.dirname;
  const files = fs.readdirSync(root, { recursive: true }).filter(f => /\.[cm]?[jt]sx?$/.test(f));
  const actual = files.flatMap(file => {
    const count = launches(fs.readFileSync(path.join(root, file), 'utf8'));
    return Array(count).fill(file.split(path.sep).join('/'));
  });
  assert.deepEqual(actual.sort(), [...Object.keys(legacy), 'v5-w32-server-helper.mjs'].sort(),
    'Use v5-w32-server-helper.mjs for new servers. Remove obsolete exceptions.');
});

// Keep strings as single tokens, drop comments, and inspect only arguments to
// process launchers. A separate read of server.js must not implicate another call.
const tokensOf = source => (source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[gimsuy]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|[\w$]+|[^\s]/g) ?? [])
  .filter(x => !x.startsWith('//') && !x.startsWith('/*'));

function expression(tokens, start) {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    const t = tokens[i];
    if (depth === 0 && [';', ')', ']', '}', 'const', 'let', 'var'].includes(t)) return tokens.slice(start, i);
    if (['(', '[', '{'].includes(t)) depth++;
    if ([')', ']', '}'].includes(t)) depth--;
  }
  return tokens.slice(start);
}

function targetsServer(args, values) {
  if (args.some(t => values.has(t))) return true;
  const literals = args.filter(t => /^['"`]/.test(t)).map(t => t.slice(1, -1).replaceAll('\\', '/'));
  return literals.some(s => /(?:^|[/\s])(?:src\/+(?:server|start)\.js|start\.mjs)(?:$|[\s"'])/i.test(s))
    || (literals.some(s => /(?:^|\/)src\/?$/.test(s)) && literals.some(s => s === 'server.js' || s === 'start.js'));
}

function launches(source) {
  if (!source.includes('server.js') && !source.includes('start.js') && !source.includes('start.mjs')) return 0;
  const tokens = tokensOf(source);
  const methods = new Set(['spawn', 'spawnSync', 'fork', 'exec', 'execSync', 'execFile', 'execFileSync']);
  const values = new Set();
  let count = 0;
  for (const [i, token] of tokens.entries()) {
    const next = tokens[i + 1];
    if (methods.has(token) && ['as', ':'].includes(next)) methods.add(tokens[i + 2]);
    if (next === '=' && tokens[i + 2] !== '=' && tokens[i + 2] !== '>') {
      if (targetsServer(expression(tokens, i + 2), values)) values.add(token);
      else values.delete(token);
    }
    if ((methods.has(token) || token === 'import') && next === '(' && targetsServer(expression(tokens, i + 2), values)) count++;
  }
  return count;
}
