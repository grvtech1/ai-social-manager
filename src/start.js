// npm start chooses the process before loading the laptop worker or opening storage.
// The Windows launcher still starts src/server.js (loopback only) directly.
import { startMode, trialConfig } from './cloud/config.js';

try {
  if (startMode(process.env) === 'trial') {
    const config = trialConfig(process.env);
    const { startTrial } = await import('./cloud/trial.js');
    await startTrial(config);
  } else {
    await import('./server.js');
  }
} catch (err) {
  console.error('Startup failed:', err.message);
  process.exitCode = 1;
}
