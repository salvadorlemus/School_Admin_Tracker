import {supabase} from '../lib/supabase';
import {rows, type Row} from './query';
import {LIVE} from './state';
import {
    CLASSES,
    ENROLLMENTS,
    PROOFS,
    SCHOOLS,
    SESSIONS,
    studentsHere,
    TEACHERS,
    teacherSchools,
    type SchoolId
} from '../mock/data';
import {SHOWCASES} from '../mock/showcases';
import {TICKET_ORDERS} from '../mock/tickets';

/**
 * A director's export of their school's data (one JSON file): only that school's rows, never a
 * person's other schools. Health conditions and photos go in only when asked for (after their own
 * confirmation on the screen). Each export is logged by the database before the file is made.
 */

/** What goes in the file: each part can be left out. */
export interface ExportParts {
    people: boolean;
    classes: boolean;
    payments: boolean;
    /** Health conditions and photos (sensitive data). */
    health: boolean;
}

const bySchool = (table: string, school: string, select = '*') => rows(table, select, q => q.eq('school_id', school));

/** A file in the private bucket, as a data URL (photos, when health data and photos are included). */
async function embedded(path: unknown): Promise<string | null> {
    if (typeof path !== 'string' || !path) return null;
    const {data} = await supabase.storage.from('lyra').download(path);
    if (!data) return null;
    return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(data);
    });
}

/** The school's data from the database, part by part. */
async function liveData(school: string, parts: ExportParts): Promise<Record<string, unknown>> {
    const [schoolRow] = await rows('school', 'id, name, time_zone, fee_months, own_account_age', q => q.eq('id', school));
    const memberships = await bySchool('membership', school, 'person_id, role, status, minor, own_account, leaves_alone, payment_day, created_at');
    const ids = [...new Set(memberships.map(m => String(m.person_id)))];
    const out: Record<string, unknown> = {school: schoolRow ?? null, memberships};
    if (parts.people) {
        const people = ids.length ? await rows('person', 'id, full_name, phone', q => q.in('id', ids)) : [];
        const cards = await bySchool('student_card', school);
        const cardIds = cards.map(card => String(card.id));
        const contacts = cardIds.length ? await rows('emergency_contact', 'card_id, name, relation, phone', q => q.in('card_id', cardIds)) : [];
        const family = await bySchool('family_person', school);
        out.people = people;
        out.studentCards = await Promise.all(cards.map(async (card: Row) => {
            const {health_notes: health, photo_path: photo, ...rest} = card;
            return parts.health ? {...rest, health_notes: health, photo: await embedded(photo)} : rest;
        }));
        out.emergencyContacts = contacts;
        out.familyPeople = await Promise.all(family.map(async (person: Row) => {
            const {photo_path: photo, ...rest} = person;
            return parts.health ? {...rest, photo: await embedded(photo)} : rest;
        }));
        out.guardianLinks = await bySchool('guardian_link', school);
        out.guardianConsents = await bySchool('guardian_consent', school, 'student_id, guardian_name, guardian_email, method, terms_id, leaves_alone, consented_at, created_at');
        out.terms = await bySchool('terms', school, 'id, version, uploaded_at');
        out.termsAcceptances = await bySchool('terms_acceptance', school);
    }
    if (parts.classes) {
        out.rooms = await bySchool('room', school);
        out.classes = await bySchool('class', school);
        out.schedules = await bySchool('schedule', school);
        out.sessions = await bySchool('session', school);
        out.enrollments = await bySchool('enrollment', school);
        out.packages = await bySchool('student_package', school);
        out.bookings = await bySchool('booking', school);
        out.attendance = await bySchool('attendance', school);
        out.announcements = await bySchool('announcement', school);
        out.showcases = await bySchool('showcase', school);
        out.showcaseSlots = await bySchool('showcase_slot', school);
        out.showcasePerformers = await bySchool('showcase_performer', school);
        out.evaluationCriteria = await bySchool('evaluation_criterion', school);
        out.performanceEvaluations = await bySchool('performance_evaluation', school);
    }
    if (parts.payments) {
        out.prices = await bySchool('price', school);
        // The screenshots' details, never the images.
        out.paymentProofs = (await bySchool('payment_proof', school)).map(({file_path: _file, ...rest}: Row) => rest);
        out.registrationFees = await bySchool('registration_fee', school);
        out.ticketOrders = await bySchool('ticket_order', school);
        out.tickets = await bySchool('ticket', school, 'id, order_id, slot_id, code, number, used_at');
        out.teacherPayRules = await bySchool('teacher_pay_rule', school);
        out.teacherPayments = (await bySchool('teacher_payment', school)).map(({
                                                                                   receipt_path: _receipt,
                                                                                   ...rest
                                                                               }: Row) => rest);
    }
    return out;
}

/** The prototype's data for the school, in the same parts (nothing is logged or sent). */
function sampleData(school: SchoolId, parts: ExportParts): Record<string, unknown> {
    const students = studentsHere();
    const classes = CLASSES.filter(item => (item.school ?? 'colibri') === school);
    const ids = new Set(classes.map(item => item.id));
    return {
        school: {id: school, name: SCHOOLS[school]?.name},
        ...(parts.people ? {
            students: students.map(({health, photo, ...rest}) => (parts.health ? {...rest, health, photo} : rest)),
            teachers: TEACHERS.filter(teacher => teacherSchools(teacher).includes(school)).map(({
                                                                                                    health,
                                                                                                    ...rest
                                                                                                }) => (parts.health ? {
                ...rest,
                health
            } : rest)),
        } : {}),
        ...(parts.classes ? {
            classes,
            sessions: SESSIONS.filter(session => ids.has(session.classId)),
            enrollments: ENROLLMENTS.filter(row => students.some(s => s.id === row.student)),
            showcases: SHOWCASES.filter(item => item.school === school)
        } : {}),
        ...(parts.payments ? {
            paymentProofs: PROOFS.filter(proof => proof.school === school),
            ticketOrders: TICKET_ORDERS.filter(order => order.school === school)
        } : {}),
    };
}

/** Logs the export, builds the file and hands it to the browser to save. Null when it went, the reason otherwise. */
export async function exportSchool(school: string, parts: ExportParts): Promise<string | null> {
    if (LIVE.on) {
        const {error} = await supabase.rpc('log_export', {school, with_health: parts.health});
        if (error) return error.message;
    }
    try {
        const data = LIVE.on ? await liveData(school, parts) : sampleData(school, parts);
        const file = new Blob([JSON.stringify({
            exportedAt: new Date().toISOString(),
            parts, ...data
        }, null, 2)], {type: 'application/json'});
        const link = document.createElement('a');
        link.href = URL.createObjectURL(file);
        link.download = `lyra-${(SCHOOLS[school]?.name ?? school).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
        return null;
    } catch (reason) {
        return String(reason);
    }
}
