// "1 minute", "5 minutes", never "1 minutes". Pure.
import { fmt } from '../strings/en.js';
import { MINUTES } from '../strings/en.edit.wait.js';

export const minutesText = (n) => (n === 1 ? MINUTES.one : fmt(MINUTES.many, { n }));
