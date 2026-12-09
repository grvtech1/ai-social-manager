// App v5: the shell's small shared state (the top bar's search text and the "needs you" count), on v2's immutable store.
import { createStore } from '../../v2/core/store.js';

export const shellState = createStore({ search: '', needs: 0 });
