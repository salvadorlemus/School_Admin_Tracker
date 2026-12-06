/**
 * A pressed button that makes the app talk to the server shows it's working: from the tap until the
 * server has answered (the change and the reload after it), the button turns busy (a spinner,
 * `aria-busy`) and further taps on it are ignored, so nobody presses twice thinking it's stuck.
 *
 * It's done once here, for every main button (`.btn`), instead of in each screen: the Supabase
 * client sends its requests through `trackedFetch`, and a request that starts right after a tap
 * belongs to that tap. The screens keep their own `disabled` (this never touches it).
 */

/** How soon after a tap a request still counts as the tap's. */
const TAP_WINDOW = 400;
/** A pause between the change and the reload after it doesn't end the busy state. */
const SETTLE = 250;

/** The button tapped, and for a confirmation box's button the screen's button that opened it: the box closes, so that one shows it. */
let tapped: { button: HTMLButtonElement; at: number; opener?: HTMLButtonElement } | null = null;
let busy: HTMLButtonElement | null = null;
let pending = 0;
let settle = 0;

if (typeof document !== 'undefined') {
    document.addEventListener('click', event => {
        const button = (event.target as Element | null)?.closest?.('button.btn') as HTMLButtonElement | null;
        // A busy button takes no more taps until the server has answered.
        if (button?.getAttribute('aria-busy') === 'true') {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        tapped = button && !button.disabled ? {button, at: performance.now(), opener: button.closest('.layer-center') ? tapped?.button : undefined} : null;
    }, true);
}

function release() {
    busy?.removeAttribute('aria-busy');
    busy = null;
}

/** `fetch`, marking the button just tapped busy while the requests it started are on their way. */
export const trackedFetch: typeof fetch = (...args) => {
    const button = tapped && performance.now() - tapped.at < TAP_WINDOW
        ? [tapped.opener, tapped.button].find(candidate => candidate?.isConnected) : undefined;
    if (!busy && button) {
        busy = button;
        busy.setAttribute('aria-busy', 'true');
        tapped = null;
    }
    const counted = busy !== null;
    if (counted) {
        pending += 1;
        window.clearTimeout(settle);
    }
    return fetch(...args).finally(() => {
        if (!counted) return;
        pending -= 1;
        if (pending === 0) settle = window.setTimeout(release, SETTLE);
    });
};
