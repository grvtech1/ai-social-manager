// Bounded HTTP fetching for research. Everything fetched is untrusted data: size-capped,
// time-limited, http(s) on ports 80/443 only, never to private or local addresses (checked
// on every redirect hop, and again by the connection itself: the address connected to is the
// address checked), and never interpreted as instructions.
import dnsCallback from 'node:dns';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable, pipeline } from 'node:stream';
import zlib from 'node:zlib';
import { AppError } from '../core/errors.js';
import { htmlToText, isHttpUrl, sha256, stripBlocks } from '../core/util.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ai-social-manager/0.1 (+local research bot; feeds and linked articles only)';
const MAX_REDIRECTS = 5;
const MAX_PAGE_CHARS = 2_000_000;
// The text kept of a page: all of its main block, not its first screen. A spec sheet's battery table or a pricing or
// benchmark table sits far down (18 Oct 2026: Apple's battery hours were at ~7,500 characters, OpenAI's price at
// ~14,000 and Google's benchmark table at ~23,000, all past the old 6,000-character cut, so the facts check called
// them missing). A text this long may go on past the cut.
export const PAGE_TEXT_MAX = 100_000;
// Response headers up to this size are read (fetch stops at 16 KB; ltx.io sends a 17 KB security policy).
const LARGE_HEADERS = 128 * 1024;

/** The eight 16-bit words of an IPv6 address (any spelling, an IPv4 tail included), or null. */
function ipv6Words(address) {
  let s = address;
  let tail = [];
  const v4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const [p, q, r, t] = v4[2].split('.').map(Number);
    tail = [(p << 8) | q, (r << 8) | t];
    s = v4[1].endsWith('::') ? v4[1] : v4[1].slice(0, -1);
  }
  const hex = (x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : Number.NaN);
  const [head, rest] = s.split('::');
  const front = head ? head.split(':').map(hex) : [];
  const back = rest === undefined ? null : rest ? rest.split(':').map(hex) : [];
  const words = back === null ? [...front, ...tail] : [...front, ...Array(Math.max(0, 8 - front.length - back.length - tail.length)).fill(0), ...back, ...tail];
  return words.length === 8 && words.every(Number.isInteger) ? words : null;
}

const v4Of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

export function isPrivateAddress(address) {
  const a = String(address).toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIPv4(a)) {
    const [p, q] = a.split('.').map(Number);
    return p === 0 || p === 10 || p === 127 || p >= 224 || (p === 169 && q === 254) || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 100 && q >= 64 && q <= 127) || (p === 198 && (q === 18 || q === 19));
  }
  if (!net.isIPv6(a)) return true;
  const w = ipv6Words(a);
  if (!w) return true;
  const zero = (from, to) => w.slice(from, to).every((x) => x === 0);
  // An IPv4 address inside IPv6 is judged as that IPv4 address: compatible (::a.b.c.d), mapped
  // (::ffff:a.b.c.d, also written in hex), NAT64 (64:ff9b::a.b.c.d) and 6to4 (2002:aabb:ccdd::).
  if (zero(0, 5) && (w[5] === 0 || w[5] === 0xffff)) return isPrivateAddress(v4Of(w[6], w[7]));
  if (w[0] === 0x64 && w[1] === 0xff9b) return zero(2, 6) ? isPrivateAddress(v4Of(w[6], w[7])) : true;
  if (w[0] === 0x2002) return isPrivateAddress(v4Of(w[1], w[2]));
  // Teredo, documentation, discard-only; unique local, link-local, site-local, multicast.
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8)) return true;
  if (w[0] === 0x100 && zero(1, 4)) return true;
  return (w[0] & 0xfe00) === 0xfc00 || (w[0] & 0xffc0) === 0xfe80 || (w[0] & 0xffc0) === 0xfec0 || (w[0] & 0xff00) === 0xff00;
}

/** Throws unless the URL is http(s), on a standard port, and resolves only to public addresses. */
export async function assertPublicUrl(url, lookup = dns.lookup) {
  if (!isHttpUrl(url)) throw new AppError('bad_url', `Refusing to fetch non-http(s) URL: ${String(url).slice(0, 80)}`);
  const u = new URL(url);
  if (u.port && !['80', '443'].includes(u.port)) throw new AppError('blocked_port', `Refusing to fetch ${u.host}: only ports 80 and 443 are allowed`);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => {
    throw new AppError('fetch_failed', `Could not resolve ${host}`, { retryable: true });
  });
  if (!addresses.length || addresses.some((x) => isPrivateAddress(x.address))) {
    throw new AppError('blocked_address', `Refusing to fetch ${host}: it points to a private or local network address`);
  }
}

/**
 * The DNS lookup the connection itself makes, refusing private and local addresses. Checking a name once and letting
 * fetch look it up again left a gap: a site's DNS could answer a public address to the check and a local one (the
 * router, this PC) to the connection (DNS rebinding). Here the address connected to is the one checked.
 */
function publicLookup(hostname, options, callback) {
  dnsCallback.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(new AppError('blocked_address', `Refusing to fetch ${hostname}: it points to a private or local network address`));
    }
    return options?.all ? callback(null, addresses) : callback(null, addresses[0].address, addresses[0].family);
  });
}

const DECODERS = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };
const NULL_BODY = new Set([204, 205, 304]);

/**
 * One GET through node:http(s) to whatever `lookup` answers (no address check of its own: pinnedGet is the one to use;
 * tests read servers on this PC with it), with a 128 KB header cap; answered as a fetch Response (body decoded, its
 * content type and location kept). No redirect is followed. The TLS name is the URL's host: a caller's Host header is
 * dropped, so it can neither steer the certificate check nor the connection.
 */
export function connectGet(url, { signal, headers = {}, lookup } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof lookup !== 'function') throw new TypeError('connectGet needs the lookup it connects with');
    const target = new URL(url);
    const https_ = target.protocol === 'https:';
    const client = https_ ? https : http;
    const own = Object.fromEntries(Object.entries(headers).filter(([k]) => k.toLowerCase() !== 'host'));
    const options = { headers: { ...own, 'Accept-Encoding': 'gzip, deflate, br' }, maxHeaderSize: LARGE_HEADERS, lookup, signal, agent: false, ...(https_ ? { servername: target.hostname.replace(/^\[|\]$/g, '') } : {}) };
    const req = client.get(target, options, (res) => {
      const kept = new Headers();
      for (const name of ['content-type', 'location']) if (typeof res.headers[name] === 'string') kept.set(name, res.headers[name]);
      if (NULL_BODY.has(res.statusCode)) {
        // Nothing to read: its socket is never kept open by a server that holds the connection.
        res.destroy();
        resolve(new Response(null, { status: res.statusCode, headers: kept }));
        return;
      }
      const decoder = DECODERS[String(res.headers['content-encoding'] ?? '').trim().toLowerCase()];
      // pipeline: a broken body (bad gzip) or a dropped socket ends both streams, so no socket is left open.
      const stream = decoder ? pipeline(res, decoder(), () => {}) : res;
      try {
        resolve(new Response(Readable.toWeb(stream), { status: res.statusCode, headers: kept }));
      } catch (err) {
        res.destroy();
        reject(err);
      }
    });
    req.on('error', reject);
    // A 101 answer, or a connection closed before any answer, ends the request with no response and no error: it
    // must still fail, or the job reading the page waits for ever.
    req.on('upgrade', (res, socket) => {
      socket.destroy();
      reject(new AppError('fetch_failed', `Could not fetch ${target.hostname}: it answered with a protocol switch`, { retryable: true }));
    });
    req.on('close', () => reject(new AppError('fetch_failed', `Could not fetch ${target.hostname}: the connection closed without an answer`, { retryable: true })));
  });
}

/**
 * One GET connected only to a public address: http(s) on 80/443, an address literal checked here, a name's addresses
 * checked by the connection's own lookup (publicLookup). Safe on its own, not only behind safeFetch's checks.
 */
/** ASM_OFFLINE=1 (the API tests' server): refuse before any lookup or socket. No test may touch the network, and the
  * start-up research run fetching live feeds held the one worker past the tests' waits on a slow network (4 Dec 2026). */
export function refuseOffline(url) {
  if (process.env.ASM_OFFLINE === '1') throw new AppError('offline', `Network is off (ASM_OFFLINE=1): ${String(url).slice(0, 80)}`);
}

export async function pinnedGet(url, { signal, headers = {} } = {}) {
  refuseOffline(url);
  const target = new URL(url);
  if (!['http:', 'https:'].includes(target.protocol)) throw new AppError('bad_url', `Refusing to fetch non-http(s) URL: ${String(url).slice(0, 80)}`);
  if (target.port && !['80', '443'].includes(target.port)) throw new AppError('blocked_port', `Refusing to fetch ${target.host}: only ports 80 and 443 are allowed`);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host)) throw new AppError('blocked_address', `Refusing to fetch ${host}: it is a private or local network address`);
  return connectGet(url, { signal, headers, lookup: publicLookup });
}

/**
 * How research fetches reach the web: every untrusted URL goes through pinnedGet (never plain fetch, which looks a name
 * up again after the check). An object, so a test can stand in for the network (t.mock.method(transport, 'get')).
 */
export const transport = { get: pinnedGet };

export async function safeFetch(url, { timeoutMs = 20000, maxBytes = 3_000_000, accept = '*/*', headers = {} } = {}) {
  refuseOffline(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      // A clear early refusal (ports, address literals, names); publicLookup checks again at the connection.
      await assertPublicUrl(current);
      const res = await transport.get(current, { signal: controller.signal, headers: { 'User-Agent': UA, Accept: accept, ...headers } });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get('location');
        await res.body?.cancel();
        if (!location) throw new AppError('bad_redirect', 'Redirect without a location');
        current = new URL(location, current).toString();
        continue;
      }
      const reader = res.body?.getReader();
      const chunks = [];
      let size = 0;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > maxBytes) {
            controller.abort();
            throw new AppError('too_large', `Response larger than ${Math.round(maxBytes / 1e6)} MB`);
          }
          chunks.push(value);
        }
      }
      const text = Buffer.concat(chunks).toString('utf8');
      return { status: res.status, ok: res.ok, contentType: res.headers.get('content-type') ?? '', finalUrl: current, text };
    }
    throw new AppError('too_many_redirects', `More than ${MAX_REDIRECTS} redirects`);
  } catch (err) {
    if (err instanceof AppError) throw err;
    // A body that stalls past the time limit ends as a reset socket: it still reads as the time-out it was.
    const reason = err?.name === 'AbortError' || controller.signal.aborted ? `timed out after ${timeoutMs / 1000}s` : err?.cause?.code ?? err?.code ?? err?.message ?? 'network error';
    throw new AppError('fetch_failed', `Could not fetch ${new URL(url).hostname}: ${reason}`, { retryable: true });
  } finally {
    clearTimeout(timer);
    // Whatever was read or failed, nothing of this fetch stays open (a connection the server holds, a paused decoder).
    controller.abort();
  }
}

function meta(html, name) {
  const re = new RegExp(`<meta[^<>]{0,500}(?:name|property)=["']${name}["'][^<>]{0,1000}>`, 'i');
  const tag = html.match(re)?.[0];
  return tag?.match(/content=["']([^"']{0,2000})["']/i)?.[1] ?? null;
}

const toText = (markup) => htmlToText(markup, PAGE_TEXT_MAX, { maxInput: MAX_PAGE_CHARS });

/** `s` without its <!-- comments -->; an unclosed one keeps what follows it (a page cut mid-comment loses no text). */
function stripComments(s) {
  let out = '';
  for (let i = 0; ;) {
    const a = s.indexOf('<!--', i);
    const b = a < 0 ? -1 : s.indexOf('-->', a + 4);
    if (b < 0) return out + s.slice(i);
    out += s.slice(i, a);
    i = b + 3;
  }
}

/**
 * A page's body markup with only what a reader sees: no scripts, styles, drawings, templates or comments. Scripts go
 * first: a "<!--" inside a script's string would otherwise hide the page up to the next "-->".
 */
function bodyMarkup(html) {
  const at = html.search(/<body[\s>]/i);
  let s = at >= 0 ? html.slice(at) : html;
  for (const tag of ['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'canvas']) s = stripBlocks(s, tag);
  return stripComments(s);
}

const OPENS = { article: /<article[\s>]/, main: /<main[\s>]/ };

/**
 * What a page says: the text of its main block (the larger of its <main> and the span of its <article>s), or of its
 * whole body when it marks none or the one it marks holds under a fifth of the text (Hugging Face's model card sits
 * outside its small <article>s). Menus, footers and side rails are left out: their links, dates and figures are not
 * what the page is cited for.
 */
function mainText(markup) {
  const lower = markup.toLowerCase();
  const whole = toText(markup);
  const blocks = Object.entries(OPENS).map(([tag, open]) => {
    const start = lower.search(open);
    const end = lower.lastIndexOf(`</${tag}>`);
    return start >= 0 && end > start ? toText(markup.slice(start, end + tag.length + 3)) : '';
  });
  const main = blocks.reduce((a, b) => (b.length > a.length ? b : a), '');
  return main.length >= whole.length / 5 ? main : whole;
}

// JSON-LD keys whose values are addresses, codes or layout, never words a page says.
const LD_SKIP = new Set(['@context', '@id', '@type', 'url', 'image', 'logo', 'sameAs', 'contentUrl', 'thumbnailUrl', 'embedUrl', 'mainEntityOfPage', 'potentialAction', 'inLanguage', 'encodingFormat', 'identifier', 'sku', 'gtin', 'gtin13', 'mpn', 'itemCondition', 'availability', 'width', 'height']);
const squashed = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
// A script tag's own attributes fit in this; a longer "tag" is not one.
const SCRIPT_TAG_MAX = 1024;

function ldValues(value, out, depth = 0) {
  if (depth > 12 || out.length >= 2000) return;
  if (typeof value === 'string') {
    if (!/^(?:https?:)?\/\//i.test(value.trim())) out.push(value);
  } else if (typeof value === 'number') {
    out.push(String(value));
  } else if (Array.isArray(value)) {
    for (const v of value) ldValues(v, out, depth + 1);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (!LD_SKIP.has(k)) ldValues(v, out, depth + 1);
  }
}

/**
 * The words in a page's JSON-LD that its visible text lacks: an article body or a price the page draws in the browser
 * (18 Oct 2026: Meta's Ray-Ban announcement showed a menu; its article, with "90% of background noise", was only here).
 */
function structuredText(html, visible) {
  const lower = html.toLowerCase();
  const found = [];
  // One pass: each search starts after the last tag read, so a page of a million "<script" costs one read of it.
  for (let from = 0; ;) {
    const i = lower.indexOf('<script', from);
    const gt = i < 0 ? -1 : lower.indexOf('>', i);
    if (gt < 0) break;
    from = gt + 1;
    if (gt - i > SCRIPT_TAG_MAX || !lower.slice(i, gt).includes('ld+json')) continue;
    const close = lower.indexOf('</script', gt);
    if (close < 0) break;
    try {
      ldValues(JSON.parse(html.slice(gt + 1, close)), found);
    } catch {
      // Not JSON: nothing to read.
    }
    from = close + 8;
  }
  const seen = squashed(visible);
  const extra = [];
  for (const text of new Set(found.map((s) => toText(s)).filter(Boolean))) {
    const key = squashed(text).slice(0, 300);
    if (!seen.includes(key)) extra.push(text);
  }
  return extra.join('\n');
}

/** A page's text for its evidence: its main block, then what its JSON-LD adds, at most PAGE_TEXT_MAX characters. */
export function pageText(html) {
  const main = mainText(bodyMarkup(html));
  return [main, structuredText(html, main)].filter(Boolean).join('\n').slice(0, PAGE_TEXT_MAX);
}

/** Fetch an article page and extract title, description, date and its text (the excerpt). */
export async function fetchPage(url) {
  const res = await safeFetch(url, { accept: 'text/html,application/xhtml+xml' });
  // A page cut at MAX_PAGE_CHARS can end inside a tag: it is dropped, or its markup leaks into the text (and differs
  // on every load of a page whose markup is generated, like Meta's store).
  const html = res.text.slice(0, MAX_PAGE_CHARS).replace(/<[^<>]*$/, '');
  const blocked = res.status === 403 || res.status === 429 || /<title>\s{0,20}just a moment/i.test(html.slice(0, 5000));
  const titleTag = html.match(/<title[^<>]{0,200}>([^<]{0,500})<\/title>/i)?.[1] ?? '';
  const title = htmlToText(meta(html, 'og:title') ?? titleTag, 300);
  const description = htmlToText(meta(html, 'og:description') ?? meta(html, 'description') ?? '', 600);
  const published = meta(html, 'article:published_time') ?? meta(html, 'datePublished') ?? html.match(/"datePublished"\s{0,5}:\s{0,5}"([^"]{1,40})"/)?.[1] ?? null;
  const excerpt = pageText(html);
  return {
    status: res.status,
    ok: res.ok && !blocked,
    blocked,
    finalUrl: res.finalUrl,
    contentType: res.contentType,
    title,
    description,
    published,
    excerpt,
    contentHash: sha256(excerpt.replace(/\s+/g, ' ').toLowerCase()),
  };
}

/** Registrable-ish domain (last two labels) for comparing a link with its feed's site. */
export function baseDomain(hostname) {
  return String(hostname).toLowerCase().split('.').slice(-2).join('.');
}
