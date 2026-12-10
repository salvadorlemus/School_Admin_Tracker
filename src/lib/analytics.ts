import {supabase} from './supabase';
import {matchPath} from './router';
import {LIVE} from '../live/state';
import {currentSchool} from '../state/school';

const sessionKey = 'lyra-analytics-session';

function sessionId(): string {
    try {
        const saved = sessionStorage.getItem(sessionKey);
        if (saved) return saved;
        const made = crypto.randomUUID().replace(/-/g, '');
        sessionStorage.setItem(sessionKey, made);
        return made;
    } catch {
        return crypto.randomUUID().replace(/-/g, '');
    }
}

/** The app's route patterns ("/d/students/:id"), set once by App, so an event never carries an id. */
let patterns: string[] = [];

export function setRoutePatterns(list: string[]) {
    patterns = list;
}

const routeOf = (path: string) => patterns.find(pattern => matchPath(pattern, path)) ?? '/other';

/**
 * Privacy-safe product usage: the route pattern, never the path itself (it can hold a person's or a
 * record's id), and no name, email, health or payment content.
 */
export function trackEvent(eventName: string, path: string, role: string, metadata: Record<string, string | number | boolean> = {}) {
    if (!LIVE.on) return;
    void Promise.resolve(supabase.rpc('track_app_event', {
        event_name: eventName,
        path: routeOf(path),
        school: currentSchool() || null,
        role,
        session_id: sessionId(),
        metadata,
        app_version: __APP_VERSION__,
    })).catch(() => undefined);
}

/** The role a path belongs to ("/d/…" a director), for an error's row. */
const roleOf = (path: string) => /^\/([sgtdax])\//.exec(path)?.[1] ?? 'other';

/** Errors already sent in this page's life, so one that repeats in a loop is recorded once. */
const sentErrors = new Set<string>();

/**
 * Records an error in the app's own log (best effort, never shown): its kind, the route pattern (never
 * the path, which can hold an id), the message and stack cut short. The database masks anything that
 * looks like an email, id or long number before keeping it, and only the platform admin reads the log.
 */
export function logError(kind: 'crash' | 'unhandled' | 'refused' | 'load', message: string, stack?: string) {
    if (!LIVE.on || !message.trim()) return;
    const key = `${kind}:${message}`;
    if (sentErrors.has(key)) return;
    sentErrors.add(key);
    const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
    void Promise.resolve(supabase.rpc('log_app_error', {
        kind,
        path: routeOf(path),
        message: message.slice(0, 300),
        stack: stack ? stack.slice(0, 2000) : null,
        school: currentSchool() || null,
        role: roleOf(path),
        session_id: sessionId(),
        app_version: __APP_VERSION__,
    })).catch(() => undefined);
}
