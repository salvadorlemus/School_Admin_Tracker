import {LIVE} from './state';
import {lastLoaded, loadLive} from './load';

/**
 * Keeps an open app up to date with what others change (a board post, a payment screenshot, a
 * función): it reloads when the app comes back into view after a minute or more away, and every ten
 * minutes while it's in view. Hidden, it asks nothing of the server. Live updates (Realtime) can be
 * added on top; this is the floor that also covers a dropped connection.
 */
const BACK_AFTER = 60 * 1000;
const EVERY = 10 * 60 * 1000;
let started = false;

const stale = (age: number) => LIVE.on && document.visibilityState === 'visible' && Date.now() - lastLoaded >= age;

export function startRefresh(): void {
    if (started) return;
    started = true;
    document.addEventListener('visibilitychange', () => {
        if (stale(BACK_AFTER)) void loadLive().catch(() => undefined);
    });
    window.setInterval(() => {
        if (stale(EVERY)) void loadLive().catch(() => undefined);
    }, 60 * 1000);
}
