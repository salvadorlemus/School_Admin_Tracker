import {loadAdmin} from './admin';
import {logError} from '../lib/analytics';
import {onAdminHost, onAppHost} from '../lib/hosts';
import type {User} from '@supabase/supabase-js';
import {supabase, supabaseReady} from '../lib/supabase';
import {LIVE, liveChanged} from './state';
import type {TextKey} from '../lib/texts';
import {loadLive} from './load';
import {startRefresh} from './refresh';

/**
 * Signing in and out of the real app. One sign-in screen for everyone; after it, the person's
 * memberships decide where they land (rule: students and guardians never choose a school).
 */

export const ROLES = {director: false, teacher: false, student: false, guardian: false, door: false};
/** A student's or guardian's registration still to finish (card and terms). */
export const PENDING: { registration: boolean; terms: NewTerms | null; disabled: string[]; consent: WaitingConsent | null; children: NewTerms | null } =
    {registration: false, terms: null, disabled: [], consent: null, children: null};

/** A minor with their own account whose guardian hasn't consented to a school's latest terms yet (rule 29). */
export interface WaitingConsent {
    school: string;
    guardian: string;
    method: 'email' | 'paper';
}

/**
 * The first school where this person is a minor with their own account and their guardian's consent
 * for its latest terms is missing: by email or on paper, or a guardian of theirs accepting in the app.
 */
async function consentToWait(roles: { role: string; status: string; school_id: string; own_account?: boolean }[]): Promise<WaitingConsent | null> {
    const schools = roles.filter(m => m.role === 'student' && m.own_account && m.status !== 'inactive').map(m => m.school_id);
    for (const school of schools) {
        const {data: terms} = await supabase.from('terms').select('id').eq('school_id', school).order('version', {ascending: false}).limit(1).maybeSingle();
        const latest = (terms as { id: string } | null)?.id;
        if (!latest) continue;
        const [{data: consents}, {data: accepted}] = await Promise.all([
            supabase.from('guardian_consent').select('guardian_name, method, terms_id, consented_at, created_at').eq('school_id', school).eq('student_id', LIVE.person)
                .order('created_at', {ascending: false}),
            supabase.from('terms_acceptance').select('accepted_by').eq('terms_id', latest).eq('student_id', LIVE.person),
        ]);
        const list = (consents ?? []) as { guardian_name: string; method: string; terms_id: string | null; consented_at: string | null }[];
        const byGuardian = ((accepted ?? []) as { accepted_by: string | null }[]).some(a => a.accepted_by && a.accepted_by !== LIVE.person);
        if (byGuardian || list.some(c => c.consented_at && c.terms_id === latest)) continue;
        return {school, guardian: list[0]?.guardian_name ?? '', method: list[0]?.method === 'email' ? 'email' : 'paper'};
    }
    return null;
}

/**
 * A registered guardian's children still to register at a school (a child added later, or one whose
 * registration was left unfinished): their card and the terms come first, as for a new guardian, since
 * the database only lets an active student enroll.
 */
async function childrenToRegister(roles: { role: string; status: string; school_id: string }[]): Promise<NewTerms | null> {
    const schools = [...new Set(roles.filter(m => m.role === 'guardian' && m.status === 'active').map(m => m.school_id))];
    if (!schools.length) return null;
    const {data: links} = await supabase.from('guardian_link').select('school_id, student_id').eq('guardian_id', LIVE.person).in('school_id', schools);
    const kids = (links ?? []) as { school_id: string; student_id: string }[];
    if (!kids.length) return null;
    const {data: waiting} = await supabase.from('membership').select('school_id, person_id').eq('role', 'student').eq('status', 'invited')
        .in('person_id', [...new Set(kids.map(k => k.student_id))]);
    const rows = ((waiting ?? []) as { school_id: string; person_id: string }[])
        .filter(m => kids.some(k => k.school_id === m.school_id && k.student_id === m.person_id));
    if (!rows.length) return null;
    const school = rows[0].school_id;
    const ids = rows.filter(m => m.school_id === school).map(m => m.person_id);
    const {data: people} = await supabase.from('person').select('id, full_name').in('id', ids);
    return {school, students: ((people ?? []) as { id: string; full_name: string }[]).map(p => ({id: p.id, name: p.full_name}))};
}

/** A school's latest terms that someone this person answers for hasn't accepted yet. */
export interface NewTerms {
    school: string;
    students: { id: string; name: string }[];
}

/** The first school whose latest terms are still to accept, for the person or their children (active memberships). */
async function termsToAccept(roles: { role: string; status: string; school_id: string }[]): Promise<NewTerms | null> {
    const active = roles.filter(m => m.status === 'active' && (m.role === 'student' || m.role === 'guardian'));
    if (!active.length) return null;
    const schools = [...new Set(active.map(m => m.school_id))];
    const [{data: links}, {data: terms}] = await Promise.all([
        supabase.from('guardian_link').select('school_id, student_id').eq('guardian_id', LIVE.person).in('school_id', schools),
        supabase.from('terms').select('id, school_id, version').in('school_id', schools).order('version', {ascending: false}),
    ]);
    const children = (links ?? []) as { school_id: string; student_id: string }[];
    const latest = (terms ?? []) as { id: string; school_id: string }[];
    for (const school of schools) {
        const current = latest.find(item => item.school_id === school);
        if (!current) continue;
        const ids = [
            ...(active.some(m => m.school_id === school && m.role === 'student') ? [LIVE.person] : []),
            ...(active.some(m => m.school_id === school && m.role === 'guardian') ? children.filter(c => c.school_id === school).map(c => c.student_id) : []),
        ];
        const {data: accepted} = await supabase.from('terms_acceptance').select('student_id').eq('terms_id', current.id).in('student_id', ids);
        const done = new Set(((accepted ?? []) as { student_id: string }[]).map(a => a.student_id));
        const missing = ids.filter(id => !done.has(id));
        if (!missing.length) continue;
        const {data: people} = await supabase.from('person').select('id, full_name').in('id', missing);
        return {school, students: ((people ?? []) as { id: string; full_name: string }[]).map(p => ({id: p.id, name: p.full_name}))};
    }
    return null;
}

async function identify(user: User): Promise<void> {
    LIVE.email = user.email ?? '';
    const [{data: person}, {data: admin}] = await Promise.all([
        supabase.from('person').select('id').eq('user_id', user.id).maybeSingle(),
        supabase.from('platform_admin').select('user_id').eq('user_id', user.id).maybeSingle(),
    ]);
    LIVE.person = (person as { id: string } | null)?.id ?? '';
    LIVE.admin = Boolean(admin);
    const {data: roles} = LIVE.person
        ? await supabase.from('membership').select('role, status, school_id, own_account').eq('person_id', LIVE.person)
        : {data: []};
    PENDING.registration = ((roles ?? []) as { role: string; status: string }[]).some(m => (m.role === 'student' || m.role === 'guardian') && m.status === 'invited');
    // Every school they belong to is disabled: the database returns nothing else, and the app says so.
    const mine = [...new Set(((roles ?? []) as { school_id: string; status: string }[]).filter(m => m.status !== 'inactive').map(m => m.school_id))];
    for (const key of Object.keys(ROLES) as (keyof typeof ROLES)[]) {
        ROLES[key] = ((roles ?? []) as {
            role: string;
            status: string
        }[]).some(m => m.role === key && m.status !== 'inactive');
    }
    // What only needs the memberships is asked at once (one round to the server, not one after another).
    const [{data: open}, terms, consent, children, newChildren] = await Promise.all([
        mine.length ? supabase.from('school').select('name, enabled').in('id', mine) : Promise.resolve({data: []}),
        termsToAccept((roles ?? []) as { role: string; status: string; school_id: string }[]),
        consentToWait((roles ?? []) as { role: string; status: string; school_id: string; own_account?: boolean }[]),
        // A guardian whose children have all left (deleted from the school) has nothing to act for: no guardian screens.
        ROLES.guardian && !PENDING.registration
            ? supabase.from('guardian_link').select('student_id', {count: 'exact', head: true}).eq('guardian_id', LIVE.person)
            : Promise.resolve(null),
        childrenToRegister((roles ?? []) as { role: string; status: string; school_id: string }[]),
    ]);
    const schools = (open ?? []) as { name: string; enabled: boolean }[];
    PENDING.disabled = schools.length && schools.every(x => !x.enabled) ? schools.map(x => x.name) : [];
    PENDING.terms = terms;
    PENDING.consent = consent;
    PENDING.children = newChildren;
    if (children) ROLES.guardian = Boolean(children.count);
}

/** Loads what the person may see; the screens redraw (and start fresh) once it's in. */
async function load(): Promise<void> {
    // The panel's lists first: loading the rest ends the skeleton, and the panel would show the prototype's schools until then.
    if (LIVE.admin) await loadAdmin();
    await loadLive();
    startRefresh();
}

/**
 * Signing in (or opening the page signed in) goes straight to the first screen, which shows its
 * skeleton while the data loads behind it (a few seconds on a phone: every table the person may see,
 * then what the database works out from them); the screen fills in once it's there.
 */
function loadBehind(): void {
    LIVE.loading = true;
    liveChanged();
    void load().catch(reason => {
        LIVE.loading = false;
        liveChanged();
        console.error('first load:', reason);
        logError('load', reason instanceof Error ? reason.message : String(reason), reason instanceof Error ? reason.stack : undefined);
    });
}

/**
 * A login with nowhere to land here (a director on the admin panel's address, or no school yet) is
 * signed out again before anything loads: loading redraws the sign-in screen, which would lose its
 * message and leave the person signed in on it. The message's key, or null when they can go on.
 */
function nowhereToGo(): TextKey | null {
    if (homePath() !== '/') return null;
    return onAdminHost() ? 'signIn.notAdmin' : 'signIn.noSchool';
}

/** After registering: the memberships changed, so who they are is read again. */
export async function refreshSession(): Promise<void> {
    const {data} = await supabase.auth.getUser();
    if (data.user) {
        await identify(data.user);
        await load();
    }
}

/** On opening the page: a saved session goes straight to the live app. */
export async function restoreSession(): Promise<boolean> {
    if (!supabaseReady) return false;
    const {data} = await supabase.auth.getSession();
    if (!data.session) return false;
    await identify(data.session.user);
    if (nowhereToGo()) {
        await supabase.auth.signOut({scope: 'local'});
        return false;
    }
    loadBehind();
    return true;
}

/** Returns an error key, or null once signed in and loaded. */
export async function signIn(email: string, password: string): Promise<TextKey | null> {
    if (!supabaseReady) return 'signIn.unavailable';
    const {data, error} = await supabase.auth.signInWithPassword({email: email.trim(), password});
    if (error || !data.user) return 'signIn.wrong';
    await identify(data.user);
    const nowhere = nowhereToGo();
    if (nowhere) {
        await supabase.auth.signOut({scope: 'local'});
        return nowhere;
    }
    loadBehind();
    return null;
}

export async function signOut(): Promise<void> {
    await supabase.auth.signOut();
    // Signed out before the start page shows, so it isn't sent back home on the way to the reload.
    LIVE.on = false;
    location.hash = '#/';
    location.reload();
}

/** Where a signed-in person lands: their main role's home. */
export function homePath(): string {
    // The admin panel's address opens the panel; the app's never does.
    if (onAdminHost()) return LIVE.admin ? '/a/schools' : '/';
    if (PENDING.disabled.length && !LIVE.admin) return '/disabled';
    if ((PENDING.registration || PENDING.terms || PENDING.consent || PENDING.children) && !ROLES.director && !ROLES.teacher) return '/register';
    if (ROLES.director) return '/d/home';
    if (ROLES.teacher) return '/t/schedule';
    if (ROLES.guardian) return '/g/home';
    if (ROLES.student) return '/s/home';
    // An outside person keeping a función's door: only the door.
    if (ROLES.door) return '/x/door';
    if (LIVE.admin && !onAppHost()) return '/a/schools';
    return '/';
}
