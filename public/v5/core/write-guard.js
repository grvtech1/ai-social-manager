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

// The transport may have lost a reply after the laptop took the change.
export function lostReply(err) {
  return err?.code === 'offline' || err?.code === 'timeout' || err?.status === 0
    || err?.status === 408 || err?.status >= 500 || (err?.status >= 200 && err.status < 300);
}
