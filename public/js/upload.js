// The one raw upload that can say how much has gone: fetch cannot report that, XMLHttpRequest can. The older look (js/lib.js) and the new
// one (v2/core/dom.js) both make theirs here. Same envelope and errors as api(). Pure at import: the browser's class is looked up on use.
//   createUpload({ ApiError, csrf, words? }) -> apiUpload(path, body, { headers, onProgress, signal })
// onProgress gets 0..1. `words`: how a refusal is said on this page (as createTransport in v2/core/request.js). `signal` stops the upload:
// it then throws an AbortError. A dropped connection has status 0: the page cannot know whether the file arrived.
const stopped = () => Object.assign(new Error('The upload was stopped.'), { name: 'AbortError' });

export function createUpload({ ApiError, csrf, words = (text) => text, Xhr = null }) {
  const said = (error) => (error ? { ...error, message: words(error.message), hint: words(error.hint) } : error);
  return (path, body, { headers = {}, onProgress = null, signal = null } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(stopped()); return; }
    const xhr = new (Xhr ?? XMLHttpRequest)();
    const stop = () => xhr.abort();
    const done = (settle, value) => { signal?.removeEventListener('abort', stop); settle(value); };
    xhr.open('POST', path);
    xhr.setRequestHeader('X-CSRF-Token', typeof csrf === 'function' ? csrf() : csrf);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onabort = () => done(reject, stopped());
    xhr.onerror = () => done(reject, new ApiError({ message: 'Upload failed: the connection dropped. Check Wi-Fi / Tailscale and try again.' }, 0));
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        done(reject, new ApiError({ message: `Unexpected response (${xhr.status})` }, xhr.status));
        return;
      }
      if (!json.ok) done(reject, new ApiError(said(json.error), xhr.status));
      else done(resolve, json.data);
    };
    signal?.addEventListener('abort', stop, { once: true });
    xhr.send(body);
  });
}
