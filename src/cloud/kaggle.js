// Kaggle's public API, called directly (the same RPC calls the official kagglesdk makes:
// POST https://api.kaggle.com/v1/<service>/<method> with a JSON body). Auth is a Kaggle API token
// (Settings → API Tokens) sent as a Bearer header; it is never put in a URL, a log or an error.
import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError, IntegrationError } from '../core/errors.js';

export const KAGGLE_API = 'https://api.kaggle.com/v1';
const TOKEN_HINT = 'Create a new token in Kaggle → Settings → API Tokens and save it in Setup → Secrets → Kaggle API token.';

/** A Kaggle name part: lower-case letters, digits and dashes (dataset and notebook slugs). */
export const KAGGLE_SLUG = /^[a-z0-9][a-z0-9-]{2,49}$/;
// What a private job file says about itself on Kaggle (a render batch, unless the caller names its own).
const RENDER_JOB_NOTE = 'Private render job of the AI Social Manager app: your recordings for one batch. Deleted when the batch is over.';
// One API answer is read up to this size (a notebook's output list carries its whole log).
const MAX_ANSWER_BYTES = 32 * 1024 ** 2;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 3;

/** A response's text, refusing one larger than `max` bytes (read as it arrives, never all at once). */
async function readText(res, max) {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > max) throw new IntegrationError(`Kaggle sent more than ${Math.round(max / 1024 ** 2)} MB in one answer`);
    return text;
  }
  const chunks = [];
  let seen = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    seen += value.byteLength;
    if (seen > max) {
      await reader.cancel().catch(() => {});
      throw new IntegrationError(`Kaggle sent more than ${Math.round(max / 1024 ** 2)} MB in one answer`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * An address Kaggle hands back (signed upload or download URL) must be https on a public host
 * name: never plain http, an IP address or this machine.
 */
export function checkedUrl(value) {
  let u;
  try {
    u = new URL(String(value));
  } catch {
    throw new IntegrationError('Kaggle returned an address that is not a URL');
  }
  const host = u.hostname.toLowerCase();
  const ipLike = /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  if (u.protocol !== 'https:' || ipLike || host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')) {
    throw new IntegrationError(`Kaggle returned an address this app will not use (${u.protocol}//${host})`);
  }
  return u.toString();
}

export function createKaggleClient({ token, fetchImpl = fetch, base = KAGGLE_API, timeoutMs = 60_000 }) {
  if (!token || typeof token !== 'string') throw new AppError('kaggle_token_missing', 'No Kaggle API token is saved', { hint: TOKEN_HINT });
  // Kaggle's error text is shown in the app; the token is cut out in case it is ever echoed back.
  const hide = (text) => String(text).split(token).join('[REDACTED]');

  async function call(service, method, body) {
    let res;
    try {
      res = await fetchImpl(`${base}/${service}/${method}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'ai-social-manager' },
        body: JSON.stringify(body ?? {}),
        redirect: 'error', // the API never redirects; a redirect would re-send the body elsewhere
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new IntegrationError(`Kaggle could not be reached (${method}): ${hide(err?.message ?? err)}`, { retryable: true });
    }
    const text = hide(await readText(res, MAX_ANSWER_BYTES));
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = null;
    }
    if (res.status === 401 || res.status === 403) throw new AppError('kaggle_auth', `Kaggle refused the request (${method}: ${res.status})`, { status: 502, hint: TOKEN_HINT });
    const apiError = data && typeof data.code === 'number' && data.code >= 400 ? data.message : null;
    if (!res.ok || apiError) {
      throw new IntegrationError(`Kaggle ${method} failed (${res.status}): ${String(apiError ?? data?.message ?? text).slice(0, 300)}`, { retryable: res.status >= 500 || res.status === 429 });
    }
    if (!data) throw new IntegrationError(`Kaggle ${method} returned something that is not JSON`);
    const said = data.error || data.errorMessage;
    if (said) throw new IntegrationError(`Kaggle ${method}: ${String(said).slice(0, 300)}`);
    return data;
  }

  return {
    call,

    /** The Kaggle username this token belongs to. */
    async whoami() {
      const r = await call('security.OAuthService', 'IntrospectToken', { token });
      if (!r.active || !r.username) throw new AppError('kaggle_auth', 'Kaggle says this token is not active', { hint: TOKEN_HINT });
      return r.username;
    },

    /** Upload one file for a dataset; returns the upload token CreateDataset takes. */
    async uploadFile(file, name) {
      const st = fs.statSync(file);
      const start = await call('blobs.BlobApiService', 'StartBlobUpload', { type: 'DATASET', name, contentLength: st.size, lastModifiedEpochSeconds: Math.floor(st.mtimeMs / 1000) });
      if (!start.createUrl || !start.token) throw new IntegrationError('Kaggle did not return an upload address');
      const target = checkedUrl(start.createUrl);
      let res;
      try {
        // The signed storage URL carries its own permission; the Kaggle token is not sent there.
        res = await fetchImpl(target, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream', 'content-length': String(st.size) },
          body: Readable.toWeb(fs.createReadStream(file)),
          duplex: 'half',
          signal: AbortSignal.timeout(Math.max(timeoutMs, 60 * 60_000)),
        });
      } catch (err) {
        throw new IntegrationError(`Uploading to Kaggle failed: ${err?.message ?? err}`, { retryable: true });
      }
      if (!res.ok) throw new IntegrationError(`Uploading to Kaggle failed (${res.status})`, { retryable: res.status >= 500 });
      await res.arrayBuffer().catch(() => null);
      return start.token;
    },

    // Licence 'other': the API refuses 'copyright-authors' (checked against Kaggle on 4 Oct 2026).
    async createDataset({ owner, slug, title, fileTokens, description = RENDER_JOB_NOTE }) {
      if (!KAGGLE_SLUG.test(slug)) throw new AppError('invalid', `Bad dataset name ${slug}`);
      return call('datasets.DatasetApiService', 'CreateDataset', { ownerSlug: owner, slug, title, licenseName: 'other', description: String(description).slice(0, 500), isPrivate: true, files: fileTokens.map((t) => ({ token: t })), categoryIds: [], directories: [] });
    },

    async datasetStatus({ owner, slug }) {
      return (await call('datasets.DatasetApiService', 'GetDatasetStatus', { ownerSlug: owner, datasetSlug: slug })).status ?? null;
    },

    async deleteDataset({ owner, slug }) {
      if (!KAGGLE_SLUG.test(String(slug))) throw new AppError('invalid', `Bad dataset name ${String(slug).slice(0, 60)}`);
      return call('datasets.DatasetApiService', 'DeleteDataset', { ownerSlug: owner, datasetSlug: slug });
    },

    /** Save a script notebook and start running it (every save is a new version that runs at once).
     *  kernelSources: optional ['owner/slug', …] list of notebook outputs to attach as inputs
     *  (kernelDataSources in the Kaggle API). Omit or pass nothing → empty list, byte-identical
     *  to the old behaviour. 29 Oct 2026: used to attach the Hindi aligner weights notebook. */
    async saveKernel({ owner, slug, title, code, datasets, kernelSources, machineShape, timeoutSeconds }) {
      if (!KAGGLE_SLUG.test(slug)) throw new AppError('invalid', `Bad notebook name ${slug}`);
      return call('kernels.KernelsApiService', 'SaveKernel', {
        slug: `${owner}/${slug}`,
        newTitle: title,
        text: code,
        language: 'python',
        kernelType: 'script',
        isPrivate: true,
        enableGpu: Boolean(machineShape),
        enableTpu: false,
        enableInternet: true,
        machineShape: machineShape || undefined,
        datasetDataSources: datasets,
        kernelDataSources: kernelSources && kernelSources.length ? kernelSources : [],
        competitionDataSources: [],
        modelDataSources: [],
        categoryIds: [],
        sessionTimeoutSeconds: timeoutSeconds,
      });
    },

    /** QUEUED, RUNNING, COMPLETE, ERROR, CANCEL_REQUESTED, CANCEL_ACKNOWLEDGED or NEW_SCRIPT. */
    async kernelStatus({ owner, slug }) {
      const r = await call('kernels.KernelsApiService', 'GetKernelSessionStatus', { userName: owner, kernelSlug: slug });
      return { status: r.status ?? null, failureMessage: r.failureMessage ?? null };
    },

    /** All output files of the latest run ([{ fileName, url }]) and its log. */
    async kernelOutput({ owner, slug }) {
      const files = [];
      let log = '';
      let pageToken = '';
      for (let page = 0; page < 50; page += 1) {
        const r = await call('kernels.KernelsApiService', 'ListKernelSessionOutput', { userName: owner, kernelSlug: slug, pageSize: 100, ...(pageToken ? { pageToken } : {}) });
        files.push(...(r.files ?? []));
        if (r.log) log = r.log;
        pageToken = r.nextPageToken ?? '';
        if (!pageToken) break;
      }
      return { files, log };
    },

    async deleteKernel({ owner, slug }) {
      if (!KAGGLE_SLUG.test(String(slug))) throw new AppError('invalid', `Bad notebook name ${String(slug).slice(0, 60)}`);
      return call('kernels.KernelsApiService', 'DeleteKernel', { userName: owner, kernelSlug: slug });
    },

    /**
     * Download a signed output URL to `dest` (streamed), refusing anything larger than `maxBytes`. A redirect is
     * followed only to an address that passes the same check (a few hops at most).
     */
    async download(url, dest, maxBytes = 2 * 1024 ** 3) {
      let target = checkedUrl(url);
      let res;
      for (let hop = 0; ; hop += 1) {
        try {
          res = await fetchImpl(target, { redirect: 'manual', signal: AbortSignal.timeout(Math.max(timeoutMs, 30 * 60_000)) });
        } catch (err) {
          throw new IntegrationError(`Downloading a Kaggle result failed: ${err?.message ?? err}`, { retryable: true });
        }
        if (!REDIRECTS.has(res.status)) break;
        const next = res.headers?.get?.('location');
        await res.body?.cancel?.().catch(() => null); // a redirect's own body is never read
        if (!next || hop >= MAX_HOPS) throw new IntegrationError(`Downloading a Kaggle result failed: ${next ? 'too many redirects' : 'a redirect without an address'}`);
        target = checkedUrl(new URL(next, target).toString());
      }
      if (!res.ok || !res.body) throw new IntegrationError(`Downloading a Kaggle result failed (${res.status})`, { retryable: res.status >= 500 });
      let seen = 0;
      const capped = new Transform({
        transform(chunk, enc, done) {
          seen += chunk.length;
          done(seen > maxBytes ? new IntegrationError(`A Kaggle result is larger than ${Math.round(maxBytes / 1024 ** 2)} MB`) : null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(res.body), capped, fs.createWriteStream(dest));
      } catch (err) {
        fs.rmSync(dest, { force: true });
        throw err;
      }
    },
  };
}
