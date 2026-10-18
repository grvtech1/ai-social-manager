// Bounded HTTP fetching for research. Everything fetched is untrusted data: size-capped,
// time-limited, http(s) on ports 80/443 only, never to private or local addresses (checked
// on every redirect hop), and never interpreted as instructions.
import dns from 'node:dns/promises';
import net from 'node:net';
import { AppError } from '../core/errors.js';
import { htmlToText, isHttpUrl, sha256 } from '../core/util.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ai-social-manager/0.1 (+local research bot; feeds and linked articles only)';
const MAX_REDIRECTS = 5;
const MAX_PAGE_CHARS = 400_000;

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

export async function safeFetch(url, { timeoutMs = 20000, maxBytes = 3_000_000, accept = '*/*', headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await assertPublicUrl(current);
      const res = await fetch(current, { redirect: 'manual', signal: controller.signal, headers: { 'User-Agent': UA, Accept: accept, ...headers } });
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
    const reason = err?.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : err?.cause?.code ?? err?.message ?? 'network error';
    throw new AppError('fetch_failed', `Could not fetch ${new URL(url).hostname}: ${reason}`, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

function meta(html, name) {
  const re = new RegExp(`<meta[^<>]{0,500}(?:name|property)=["']${name}["'][^<>]{0,1000}>`, 'i');
  const tag = html.match(re)?.[0];
  return tag?.match(/content=["']([^"']{0,2000})["']/i)?.[1] ?? null;
}

function mainBlock(html) {
  const lower = html.toLowerCase();
  for (const tag of ['article', 'main']) {
    const start = lower.indexOf(`<${tag}`);
    if (start < 0) continue;
    const end = lower.lastIndexOf(`</${tag}>`);
    if (end > start) return html.slice(start, end + tag.length + 3);
  }
  return html;
}

/** Fetch an article page and extract title, description, date and a text excerpt. */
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
  const excerpt = htmlToText(mainBlock(html), 6000);
  return {
    status: res.status,
    ok: res.ok && !blocked,
    blocked,
    finalUrl: res.finalUrl,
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
