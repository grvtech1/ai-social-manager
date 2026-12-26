// One heavy step of the first edit (first-edit-make.js) on its own thread, so the app answers meanwhile. A step that
// fails answers null: the app then does it itself and shows its own error.
import { parentPort, workerData } from 'node:worker_threads';
import * as steps from './first-edit-make.js';

try {
  parentPort.postMessage({ result: steps[workerData.step](workerData.input) });
} catch {
  parentPort.postMessage(null);
}
