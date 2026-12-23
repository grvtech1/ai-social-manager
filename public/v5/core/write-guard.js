import { WAIT_MS } from './press-guard.js';

// A busy flag covers the request. A fast reply can replace the button before the
// second tap lands. Remember only the last action on this screen, never its node.
export function createWriteGuard(now = () => performance.now()) {
  let last = null;
  return (key) => {
    const at = now();
    const repeated = last && last.key === key && at - last.at <= WAIT_MS;
    last = { key, at };
    return !repeated;
  };
}

// The transport may have lost a reply after the laptop took the change. A 5xx (or a 2xx)
// is unknown only when it does not say what went wrong; a named error is shown as it is.
export function lostReply(err) {
  const { code, status } = err ?? {};
  if (code === 'offline' || code === 'timeout' || status === 0 || status === 408) return true;
  const answered = status >= 500 || (status >= 200 && status < 300);
  return answered && (!code || code === 'internal_error');
}
