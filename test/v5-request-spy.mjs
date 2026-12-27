// Not a test file. Loaded into the app's own process (--import) by v5-fast-open-browser.test.js: one line for every request
// that reached the server, with the status and the bytes sent back. What the browser takes from its own store never gets here.
import fs from 'node:fs';
import http from 'node:http';

const file = process.env.ASM_TEST_REQUESTS;
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function spy(name, req, res) {
  if (file && name === 'request') {
    const before = req.socket.bytesWritten;
    const { socket, url } = req;
    res.on('close', () => fs.appendFileSync(file, `${JSON.stringify({ url, status: res.statusCode, bytes: socket.bytesWritten - before })}\n`));
  }
  return emit.apply(this, arguments);
};
