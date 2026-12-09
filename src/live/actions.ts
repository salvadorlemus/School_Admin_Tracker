import {DEFAULT_ZONE, instant, localParts} from '../lib/zone';
import {supabase} from '../lib/supabase';
import {CLASSES, ENROLLMENTS, PRICES, SCHOOLS, SESSIONS, studentById, type PaymentMethod} from '../mock/data';
import {currentSchool} from '../state/school';
import {LIVE} from './state';
import {loadLive} from './load';

/**
 * The live app's writes. The screens change the in-memory data at once (as the prototype does), and
 * these send the change to the database, then reload what the person sees, so a refused change
 * comes back as it was. The database checks every rule again (a tampered screen can't skip them).
 */

/** The school's zone, for a time picked on its screens. */
const zoneOf = (school: string) => SCHOOLS[school]?.zone ?? DEFAULT_ZONE;
const at = (date: string, time: string) => instant(date, time, zoneOf(currentSchool()));

const listeners = new Set<(message: string) => void>();

/** The app shows a refused or failed change (the screens subscribe once). */
export function onLiveError(listener: (message: string) => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Shows a refused change the screens didn't wait for. */
export const liveProblem = (message: string) => listeners.forEach(listener => listener(message));

/** Sends one change; then everything is reloaded either way. */
export function send(change: () => PromiseLike<{ error: { message: string } | null }>): void {
    if (!LIVE.on) return;
    void (async () => {
        const {error} = await change();
        if (error) listeners.forEach(listener => listener(error.message));
        await loadLive().catch(reason => listeners.forEach(listener => listener(String(reason))));
    })();
}

/**
 * Sends one change and waits for the database's answer: the refusal's message, or null once it's
 * saved (everything reloads either way). For forms that keep what was typed until it's really saved,
 * so a refused or failed change never loses it. The prototype has nothing to wait for.
 */
export async function sendNow(change: () => PromiseLike<{
    error: { message: string } | null
}>): Promise<string | null> {
    if (!LIVE.on) return null;
    let problem: string | null;
    try {
        const {error} = await change();
        problem = error ? error.message : null;
    } catch (reason) {
        problem = String(reason);
    }
    await loadLive().catch(reason => listeners.forEach(listener => listener(String(reason))));
    return problem;
}

export const live = {
    /** New terms: the row names the file (the database numbers the version and notifies the students), then the PDF goes up. */
    publishTerms: (school: string, file: File, changes: string) => send(async () => {
        const id = crypto.randomUUID();
        const path = `${school}/terms/${id}.pdf`;
        const {error} = await supabase.from('terms').insert({id, school_id: school, file_path: path, changes: changes.trim() || null});
        if (error) return {error};
        const {error: fileError} = await supabase.storage.from('lyra').upload(path, file, {
            contentType: 'application/pdf',
            upsert: false
        });
        return {error: fileError};
    }),
    /** Confirming a registration fee's screenshot is the fee received: the database marks it in the same call. */
    decideProof: (id: string, confirmed: boolean, reason: string) =>
        send(() => supabase.rpc('decide_proof', {proof_id: id, confirmed, reason: reason || null})),
    cancelSession: (id: string) => send(() => supabase.rpc('cancel_session', {session_id: id})),
    setVacationDates: async (dates: string[], vacation: boolean): Promise<boolean> => {
        if (!LIVE.on) return true;
        try {
            const {error} = await supabase.rpc('set_vacation_dates', {
                requested_school: currentSchool(),
                vacation_dates: dates,
                is_vacation: vacation,
            });
            if (error) {
                liveProblem(error.message);
                await loadLive().catch(reason => liveProblem(String(reason)));
                return false;
            }
            await loadLive().catch(reason => liveProblem(String(reason)));
            return true;
        } catch (reason) {
            liveProblem(String(reason));
            await loadLive().catch(loadError => liveProblem(String(loadError)));
            return false;
        }
    },
    moveSession: (id: string, to: { date: string; start: string; end: string; room: string }) =>
        send(() => supabase.rpc('move_session', {
            session_id: id,
            new_start: at(to.date, to.start),
            new_end: at(to.date, to.end),
            new_room: to.room
        })),
    setSubstitute: (id: string, teacher: string | null) => send(() => supabase.rpc('set_substitute', {
        session_id: id,
        substitute: teacher
    })),
    changeTeacher: (classId: string, teacher: string, since: string) => {
        const from = SESSIONS.find(s => s.classId === classId && s.date >= since && s.status === 'scheduled');
        if (from) send(() => supabase.rpc('change_teacher', {class_id: classId, from_session: from.id, teacher}));
    },
    endClass: (classId: string, last: string) => {
        const session = [...SESSIONS].reverse().find(s => s.classId === classId && s.date <= last && s.status === 'scheduled');
        if (session) send(() => supabase.rpc('end_class', {class_id: classId, last_session: session.id}));
    },
    schedulePrice: (id: string, amount: number, from: string) => {
        const price = PRICES.find(p => p.id === id);
        if (!price) return;
        const school = price.school ?? currentSchool();
        const kind = price.kind;
        send(() => supabase.from('price').insert({
            school_id: school, kind, amount, starts_on: from,
            class_id: kind === 'monthly' ? id.replace(/^m-/, '') : null, offer_id: kind === 'package' ? id : null,
            attendants: kind === 'free' ? Number(price.label) || 1 : null,
        }));
    },
    /**
     * The person's notices, read once the popup shows them (a director's to-dos about a new enrollment
     * or a card change stay until they open the student's file).
     */
    markNoticesRead: () => supabase.from('notification').update({read_at: new Date().toISOString()})
        .is('read_at', null).not('kind', 'in', '(new_enrollment,card_changed)').then(() => undefined),
    /** A director opened a student's file: its new enrollments (and card changes, from its history) are seen. */
    markStudentSeen: (student: string, cardChanges: boolean) => send(() => supabase.from('notification').update({read_at: new Date().toISOString()})
        .is('read_at', null).eq('vars->>student_id', student).in('kind', cardChanges ? ['new_enrollment', 'card_changed'] : ['new_enrollment'])),
    /** A school's first price of a kind (a new school has none): the fee, per visit, a trial, or free hours for a number of attendants. */
    addPrice: (kind: 'fee' | 'visit' | 'trial' | 'free', amount: number, from: string, attendants?: number) =>
        send(() => supabase.from('price').insert({
            school_id: currentSchool(), kind, amount, starts_on: from, attendants: kind === 'free' ? attendants ?? 1 : null,
        })),
    setStudentStatus: (id: string, status: 'active' | 'inactive') => {
        const school = studentById(id).school ?? currentSchool();
        send(() => supabase.from('membership').update({status}).eq('school_id', school).eq('person_id', id).eq('role', 'student'));
    },
    addAttendance: (session: string, students: string[]) => send(() => supabase.rpc('add_attendance', {
        session_id: session,
        students
    })),
    markFeeDone: (student: string) => send(async () => {
        const {data} = await supabase.from('registration_fee').select('id').eq('student_id', student).eq('school_id', currentSchool()).is('done_at', null).limit(1);
        const fee = data?.[0] as { id: string } | undefined;
        return fee ? supabase.rpc('mark_fee_done', {fee_id: fee.id}) : {error: null};
    }),
    recordTeacherPayment: (teacher: string, period: string, amount: number, date: string, method: 'transfer' | 'cash', note?: string) =>
        send(() => supabase.rpc('record_teacher_payment', {
            school: currentSchool(),
            teacher,
            period_start: period,
            amount,
            paid_on: date,
            method,
            note: note ?? null
        })),
    answerTeacherPayment: (id: string, received: boolean, note?: string) =>
        send(() => supabase.rpc('answer_teacher_payment', {payment_id: id, received, note: note ?? null})),
    postNotice: (classId: string | undefined, body: string) =>
        send(() => supabase.from('announcement').insert({
            school_id: currentSchool(),
            class_id: classId ?? null,
            kind: 'note',
            body
        })),
    classSchool: (classId: string) => CLASSES.find(c => c.id === classId)?.school ?? currentSchool(),
};

// ---- Invitations (the database sends the email through the worker; whoever invites never sees the link) ----

export interface Invite {
    school: string;
    role: 'student' | 'guardian' | 'teacher';
    email: string;
    fullName: string;
    paymentDay?: 15 | 30;
    children?: string[];
}

/** Registers someone at the school and queues their invitation. Null when it went, the reason otherwise. */
export async function invitePerson(invite: Invite): Promise<string | null> {
    const {error} = await supabase.rpc('invite', {
        school: invite.school,
        role: invite.role,
        email: invite.email.trim(),
        full_name: invite.fullName.trim(),
        payment_day: invite.paymentDay ?? null,
        children: (invite.children ?? []).filter(name => name.trim()).map(name => ({
            full_name: name.trim(),
            payment_day: invite.paymentDay ?? 30
        })),
    });
    if (!error) await loadLive().catch(() => undefined);
    return error ? error.message : null;
}

/** Registers a minor with their own account: their invitation, and their guardian's consent link (or paper, with no guardian email). */
export async function inviteOwnAccount(school: string, minor: {
    email: string;
    fullName: string;
    paymentDay: 15 | 30
}, guardian: { name: string; email: string }): Promise<string | null> {
    const {error} = await supabase.rpc('invite_own_account', {
        school, email: minor.email.trim(), full_name: minor.fullName.trim(), payment_day: minor.paymentDay,
        guardian_name: guardian.name.trim(), guardian_email: guardian.email.trim() || null,
    });
    if (!error) await loadLive().catch(() => undefined);
    return error ? error.message : null;
}

/** Sends someone's invitation again (a new link; the old one stops working), found by their role and name at the school. */
export async function resendInvite(school: string, role: Invite['role'], fullName: string): Promise<string | null> {
    const {data: people} = await supabase.from('person').select('id').eq('full_name', fullName.trim());
    const ids = ((people ?? []) as { id: string }[]).map(p => p.id);
    const {data: member} = ids.length
        ? await supabase.from('membership').select('id').eq('school_id', school).eq('role', role).eq('status', 'invited').in('person_id', ids)
            .order('created_at', {ascending: false}).limit(1).maybeSingle()
        : {data: null};
    if (!member) return 'not found';
    const {error} = await supabase.rpc('resend_invitation', {membership: (member as { id: string }).id});
    return error ? error.message : null;
}

// ---- The school's setup ----

type Fields = {
    name: string;
    teacher: string;
    slots: { weekday: number; start: string; end: string; room: string }[];
    from: string;
    until: string;
    max?: number;
    inPackages: boolean;
    perVisit?: boolean;
    monthly?: { sessions: number; price: number };
    /** Taken by guardians for their children (the children's classes). */
    forKids?: boolean;
};
type Result = { error: { message: string } | null };
const ok: Result = {error: null};
const first = (...results: Result[]): Result => results.find(r => r.error) ?? ok;
const schoolToday = (school: string) => new Intl.DateTimeFormat('en-CA', {timeZone: zoneOf(school)}).format(new Date());

const slotRow = (school: string, classId: string, slot: Fields['slots'][number], firstDate: string, lastDate: string) => ({
    school_id: school, class_id: classId, weekday: slot.weekday, start_time: slot.start, end_time: slot.end,
    first_date: firstDate, last_date: lastDate, room_id: slot.room,
});

/** A class in the school's packages (all of them) or in none. */
async function setInPackages(school: string, classId: string, on: boolean): Promise<Result> {
    const {data} = await supabase.from('package_offer').select('id').eq('school_id', school).is('retired_at', null);
    const offers = ((data ?? []) as { id: string }[]).map(o => o.id);
    if (!offers.length) return ok;
    if (!on) return supabase.from('package_offer_class').delete().eq('class_id', classId).in('offer_id', offers);
    const {data: have} = await supabase.from('package_offer_class').select('offer_id').eq('class_id', classId);
    const missing = offers.filter(id => !((have ?? []) as { offer_id: string }[]).some(h => h.offer_id === id));
    return missing.length ? supabase.from('package_offer_class').insert(missing.map(offer_id => ({
        offer_id,
        class_id: classId
    }))) : ok;
}

/** A new weekly class: the class, its weekly slots (the database makes its sessions), its monthly price, its packages. */
export async function createClassLive(school: string, fields: Fields): Promise<string | null> {
    const id = crypto.randomUUID();
    const made = await supabase.from('class').insert({
        id,
        school_id: school,
        name: fields.name.trim(),
        teacher_id: fields.teacher || null,
        kind: 'weekly',
        max_students: fields.max ?? null,
        monthly_sessions: fields.monthly?.sessions ?? null,
        per_visit: fields.perVisit ?? !fields.monthly,
        for_kids: Boolean(fields.forKids),
    });
    if (made.error) return made.error.message;
    const result = first(
        await supabase.from('schedule').insert(fields.slots.map(slot => slotRow(school, id, slot, fields.from, fields.until))),
        fields.monthly ? await supabase.from('price').insert({
            school_id: school,
            kind: 'monthly',
            class_id: id,
            amount: fields.monthly.price,
            starts_on: schoolToday(school)
        }) : ok,
        fields.inPackages ? await setInPackages(school, id, true) : ok,
    );
    await loadLive().catch(() => undefined);
    return result.error?.message ?? null;
}

/** New free hours: the class (a teacher, or none yet; the maximum of attendants) and its one session, set by hand. */
export async function createFreeLive(school: string, fields: { name: string; teacher: string; max: number; forKids: boolean },
                                     date: string, start: string, end: string, room: string): Promise<string | null> {
    const id = crypto.randomUUID();
    const made = await supabase.from('class').insert({
        id, school_id: school, name: fields.name.trim(), teacher_id: fields.teacher || null, kind: 'free',
        max_students: fields.max, for_kids: fields.forKids, per_visit: true,
    });
    if (made.error) return made.error.message;
    const zone = zoneOf(school);
    const session = await supabase.rpc('add_free_session', {
        class_id: id, starts: instant(date, start, zone), ends: instant(date, end, zone), room,
    });
    await loadLive().catch(() => undefined);
    return session.error?.message ?? null;
}

/**
 * Editing a weekly class from one of its sessions on (`since`): the sessions before it never change.
 * One call (`edit_class`), so the details, teacher, slots, monthly price and packages are saved
 * together or not at all; the database decides which slots end and which start.
 */
export async function editClassLive(classId: string, before: Fields, fields: Fields, since: string): Promise<string | null> {
    const {error} = await supabase.rpc('edit_class', {
        edited: classId,
        since,
        fields: {
            name: fields.name.trim(),
            max: fields.max ?? null,
            monthly_sessions: fields.monthly?.sessions ?? null,
            per_visit: fields.perVisit ?? !fields.monthly,
            for_kids: Boolean(fields.forKids),
            // A teacher is given (or changed) from that day on, never taken away here.
            teacher: fields.teacher || null,
            slots: fields.slots,
            until: fields.until,
            monthly_price: fields.monthly?.price ?? null,
            // Packages only when this edit changes them: a class in some of them keeps those otherwise.
            ...(fields.inPackages !== before.inPackages ? {in_packages: fields.inPackages} : {}),
        },
    });
    await loadLive().catch(() => undefined);
    return error?.message ?? null;
}

export const setup = {
    savePaymentMethods: (methods: PaymentMethod[]) => send(async () => {
        const payload = methods.map((method, index) => ({
            key: method.key,
            label: method.label,
            enabled: method.enabled,
            sort_order: index + 1,
        }));
        const result = await supabase.rpc('set_school_payment_methods', {
            requested_school: currentSchool(),
            methods: payload,
        });
        if (!result.error) await loadLive().catch(() => undefined);
        return result;
    }),
    saveRoom: (id: string | undefined, fields: {
        name: string;
        classesAtOnce?: number;
        students?: number
    }) => send(() => {
        const row = {
            name: fields.name,
            classes_at_once: fields.classesAtOnce ?? null,
            max_students: fields.students ?? null
        };
        return id ? supabase.from('room').update(row).eq('id', id) : supabase.from('room').insert({
            ...row,
            school_id: currentSchool()
        });
    }),
    archiveRoom: (id: string) => send(() => supabase.from('room').update({archived_at: new Date().toISOString()}).eq('id', id)),
    /**
     * A presentation and the slots given (the others stay as they are); new rows keep the ids the
     * screen gave them, so a new slot's performers can follow it in the same change.
     */
    saveShowcase: (school: string, id: string, fields: { name: string },
                   slots: {
                       id: string;
                       date: string;
                       start: string;
                       end: string;
                       place: string;
                       seats?: number;
                       theme?: string
                   }[],
                   lineUp?: {
                       slot: string;
                       performers: { id: string; student: string; piece?: string; evaluators?: string[] }[]
                   }) => sendNow(async () => {
        const saved = await supabase.rpc('save_showcase', {
            requested_school: school, showcase_id: id, name: fields.name,
            slots: slots.map(item => ({
                id: item.id,
                day: item.date,
                start: item.start,
                end: item.end,
                place: item.place,
                seats: item.seats ?? null,
                theme: item.theme ?? null,
            })),
        });
        if (saved.error || !lineUp) return saved;
        return supabase.rpc('save_showcase_performers', {
            slot: lineUp.slot,
            performers: lineUp.performers.map(item => ({
                id: item.id,
                student_id: item.student,
                piece: item.piece ?? null,
                evaluator_ids: item.evaluators ?? []
            })),
        });
    }),
    /** A bloque's line-up alone (a teacher's: only their own students' solos change; the rest go back as they were). */
    saveShowcasePerformers: (slot: string, performers: { id: string; student: string; piece?: string; evaluators?: string[] }[]) =>
        sendNow(() => supabase.rpc('save_showcase_performers', {
            slot,
            performers: performers.map(item => ({id: item.id, student_id: item.student, piece: item.piece ?? null, evaluator_ids: item.evaluators ?? []})),
        })),
    pinShowcase: (id: string, body: string) => sendNow(() => supabase.rpc('pin_showcase', {
        showcase_id: id,
        body: body.trim() || null
    })),
    deleteShowcase: (id: string) => sendNow(() => supabase.rpc('delete_showcase', {showcase_id: id})),
    removeShowcaseSlot: (slot: string) => sendNow(() => supabase.rpc('remove_showcase_slot', {slot})),
    setTicketPrices: (showcase: string, price: number, presale?: { price: number; until: string }) =>
        sendNow(() => supabase.rpc('set_ticket_prices', {
            showcase_id: showcase,
            price,
            presale_price: presale?.price ?? null,
            presale_until: presale?.until ?? null
        })),
    buyTickets: async (slot: string, student: string, quantity: number): Promise<{ id?: string; problem?: string }> => {
        if (!LIVE.on) return {};
        let id: string | undefined;
        const problem = await sendNow(async () => {
            const answer = await supabase.rpc('buy_tickets', {slot, student, quantity});
            id = answer.data ? String(answer.data) : undefined;
            return answer;
        });
        return problem ? {problem} : {id};
    },
    inviteDoor: (showcase: string, email: string, name: string) =>
        sendNow(() => supabase.rpc('invite_door', {showcase, email: email.trim(), full_name: name.trim()})),
    endDoor: (membership: string) => sendNow(() => supabase.rpc('end_door', {membership})),
    sellTickets: async (slot: string, quantity: number, method: string, buyerName: string): Promise<{
        id?: string;
        problem?: string
    }> => {
        if (!LIVE.on) return {};
        let id: string | undefined;
        const problem = await sendNow(async () => {
            const answer = await supabase.rpc('sell_tickets', {
                slot,
                quantity,
                method,
                buyer_name: buyerName.trim() || null
            });
            id = answer.data ? String(answer.data) : undefined;
            return answer;
        });
        return problem ? {problem} : {id};
    },
    /** At the door: answers what happened (the reload after it shows the ticket used). */
    redeemTicket: async (slot: string, code: string) => {
        let outcome: Record<string, unknown> = {};
        const problem = await sendNow(async () => {
            const answer = await supabase.rpc('redeem_ticket', {slot, code});
            outcome = (answer.data ?? {}) as Record<string, unknown>;
            return answer;
        });
        if (problem) return {problem};
        return {
            result: String(outcome.result) as 'ok' | 'used' | 'other_block' | 'unknown',
            ticketId: outcome.ticket_id ? String(outcome.ticket_id) : undefined,
            orderId: outcome.order_id ? String(outcome.order_id) : undefined,
            left: outcome.left === undefined ? undefined : Number(outcome.left),
            usedAt: outcome.used_at ? (({
                                            date,
                                            time
                                        }) => `${date}T${time}`)(localParts(String(outcome.used_at), zoneOf(currentSchool()))) : undefined,
            slotId: outcome.slot_id ? String(outcome.slot_id) : undefined,
            late: outcome.late === true,
            fee: outcome.fee === null || outcome.fee === undefined ? undefined : Number(outcome.fee),
        };
    },
    lateEntry: (slot: string, ticket: string, method: string) => sendNow(() => supabase.rpc('late_entry', {
        slot,
        ticket_id: ticket,
        method
    })),
    setLateFee: (showcase: string, fee: number | undefined) => sendNow(() => supabase.rpc('set_late_fee', {
        showcase_id: showcase,
        fee: fee ?? null
    })),
    redeemOrder: async (slot: string, order: string): Promise<number | { problem: string }> => {
        let n = 0;
        const problem = await sendNow(async () => {
            const answer = await supabase.rpc('redeem_order', {slot, order_id: order});
            n = Number(answer.data ?? 0);
            return answer;
        });
        return problem ? {problem} : n;
    },
    evaluatePerformance: (performer: string, scores: Record<string, number>, feedback: string) =>
        sendNow(() => supabase.rpc('evaluate_performance', {performer, scores, feedback: feedback.trim() || null})),
    hideFeedback: (evaluation: string, hidden: boolean) => sendNow(() => supabase.rpc('hide_feedback', {
        evaluation,
        hidden
    })),
    saveEvaluationCriteria: (school: string, criteria: { id?: string; name?: string }[]) =>
        sendNow(() => supabase.rpc('save_evaluation_criteria', {requested_school: school, criteria})),
    confirmAdult: (school: string, student: string) => sendNow(() => supabase.rpc('confirm_adult', {school, student})),
    setOwnAccountAge: (school: string, age: number) => sendNow(() => supabase.rpc('set_own_account_age', {
        school,
        age
    })),
    resendConsent: (school: string, student: string, name: string, email: string) =>
        sendNow(() => supabase.rpc('resend_consent', {
            school,
            student,
            guardian_name: name.trim(),
            guardian_email: email.trim()
        })),
    giveOwnAccount: async (school: string, student: string, email: string): Promise<string | null> => {
        if (!LIVE.on) return null;
        const {data} = await supabase.from('membership').select('id').eq('school_id', school).eq('person_id', student).eq('role', 'student').maybeSingle();
        const membership = (data as { id: string } | null)?.id;
        if (!membership) return 'not found';
        return sendNow(() => supabase.rpc('give_own_account', {membership, email: email.trim()}));
    },
    /** A paper consent, with the signed form's photo uploaded to the path the database gives. */
    recordPaperConsent: async (school: string, student: string, name: string, leavesAlone: boolean, photo: Blob | null): Promise<string | null> => {
        if (!LIVE.on) return null;
        const {data, error} = await supabase.rpc('record_paper_consent', {
            school,
            student,
            guardian_name: name.trim(),
            leaves_alone: leavesAlone,
            with_photo: Boolean(photo)
        });
        if (error) return error.message;
        if (photo && data) {
            const {error: uploadError} = await supabase.storage.from('lyra').upload(String(data), photo, {contentType: 'image/jpeg'});
            if (uploadError) return uploadError.message;
        }
        await loadLive().catch(() => undefined);
        return null;
    },
    rateTeacher: (showcase: string, student: string, teacher: string, scores: Record<string, number>) =>
        sendNow(() => supabase.rpc('rate_teacher', {showcase, student, teacher, scores})),
    moveShowcasePerformer: (performer: string, toSlot: string, piece?: string, evaluators?: string[]) =>
        sendNow(() => supabase.rpc('move_showcase_performer', {
            performer,
            to_slot: toSlot,
            piece: piece ?? null,
            evaluator_ids: evaluators ?? null
        })),
    removeShowcaseStudent: (showcase: string, student: string) => sendNow(() => supabase.rpc('remove_showcase_student', {
        showcase_id: showcase,
        student
    })),
    /** A student's level at a school (their teachers or a director); null clears it. */
    setStudentLevel: (school: string, student: string, level: string | null) =>
        sendNow(() => supabase.rpc('set_student_level', {requested_school: school, student, level})),
    /** Tells every active teacher the función is ready for them to add their students. */
    notifyShowcaseTeachers: (showcase: string) => sendNow(() => supabase.rpc('notify_showcase_teachers', {showcase_id: showcase})),
    /** A package: its name, sessions a week and classes; a new one also gets its price. */
    savePackage: (fields: {
        label: string;
        perWeek: number;
        classes: string[]
    }, id?: string, amount?: number) => send(async () => {
        const school = currentSchool();
        const offer = id ?? crypto.randomUUID();
        const saved = id
            ? await supabase.from('package_offer').update({name: fields.label, per_week: fields.perWeek}).eq('id', id)
            : await supabase.from('package_offer').insert({
                id: offer,
                school_id: school,
                name: fields.label,
                per_week: fields.perWeek
            });
        if (saved.error) return saved;
        const {data} = await supabase.from('package_offer_class').select('class_id').eq('offer_id', offer);
        const had = ((data ?? []) as { class_id: string }[]).map(c => c.class_id);
        const gone = had.filter(c => !fields.classes.includes(c));
        const added = fields.classes.filter(c => !had.includes(c));
        return first(
            gone.length ? await supabase.from('package_offer_class').delete().eq('offer_id', offer).in('class_id', gone) : ok,
            added.length ? await supabase.from('package_offer_class').insert(added.map(class_id => ({
                offer_id: offer,
                class_id
            }))) : ok,
            !id ? await supabase.from('price').insert({
                school_id: school,
                kind: 'package',
                offer_id: offer,
                amount: amount ?? 0,
                starts_on: schoolToday(school)
            }) : ok,
        );
    }),
    /** One nobody holds is deleted; one in use stops being offered (whoever has it keeps it). */
    removePackage: (id: string, inUse: boolean) => send(() => inUse
        ? supabase.from('package_offer').update({retired_at: new Date().toISOString()}).eq('id', id)
        : supabase.from('package_offer').delete().eq('id', id)),
    offerPackageAgain: (id: string) => send(() => supabase.from('package_offer').update({retired_at: null}).eq('id', id)),
    savePayRule: (school: string, rule: {
        days: 'half' | 'month';
        scheme: 'perSession' | 'percent' | 'tiers';
        perSession: Record<string, number>;
        defaultPerSession: number;
        percent: number;
        totalpassValue: number;
        tiers: { from: number; to?: number; amount: number }[];
        emptyPay: number;
        trialPay?: number;
    }) => send(() => supabase.rpc('save_pay_rule', {
        school,
        days: rule.days,
        scheme: rule.scheme === 'perSession' ? 'per_session' : rule.scheme,
        default_per_session: rule.defaultPerSession,
        percent: rule.percent,
        pass_value: rule.totalpassValue,
        empty_pay: rule.emptyPay,
        rates: Object.entries(rule.perSession).map(([teacher_id, amount]) => ({teacher_id, amount})),
        tiers: rule.scheme === 'tiers' ? rule.tiers.map(x => ({from: x.from, to: x.to ?? null, amount: x.amount})) : [],
        trial_pay: rule.trialPay ?? 0,
    })),
    /**
     * Ends an enrollment or a package (found by its id, its class or package, or the class's name): a director ends it on
     * the day given; a student leaving stays until the end of the month paid, which the database works out.
     */
    endEnrollment: (student: string, what: string, until: string, byStudent = false) => {
        const found = ENROLLMENTS.find(e => e.student === student && (e.id === what || e.classId === what || e.packageId === what
            || CLASSES.find(c => c.id === e.classId)?.name === what));
        if (!found) return;
        const ids = found.how === 'package' ? {enrollment_id: null, package_id: found.id} : {
            enrollment_id: found.id,
            package_id: null
        };
        send(() => byStudent ? supabase.rpc('leave', ids) : supabase.rpc('end_enrollment', {...ids, last_day: until}));
    },
    deactivateTeacher: (id: string) => send(() => supabase.from('membership').update({status: 'inactive'})
        .eq('school_id', currentSchool()).eq('person_id', id).eq('role', 'teacher')),
};
