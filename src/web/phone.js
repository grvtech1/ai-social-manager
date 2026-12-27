// Phone access: the dashboard on his own phone, without a cable. Tailscale (a private network of
// his own devices) gives this PC an HTTPS name such as https://laptop.tail1234.ts.net and
// "tailscale serve" forwards it to this app on 127.0.0.1, so nothing listens on the Wi-Fi and the
// loopback bind stays. The phone's browser treats that name as secure, so camera and microphone
// work for recording with the script on screen.
// A phone gets in only after pairing: the laptop shows a one-time code (8 letters, 10 minutes,
// 5 tries); typed on the phone it becomes a long random device key in an HttpOnly, Secure,
// SameSite=Strict cookie. Only a hash of each key is kept (data/phone-devices.json); the laptop
// can remove a phone at any time. A phone cannot manage secrets, settings, accounts, Telegram,
// research sources, backups or pairing, delete recordings, or stop the app (see phoneBlocked).
// The forwarding lives only while the app runs: switched on after the app listens, off when it
// stops or crashes, so another Windows account can never receive the phone's traffic on 8787.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { z } from 'zod';
import { renameHeld } from '../core/rename-held.js';

export const PHONE_COOKIE = 'asm_phone';
const PAIR_MS = 10 * 60_000;
const PAIR_TRIES = 5;
const MAX_DEVICES = 5;
const DEVICE_DAYS = 90;
const SEEN_EVERY_MS = 60_000;
// No 0/O, 1/I/L: easy to read off a laptop and type on a phone.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sameHex = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const iso = (ms) => new Date(ms).toISOString();

/** "abcd efgh" / "ABCD-EFGH" -> "ABCDEFGH" */
export const normalizeCode = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function phoneCookie(token) {
  return `${PHONE_COOKIE}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${DEVICE_DAYS * 86400}`;
}

function deviceName(userAgent) {
  const ua = String(userAgent ?? '');
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : 'Phone';
  const model = ua.match(/Android [\d.]+; ([^;)]+)/)?.[1]?.trim();
  const browser = ua.match(/(?:Chrome|CriOS)\/(\d+)/) ? `Chrome ${ua.match(/(?:Chrome|CriOS)\/(\d+)/)[1]}` : /Firefox\/\d+/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return [os, model && model !== 'K' ? model : null, browser].filter(Boolean).join(' · ').slice(0, 80);
}

const publicView = ({ tokenHash, ...d }) => d;

/** Pairing codes (memory only), paired devices (hashes) and the on/off choice (data/phone-devices.json). */
export function createPhoneAccess({ dataDir, now = () => Date.now() }) {
  const file = path.join(dataDir, 'phone-devices.json');
  const load = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const list = Array.isArray(j.devices) ? j.devices.filter((d) => d && typeof d.tokenHash === 'string' && typeof d.id === 'string') : [];
      return { devices: list, enabled: j.enabled === true };
    } catch {
      return { devices: [], enabled: false };
    }
  };
  const loaded = load();
  let devices = loaded.devices;
  let enabled = loaded.enabled;
  let pairing = null; // { codeHash, expiresAt, triesLeft }
  const save = () => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ enabled, devices }, null, 1), { mode: 0o600 });
    renameHeld(tmp, file);
  };
  const expired = (d) => Date.parse(d.lastSeenAt) < now() - DEVICE_DAYS * 86400_000;

  return {
    /** Phone access switched on in Setup; the forwarding follows it whenever the app runs. */
    isEnabled: () => enabled,
    setEnabled(on) {
      enabled = Boolean(on);
      save();
    },
    newPairing() {
      const bytes = crypto.randomBytes(8);
      const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
      pairing = { codeHash: sha256(code), expiresAt: now() + PAIR_MS, triesLeft: PAIR_TRIES };
      return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: iso(pairing.expiresAt) };
    },
    pairingInfo() {
      return pairing && pairing.expiresAt > now() && pairing.triesLeft > 0 ? { expiresAt: iso(pairing.expiresAt) } : null;
    },
    /** A typed code -> { token, device } once; { error: 'invalid' | 'too_many' } otherwise. */
    redeem(code, { userAgent, tsUser } = {}) {
      if (!pairing || pairing.expiresAt <= now() || pairing.triesLeft <= 0) {
        pairing = null;
        return { error: 'invalid' };
      }
      if (!sameHex(sha256(normalizeCode(code)), pairing.codeHash)) {
        pairing = { ...pairing, triesLeft: pairing.triesLeft - 1 };
        return { error: 'invalid' };
      }
      pairing = null;
      const live = devices.filter((d) => !expired(d));
      if (live.length >= MAX_DEVICES) return { error: 'too_many' };
      const token = crypto.randomBytes(32).toString('base64url');
      const device = { id: `ph_${crypto.randomBytes(6).toString('hex')}`, name: deviceName(userAgent), tsUser: tsUser ? String(tsUser).slice(0, 200) : null,
        tokenHash: sha256(token), createdAt: iso(now()), lastSeenAt: iso(now()) };
      devices = [...live, device];
      save();
      return { token, device: publicView(device) };
    },
    /**
     * The paired device for this key, else null. If Tailscale named the user at pairing
     * (Tailscale-User-Login), the key works for that user only; a phone paired without that header
     * (another proxy, a tagged device) is bound to its key alone.
     */
    check(token, tsUser) {
      if (!token || typeof token !== 'string' || token.length > 200) return null;
      const h = sha256(token);
      const d = devices.find((x) => sameHex(x.tokenHash, h));
      if (!d || expired(d)) return null;
      if (d.tsUser && d.tsUser !== tsUser) return null;
      if (Date.parse(d.lastSeenAt) < now() - SEEN_EVERY_MS) {
        devices = devices.map((x) => (x.id === d.id ? { ...x, lastSeenAt: iso(now()) } : x));
        try {
          save();
        } catch {
          // last-seen is a convenience: a failed write never locks the phone out
        }
      }
      return publicView(d);
    },
    list() {
      return devices.filter((d) => !expired(d)).map(publicView);
    },
    revoke(id) {
      const next = devices.filter((d) => d.id !== id);
      if (next.length === devices.length) return false;
      devices = next;
      save();
      return true;
    },
  };
}

// Paths an unpaired phone may open: the pairing page and static code (no data, no token).
export function isPhonePublicPath(pathname) {
  return pathname === '/pair' || /^\/(css|js)\/[\w./-]+$/.test(pathname);
}

// Laptop-only, whatever the phone's key: anything that outlives removing a lost phone or reaches
// beyond the app. Account connections and secrets, Telegram (a new chat would receive every review
// video), settings (they name endpoints and programs), research sources, backups and ops jobs,
// deleting recordings, stopping the app, phone pairing, and the launch/OAuth flows.
const PHONE_BLOCKED = [
  [/^\/launch$/, 'any'],
  [/^\/oauth\//, 'any'],
  [/^\/api\/phone(\/|$)/, 'any'],
  [/^\/api\/telegram(\/|$)/, 'any'],
  [/^\/api\/secrets(\/|$)/, 'write'],
  [/^\/api\/voice-words$/, 'write'], // his spelling of a word changes every later voice, not just this video
  // Checking the Kaggle accounts sends every saved Kaggle token (his brothers' too) to Kaggle: the laptop's job.
  [/^\/api\/cloud\/(check|accounts\/check)$/, 'write'],
  [/^\/api\/settings(\/|$)/, 'write'],
  [/^\/api\/brand-memory(\/|$)/, 'write'], // the notes, do-list, avoid-list and vocabulary that go into every AI prompt: settings, so the laptop's job
  [/^\/api\/accounts(\/|$)/, 'write'],
  [/^\/api\/sources(\/|$)/, 'write'],
  [/^\/api\/ops\/(restore|shutdown|backup)(\/|$)/, 'write'],
  [/^\/api\/jobs\/run\/ops\./, 'write'],
  [/^\/api\/assets\/[^/]+$/, 'delete'],
  // Capturing a web page runs a browser on the laptop; pages captured there can be used from the phone.
  // Making a storyboard captures its pages the same way (looking at it and approving it are fine).
  [/^\/api\/content\/[^/]+\/pages\/capture$/, 'any'],
  [/^\/api\/content\/[^/]+\/storyboard$/, 'write'],
  // Transcribing takes sends his recordings' sound to Kaggle (or runs the speech model here), now or after the two minutes.
  [/^\/api\/content\/[^/]+\/takes\/(transcribe|start)$/, 'write'],
  // P1C: a recording-first video is started at the laptop (its upload goes to Kaggle by itself, as above).
  [/^\/api\/recordings(\/|$)/, 'write'],
  // A chat change may capture a page for the point it changes.
  [/^\/api\/content\/[^/]+\/chat$/, 'write'],
  // R5: asking for edit suggestions sends the script and his request to the free AI, and using one changes the draft: the laptop's job.
  [/^\/api\/content\/[^/]+\/editor\/(propose|proposal\/(accept|skip))$/, 'write'],
  // P10 E2: keeping a pacing hint as it is is written at the laptop (reading the hints is fine). The third element is the route's own
  // sentence: PS0 answers with it (and the hint "Open the app on the laptop."); without PS0 the generic laptop-only answer is sent.
  [/^\/api\/content\/[^/]+\/editor\/pacing\/dismiss$/, 'write', 'Dismiss hints at the laptop.'],
  // P1C: the AI first pass (and taking it back) edits the whole draft at once: the laptop's job, like Suggest edits.
  [/^\/api\/content\/[^/]+\/editor\/(?:ai-pass|cleanup)(\/undo)?$/, 'write'],
  // The first edit from all takes: the AI may read his words, and every line is made again.
  [/^\/api\/content\/[^/]+\/editor\/first\/make$/, 'write'],
  [/^\/api\/content\/[^/]+\/editor\/line-actions\/(compare|suggest|lock|apply|undo)$/, 'write'],
  // Asking for AI clips sends the shots to Kaggle (stopping a run is fine from the phone).
  [/^\/api\/content\/[^/]+\/ai-clips$/, 'write'],
  // Starting "Poori AI video" opens browser pages on the laptop and may send to Kaggle.
  [/^\/api\/content\/[^/]+\/full-ai$/, 'write'],
  // Comment → DM per video: a link that messages people in his name is set at the laptop only.
  [/^\/api\/content\/[^/]+\/dm-offer$/, 'write'],
  // Choosing another hook makes a new version (it cancels an approval): at the laptop.
  [/^\/api\/content\/[^/]+\/hooks\/choose$/, 'write'],
  // UI3 step 4: new words for one line make a new version (they cancel an approval): at the laptop.
  [/^\/api\/content\/[^/]+\/lines\/[^/]+$/, 'write'],
  // P1B: a look (his pick or the AI's plan) changes what the next render makes: at the laptop. Reading them is fine.
  // [\s\S], not `.`: a line break at the end of a decoded line id must not hide the path from the rule.
  [/^\/api\/content\/[^/]+\/looks(\/[\s\S]*)?$/, 'write'],
  // P1D: making one shot again starts a page capture (and later a render) on the laptop. Looking at its picture is fine.
  // PS0: an optional third element is the route's own sentence (the 403 then also carries the hint "Open the app on the laptop.").
  [/^\/api\/content\/[^/]+\/shots\/[^/]+\/remake$/, 'write', 'Shots are made at the laptop: the next render needs your attention there.'],
  // P06 C1: making a full-size shot and saving it to a line are the laptop's too (the Make screen on the phone only reads them); P08 C5: so is choosing a file for a line (pick).
  [/^\/api\/content\/[^/]+\/shots\/[^/]+\/(?:master|promote|pick)$/, 'write', 'Make and save shots at the laptop.'],
  // P1B: Undo of an AI pick can make a new version (a hook) or change the cover: at the laptop.
  [/^\/api\/ai-picks\/[^/]+\/undo$/, 'write', 'Undo is done at the laptop: it can change the script or the cover, and the next render needs your attention there.'],
  // Cold-open choice: a new version (it cancels an approval): at the laptop.
  [/^\/api\/content\/[^/]+\/cold-open$/, 'write'],
  // How it looks (the new look): one new version with every choice (it cancels an approval): at the laptop.
  [/^\/api\/content\/[^/]+\/how(\/check)?$/, 'write', 'Change how a video looks at the laptop.'],
  // Making the Facebook cut runs ffmpeg here; imported renders can only be fixed on the laptop.
  [/^\/api\/content\/[^/]+\/fb-version$/, 'write'],
  // Confirming the FB cut is an editorial decision that unlocks Facebook publishing: laptop-only.
  [/^\/api\/content\/[^/]+\/fb-version\/ok$/, 'write'],
  // Screen recorder: starting a cursor track or stopping it uses local hardware.
  [/^\/api\/screen-record(\/|$)/, 'any'],
  // Your files: a free clip is downloaded onto the laptop with its own key.
  [/^\/api\/files\/stock$/, 'write', 'Add a free clip at the laptop.'],
  // Screen scans run OCR and encodes on the laptop; a "not private" choice unblurs a detail: both at the laptop.
  [/^\/api\/assets\/[^/]+\/screen\/(scan|items\/[^/]+)$/, 'write'],
  // Learned rules: confirming or undoing one can change Setup values (like settings above). Feedback itself is fine.
  [/^\/api\/learning\/(seed|rules\/[^/]+\/(confirm|undo))$/, 'write'],
  // L7: Reel render accesses local project/voice files and runs HyperFrames — laptop only.
  [/^\/api\/reels\/render$/, 'any'],
  // Slice 8: move save/approve/suggest change editorial timelines — laptop-only writes.
  [/^\/api\/content\/[^/]+\/moves\/(save|approve|suggest)$/, 'write'],
  // "Play it" of an effect behind him runs the cut-out model here (three FFmpeg runs and the model for each new second).
  [/^\/api\/fx-outline$/, 'write', 'Play the effect at the laptop.'],
  // Animated presenter build + HyperFrames render: reads local rig files, copies WAV, runs reels.render — laptop only.
  [/^\/api\/content\/[^/]+\/animated-render$/, 'any'],
  // R3-PORT: the 3D reel engine runs a browser and local programs on the laptop; its preview file is laptop only too.
  [/^\/api\/engine-reels(\/|$)/, 'any'],
  // Phase 09: Undo cancels an approval; making a single queues a draw and exporting one writes files, both on the laptop (reading them is fine).
  [/^\/api\/image-posts\/[^/]+\/undo$/, 'write', 'Undo this at the laptop.'],
  [/^\/api\/image-posts\/[^/]+\/single$/, 'write', 'Make the picture at the laptop.'],
  [/^\/api\/image-posts\/[^/]+\/export-single$/, 'write', 'Export the picture at the laptop.'],
  // Phase 1: Riso (AI-andar-se) writes read local episode files and register episodes — laptop only.
  // GET routes are fine from the phone (read-only) and are excluded by the 'write' kind here.
  [/^\/api\/riso(\/|$)/, 'write'],
];

// The emergency stop and the pauses (POST /api/ops/emergency-stop and /api/ops/pause): stopping and pausing are safe from anywhere, so the phone
// may do them; releasing the stop and resuming a pause are done at the laptop. The path alone cannot tell the two apart, so the routes ask this
// for a request that came through the phone. The body must be exactly a stop ({ on: true }) or a pause ({ component, paused: true }); anything else
// (false, 0, 'false', 'off', [], a missing value, an extra key) is read as a release or a resume. Returns the sentence to refuse with, or null.
const PHONE_STOP = z.object({ on: z.literal(true) }).strict();
const PHONE_PAUSE = z.object({ component: z.string(), paused: z.literal(true) }).strict();
export function phoneOpsRefusal(pathname, body) {
  if (pathname === '/api/ops/emergency-stop') return PHONE_STOP.safeParse(body).success ? null : 'Releasing the stop is only possible on the laptop.';
  if (pathname === '/api/ops/pause') return PHONE_PAUSE.safeParse(body).success ? null : 'Resuming is only possible on the laptop.';
  return null;
}

/**
 * The audit rows for refused phone attempts (phone.refused). The ops routes are exempt from the rate limit (a stop must always work), so a paired phone that
 * keeps pressing "release" would add a row for every press. At most one row is written per (route, reason) per window; the refusals in between are counted
 * and written with the NEXT row as details { repeats: N }. Only the audit write is thinned: the request is refused exactly as before and nothing else is held
 * back. The memory is bounded (maxKeys, the oldest key goes first) and a clock that steps back does not mute it. Repeats not yet written are lost with a restart.
 */
export function createRefusalAudit(db, { now = Date.now, windowMs = 60_000, maxKeys = 50 } = {}) {
  const seen = new Map(); // `${route}\n${reason}` -> { at, repeats }
  return (route, reason) => {
    const key = `${route}\n${reason}`;
    const t = now();
    const entry = seen.get(key);
    const age = entry ? t - entry.at : -1;
    if (entry && age >= 0 && age < windowMs) { entry.repeats += 1; return; }
    seen.delete(key);
    while (seen.size >= maxKeys) seen.delete(seen.keys().next().value);
    seen.set(key, { at: t, repeats: 0 });
    db.audit('phone', 'phone.refused', route, entry?.repeats ? { repeats: entry.repeats } : null);
  };
}

// Jobs only the laptop may start again (POST /api/jobs/:id/retry): the same reasons as above.
// voice.* are here because retrying them from the phone would attempt to upload the creator's
// reference clip (which lives on the laptop's disk only) or run the IndicF5 kernel against it.
// reels.render: accesses local project folder + voice files; runs HyperFrames locally.
export const LAPTOP_ONLY_JOBS = new Set(['content.storyboard', 'takes.transcribe', 'takes.from_recording', 'content.edit_chat', 'content.edit_propose', 'editor.first-edit', 'aiclips.dispatch', 'screen.analyze', 'voice.transliterate', 'voice.dispatch', 'voice.poll', 'fullai.next', 'reels.render', 'engine.reels' /* R3-PORT */, 'riso.voice.dispatch', 'riso.voice.poll', 'riso.voice.collect', 'riso.timeline', 'riso.stills', 'riso.from_content', 'riso.pick', 'riso.render', 'riso.gate', 'shot.render' /* P1D: a page capture */]);
/** The first PHONE_BLOCKED entry that refuses this request from a phone ([re, kind] or [re, kind, sentence]), or null. */
export function phoneBlockEntry(method, pathname) {
  const write = !['GET', 'HEAD'].includes(method);
  return PHONE_BLOCKED.find(([re, kind]) => re.test(pathname) && (kind === 'any' || (kind === 'write' && write) || (kind === 'delete' && method === 'DELETE'))) ?? null;
}
export function phoneBlocked(method, pathname) {
  return Boolean(phoneBlockEntry(method, pathname));
}

// ---- Tailscale (the CLI that ships with it; never a shell) ----
// The installed CLI first: a bare name could run a tailscale.exe planted in the working folder.
const TS_EXE = () => (process.env.ASM_TAILSCALE_EXE ? [process.env.ASM_TAILSCALE_EXE] : ['C:\\Program Files\\Tailscale\\tailscale.exe', 'tailscale']);

export function runTailscale(args, timeoutMs = 8000, candidates = TS_EXE()) {
  return new Promise((resolve) => {
    const attempt = (i) => {
      if (i >= candidates.length) return resolve({ found: false });
      try {
        execFile(candidates[i], args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return attempt(i + 1);
          resolve({ found: true, ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '').slice(0, 1000), error: err ? String(err.message).slice(0, 300) : null });
        });
      } catch (err) {
        // execFile can throw at once instead of calling back (4 Dec: "spawn UNKNOWN" on the retry): inside the callback
        // above that throw crashed the whole app. A program that cannot be started counts as not found, and the search
        // stops here: no fall-through to a PATH lookup of the bare name (security review 5 Dec).
        resolve({ found: false, error: `Could not start Tailscale: ${String(err?.message ?? err).slice(0, 200)}` });
      }
    };
    attempt(0);
  });
}

/** { installed, running, host, httpsReady } from `tailscale status --json`. */
export async function tailscaleStatus() {
  const r = await runTailscale(['status', '--json']);
  if (!r.found) return { installed: false, running: false, host: null, httpsReady: false };
  let j = null;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    return { installed: true, running: false, host: null, httpsReady: false, error: r.error ?? 'Tailscale did not answer' };
  }
  const host = String(j?.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase() || null;
  const certs = Array.isArray(j?.CertDomains) ? j.CertDomains.map((d) => String(d).toLowerCase()) : [];
  return { installed: true, running: j?.BackendState === 'Running', host, httpsReady: Boolean(host && certs.includes(host)) };
}

/** Is https://<name> forwarded to this app (tailscale serve)? */
export async function serveStatus(port) {
  const target = new RegExp(`(127\\.0\\.0\\.1|localhost):${port}\\b`);
  const j = await runTailscale(['serve', 'status', '--json']);
  if (!j.found) return { serving: false };
  if (j.ok && target.test(j.stdout)) return { serving: true };
  const t = await runTailscale(['serve', 'status']);
  return { serving: Boolean(t.ok && target.test(t.stdout)) };
}

/** Forwarding off, synchronously (exit and crash handlers cannot wait for a promise). */
export function serveOffSync() {
  for (const exe of TS_EXE()) {
    try {
      execFileSync(exe, ['serve', '--https=443', 'off'], { timeout: 8000, windowsHide: true, stdio: 'ignore' });
      return true;
    } catch (err) {
      if (err.code !== 'ENOENT') return false;
    }
  }
  return false;
}

/** Turn the forwarding on or off (the app turns it off again whenever it stops). */
export async function setServe(port, on) {
  const r = on
    ? await runTailscale(['serve', '--bg', '--https=443', `http://127.0.0.1:${port}`], 20000)
    : await runTailscale(['serve', '--https=443', 'off'], 20000);
  if (!r.found) return { ok: false, message: 'Tailscale is not installed on this PC' };
  return { ok: r.ok, message: r.ok ? null : (r.stderr || r.error || 'tailscale serve failed').trim().slice(0, 400) };
}

/**
 * The forwarding follows the app: on while it runs and phone access is enabled, off when it stops
 * (stop() on a normal shutdown, stopSync() from exit/crash handlers). A forwarding left behind by a
 * hard kill is switched off at the next start if phone access was turned off meanwhile.
 */
export function createServeControl({ port, access, log }) {
  let applied = false;
  let staleChecked = false;
  return {
    async sync() {
      if (access.isEnabled()) {
        if (applied) return;
        const r = await setServe(port, true);
        applied = r.ok;
        if (r.ok) log.info('phone access: forwarding on');
        else log.warn('phone access: could not turn the forwarding on', { error: r.message });
      } else if (!staleChecked) {
        staleChecked = true;
        if ((await serveStatus(port)).serving) await setServe(port, false);
      }
    },
    async set(on) {
      access.setEnabled(on);
      const r = await setServe(port, on);
      applied = Boolean(on) && r.ok;
      return r;
    },
    async stop() {
      if (!applied) return;
      applied = false;
      await setServe(port, false);
    },
    stopSync() {
      if (!applied) return;
      applied = false;
      serveOffSync();
    },
  };
}

/**
 * The phone name the guard accepts: ASM_PHONE_HOST if set (tests, other proxies), else this PC's
 * Tailscale name once Tailscale runs with HTTPS certificates. Refreshed on demand (dashboard).
 */
export function createPhoneHost({ fixed = process.env.ASM_PHONE_HOST, status = tailscaleStatus } = {}) {
  let host = fixed ? String(fixed).toLowerCase() : null;
  let last = null;
  return {
    host: () => host,
    async refresh() {
      last = await status();
      if (!fixed) host = last.running && last.httpsReady ? last.host : null;
      return { host, tailscale: last };
    },
    last: () => last,
  };
}
