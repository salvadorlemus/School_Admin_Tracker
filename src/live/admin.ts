import {supabase} from '../lib/supabase';
import {
    ADMIN_LOG,
    APP_ERRORS,
    APP_USAGE,
    BILLING_PAYMENTS,
    DETAILS,
    SCHOOL_ROWS,
    type AdminLogRow,
    type BillingPayment,
    type ErrorRow,
    type SchoolRow
} from '../mock/admin';
import {SCHOOL_LOGOS} from '../mock/data';
import {fileUrl, uploadPhoto} from './files';
import {rows, num, str} from './query';

// The admin panel on the real data: schools with their counts (never their records), billing and
// the log. Writes go through the admin RPCs, which log each action.

const ZONES: Record<string, string> = {mx: 'America/Mexico_City', tj: 'America/Tijuana', cun: 'America/Cancun'};
export const zoneKey = (zone: string) => Object.entries(ZONES).find(([, value]) => value === zone)?.[0] ?? 'mx';

/** Where a school's fee stands, as the database works it out (the same status its directors see). */
function standing(row: Record<string, unknown> | undefined): { billing: SchoolRow['billing']; due?: SchoolRow['due'] } {
    const billing = row?.billing === 'late' || row?.billing === 'soon' ? row.billing : 'ok';
    return billing === 'ok' ? {billing} : {billing, due: {month: str(row?.due_month), on: str(row?.due_on)}};
}

export async function loadAdmin(): Promise<void> {
    const [schools, billing, members, people, payments, log, usage, emails, appUsage, status, errors] = await Promise.all([
        rows('school'), rows('school_billing'), rows('membership', 'school_id, person_id, role, status', q => q.eq('role', 'director')),
        rows('person', 'id, full_name, phone'), rows('billing_payment', '*', q => q.order('paid_on', {ascending: false})),
        rows('admin_log', '*', q => q.order('created_at', {ascending: false}).limit(200)),
        supabase.rpc('admin_usage').then(({data}) => (data ?? []) as Record<string, unknown>[]),
        supabase.rpc('admin_director_emails').then(({data}) => (data ?? []) as { school_id: string; person_id: string; email: string }[]),
        supabase.rpc('app_usage_summary').then(({data}) => (data ?? []) as Record<string, unknown>[]),
        supabase.rpc('admin_billing_status').then(({data}) => (data ?? []) as Record<string, unknown>[]),
        supabase.rpc('app_error_summary', {days: 7}).then(({data}) => (data ?? []) as Record<string, unknown>[]),
    ]);
    APP_ERRORS.splice(0, APP_ERRORS.length, ...errors.map((row): ErrorRow => ({
        kind: str(row.kind) as ErrorRow['kind'],
        path: str(row.path),
        message: str(row.message),
        version: str(row.app_version),
        times: num(row.times),
        sessions: num(row.sessions),
        lastSeen: str(row.last_seen),
        stack: row.stack ? str(row.stack) : undefined,
    })));
    APP_USAGE.splice(0, APP_USAGE.length, ...appUsage.map(row => ({school: str(row.school_id), event: str(row.event_name), count: num(row.event_count)})));
    const person = new Map(people.map(p => [str(p.id), p]));
    SCHOOL_ROWS.splice(0, SCHOOL_ROWS.length, ...schools.map((s): SchoolRow => {
        const id = str(s.id);
        const bill = billing.find(b => b.school_id === id);
        const used = usage.find(u => u.school_id === id);
        const fee = num(bill?.monthly_fee);
        DETAILS[id] = {
            tz: zoneKey(str(s.time_zone)), billingDay: num(bill?.billing_day) || 1, trialEnd: str(bill?.trial_ends),
            tax: str(bill?.tax_details), notes: str(bill?.notes),
        };
        if (s.logo_path) void fileUrl(str(s.logo_path)).then(url => url && SCHOOL_LOGOS.set(id, url));
        return {
            id, name: str(s.name), enabled: Boolean(s.enabled), fee,
            ...standing(status.find(b => b.school_id === id)),
            students: num(used?.students), teachers: num(used?.teachers), classes: num(used?.classes),
            checkins: num(used?.check_ins), active: num(used?.active_people),
            storage: num(used?.storage_bytes) / 1e9,
            lastActivity: str(used?.last_activity).slice(0, 10) || str(s.created_at).slice(0, 10),
            directors: members.filter(m => m.school_id === id && m.status !== 'inactive').map(m => ({
                name: str(person.get(str(m.person_id))?.full_name),
                phone: str(person.get(str(m.person_id))?.phone),
                email: emails.find(e => e.school_id === id && e.person_id === m.person_id)?.email ?? '',
            })),
        };
    }).sort((a, b) => a.name.localeCompare(b.name)));
    BILLING_PAYMENTS.splice(0, BILLING_PAYMENTS.length, ...payments.map((p): BillingPayment => ({
        id: str(p.id),
        school: str(p.school_name),
        amount: num(p.amount),
        month: str(p.month),
        paidOn: str(p.paid_on),
        method: str(p.method),
    })));
    ADMIN_LOG.splice(0, ADMIN_LOG.length, ...log.map((l): AdminLogRow => ({
        id: str(l.id),
        action: str(l.action),
        school: str(l.school_name),
        details: (l.details ?? {}) as Record<string, unknown>,
        at: str(l.created_at),
    })));
}

type Problem = string | null;
const done = async (result: PromiseLike<{ error: { message: string } | null }>): Promise<Problem> => {
    const {error} = await result;
    if (!error) await loadAdmin().catch(() => undefined);
    return error ? error.message : null;
};

export const adminLive = {
    createSchool: (fields: {
        name: string;
        director: string;
        email: string;
        zone: string;
        fee: number;
        billingDay: number;
        trialEnd: string;
        tax: string;
        notes: string
    }) =>
        // The school, its first director's invitation and its billing details in one call.
        done(supabase.rpc('admin_create_school_with_billing', {
            name: fields.name,
            director_name: fields.director,
            director_email: fields.email,
            time_zone: ZONES[fields.zone] ?? ZONES.mx,
            monthly_fee: fields.fee,
            billing: {billing_day: fields.billingDay, trial_ends: fields.trialEnd || null, tax_details: fields.tax || null, notes: fields.notes || null},
        })),
    setEnabled: (school: string, enabled: boolean) => done(supabase.rpc('admin_set_enabled', {school, enabled})),
    deleteSchool: (school: string, typed: string) => done(supabase.rpc('admin_delete_school', {
        school,
        typed_name: typed
    })),
    saveDetails: (school: string, fields: {
        name: string;
        zone: string;
        fee: number;
        billingDay: number;
        trialEnd: string;
        tax: string;
        notes: string
    }) =>
        // Its name, time zone and billing details in one call.
        done(supabase.rpc('admin_save_school', {
            school,
            name: fields.name,
            time_zone: ZONES[fields.zone] ?? ZONES.mx,
            billing: {
                monthly_fee: fields.fee,
                billing_day: fields.billingDay,
                trial_ends: fields.trialEnd || null,
                tax_details: fields.tax || null,
                notes: fields.notes || null
            },
        })),
    /** The school's logo: the new file goes up first, then the school points at it (only the admin uploads logos). */
    saveLogo: (school: string, file: File) => done((async () => {
        const photo = await uploadPhoto(`${school}/logo`, file);
        if ('error' in photo) return {error: {message: photo.error}};
        return supabase.from('school').update({logo_path: photo.path}).eq('id', school);
    })()),
    recordPayment: (school: string, amount: number, month: string, paidOn: string, method: string, paidBy: string) =>
        done(supabase.rpc('admin_record_payment', {
            school,
            amount,
            month,
            paid_on: paidOn,
            method,
            paid_by: paidBy || null
        })),
    inviteDirector: (school: string, name: string, email: string) => done(supabase.rpc('admin_invite_director', {school, full_name: name, email})),
    /** Sends the director's invitation again (a new link; the old one stops working). */
    resendDirector: (schoolName: string) => done((async () => {
        const school = SCHOOL_ROWS.find(row => row.name === schoolName);
        const {data} = await supabase.from('membership').select('id').eq('school_id', school?.id ?? '').eq('role', 'director').eq('status', 'invited')
            .order('created_at', {ascending: false}).limit(1).maybeSingle();
        if (!data) return {error: {message: 'not found'}};
        return supabase.rpc('resend_invitation', {membership: (data as { id: string }).id});
    })()),
};
