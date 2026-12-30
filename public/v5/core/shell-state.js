// App v5: the shell's small shared state (the top bar's search text how many setup rows wait and how many of them block, and how many picture posts wait for him), on v2's immutable store.
import { createStore } from '../../v2/core/store.js';

export const shellState = createStore({ search: '', needs: 0, needsBlock: 0, waiting: 0 });
