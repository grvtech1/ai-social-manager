// The owner's folders, for scripts and laptop-only tests. They lie under the home folder of whoever runs them, so no
// user name is written into the repo. Set the variable to use a folder somewhere else.
import os from 'node:os';
import path from 'node:path';

const documents = path.join(os.homedir(), 'Documents').replace(/\\/g, '/');

export const WORK_DIR = process.env.AIPOP_WORK_DIR || `${documents}/AI-PopUp-work`;
export const REVIEW_DIR = process.env.AIPOP_REVIEW_DIR || `${documents}/AI-PopUp-review`;
export const APP_DIR = process.env.AIPOP_APP_DIR || `${documents}/ai-social-manager`;
export const PLAYWRIGHT_MODULE = process.env.PLAYWRIGHT_MODULE || `${documents}/Deops mentor/bf 2 kaam/playwright/node_modules/playwright`;
