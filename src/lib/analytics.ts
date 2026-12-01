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
