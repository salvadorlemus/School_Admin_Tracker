import {useSyncExternalStore} from 'react';
import type {Student} from '../mock/data';

/**
 * Whether the app is showing the real database (someone signed in) or the prototype's invented
 * data. While the screens move over, the live data is loaded into the same shapes the prototype
 * uses (src/live/load.ts), so every screen reads it the same way.
 */
export const LIVE = {
    on: false,
    /** The signed-in person (their `person` row) and login. */
    person: '',
    email: '',
    admin: false,
    /** Signed in, with the first load of their data still on its way: screens show their skeleton. */
    loading: false,
};

/** Every student the signed-in person may see, at all their schools. */
export const LIVE_STUDENTS: Student[] = [];

let version = 0;
const listeners = new Set<() => void>();

/** Called after the live data is (re)loaded: the screens redraw with it. */
export function liveChanged() {
    version += 1;
    listeners.forEach(listener => listener());
}

export function useLiveVersion(): number {
    return useSyncExternalStore(listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    }, () => version);
}

/** Registration fees still owed, for the student's (or guardian's) Payments. */
/** A session's attendance changes (the real data, for the session screen): added by hand, removed, corrected. */
export interface AttendanceChange {
    session: string;
    change: 'added' | 'removed' | 'corrected';
    /** Who it's about, and who did it. */
    name: string;
    by: string;
    time: string;
}

export const SESSION_LOG: AttendanceChange[] = [];

/** A change on a student's card at a school (the real data's history, which only directors read). */
export interface CardChange {
    student: string;
    school: string;
    change: 'created' | 'card' | 'health' | 'photo' | 'name' | 'birth' | 'contactAdded' | 'contactChanged' | 'contactRemoved'
        | 'familyAdded' | 'familyChanged' | 'familyRemoved';
    by: string;
    date: string;
    time: string;
}

export const CARD_LOG: CardChange[] = [];

/** Registration fees owed: each its own amount (the fee's price when it was charged) and the day it was charged. */
export const LIVE_FEES: { id: string; student: string; school: string; amount: number; since: string }[] = [];
