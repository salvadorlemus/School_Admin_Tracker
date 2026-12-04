import {attendanceOf, BOARD, classById, classStudents, CLASSES, NOW, PERSONAL, SESSIONS, setShowcaseDays, studentById, studentsHere, TODAY, type SchoolId} from './data';
import {addDays} from '../lib/format';
import {perRender} from '../lib/frameCache';
import {currentSchool} from '../state/school';
import {setup} from '../live/actions';
import {LIVE} from '../live/state';
import type {TextKey} from '../lib/texts';

/**
 * Functions (showcases, "la función"): the weekend where students show the period's work. A function
 * has blocks (slots), each with its own day, times, place, seats and theme, and its own line-up of
 * solos: a student can be in several blocks, or perform more than once in one. Who evaluates a performer comes from attendance: the teachers who
 * gave a session they came to in the 90 days before; a new student with none has theirs picked.
 * The prototype's: Helios's year-end presentation (eight slots, Friday and Saturday) and Colibrí's
 * winter one, where Sofía and the guardian's children perform. Directors' changes apply here until
 * the page reloads, and pinning posts on the board as the database does.
 */

export interface Performer {
    /** Each solo's own id: one student can perform more than once. */
    id: string;
    student: string;
    /** The act, as the director names it (an apparatus, a song). */
    piece?: string;
    /** Teachers the director picked: a new student has no attendance to take them from. */
    evaluators?: string[];
}

export interface ShowcaseSlot {
    id: string;
    date: string;
    start: string;
    end: string;
    place: string;
    /** The seats there: selling past them only warns. */
    seats?: number;
    /** The block's own theme (the children's block has its own too). */
    theme?: string;
    performers: Performer[];
}

export interface Showcase {
    id: string;
    school: SchoolId;
    name: string;
    slots: ShowcaseSlot[];
    /** One ticket price for the whole función (none: tickets aren't on sale yet). */
    ticketPrice?: number;
    /** A presale price, up to its last day. */
    presalePrice?: number;
    presaleUntil?: string;
    /** The fee for coming in to a later bloque once one's own is over (none: nobody comes in late). */
    lateFee?: number;
    /** When a director last told the teachers it's ready for their students. */
    teachersNotified?: string;
}

const slot = (id: string, date: string, start: string, end: string, place: string, seats: number | undefined, theme: string,
              performers: [string, string?, string[]?][]): ShowcaseSlot => ({
    id, date, start, end, place, seats, theme,
    performers: performers.map(([student, piece, evaluators], index) => ({id: `${id}-p${index + 1}`, student, piece, evaluators})),
});

const FORO = 'Foro Cultural Coyoacán';
const SALA = 'Sala Helios';

export const SHOWCASES: Showcase[] = [
    {
        id: 'sc-helios', school: 'helios', name: 'Función de fin de año', ticketPrice: 250, presalePrice: 200, presaleUntil: '2026-12-05', lateFee: 80,
        slots: [
            slot('hs-1', '2026-12-11', '16:00', '17:15', FORO, 120, 'Agua: vestuario azul, música del mar', [['h-andrea', 'Telas'], ['h-valeria', 'Aro'], ['h-ximena', 'Telas']]),
            slot('hs-2', '2026-12-11', '17:30', '18:45', FORO, 120, 'Aire: telas blancas y vuelo', [['h-fernanda', 'Trapecio'], ['h-itzel', 'Telas'], ['h-carla', 'Aro', ['dafne']]]),
            slot('hs-3', '2026-12-11', '19:00', '20:15', FORO, 120, 'Fuego: rojo y naranja, ritmo rápido', [['h-daniela', 'Hamaca'], ['h-carolina', 'Telas'], ['h-paola', 'Aro']]),
            slot('hs-4', '2026-12-11', '20:30', '21:45', FORO, 120, 'Tierra: tonos ocre, movimientos lentos', [['h-natalia', 'Trapecio'], ['h-regina', 'Telas']]),
            slot('hs-5', '2026-12-12', '11:00', '12:15', SALA, 60, 'Infantil: el circo de los animales', [['h-mariana', 'Aro'], ['h-alejandra', 'Telas'], ['h-sofia', 'Hamaca']]),
            slot('hs-6', '2026-12-12', '12:30', '13:45', SALA, 60, 'Luna: plateado, música lenta', [['h-lucia', 'Telas'], ['h-brenda', 'Aro']]),
            slot('hs-7', '2026-12-12', '16:00', '17:15', SALA, 60, 'Sol: dorado y amarillo', [['h-karla', 'Trapecio'], ['h-diana', 'Telas'], ['h-montserrat', 'Aro']]),
            slot('hs-8', '2026-12-12', '17:30', '18:45', SALA, 60, 'Estrellas: el cierre, todos de negro', [['h-renata', 'Telas'], ['h-jessica', 'Aro'], ['h-andrea', 'Aro']]),
        ],
    },
    {
        id: 'sc-colibri', school: 'colibri', name: 'Función de invierno', ticketPrice: 150, presalePrice: 120, presaleUntil: '2026-12-08',
        // Colibrí's sample has no attendance history: its performers' evaluators were picked.
        slots: [
            slot('cs-1', '2026-12-12', '12:00', '13:30', 'Sala aérea 1', 80, 'Infantil: cuentos de invierno', [['mateo', 'Aro', ['lucia']], ['valentina', 'Telas', ['lucia']], ['emilio', 'Telas', ['mariana']]]),
            slot('cs-2', '2026-12-12', '17:00', '18:30', 'Sala aérea 1', 80, 'Nieve: blanco y azul', [['sofia', 'Telas', ['mariana']], ['regina', 'Trapecio', ['ana']], ['andres', 'Aro', ['mariana']]]),
        ],
    },
    // Two that already happened: Colibrí's last Saturday (its students are still rating their teachers)
    // and Helios's two weeks ago (rating closed: its teachers and directors see the results).
    {
        id: 'sc-colibri-otono', school: 'colibri', name: 'Muestra de otoño',
        slots: [slot('co-1', '2026-11-21', '17:00', '18:30', 'Sala aérea 1', 80, 'Hojas: ocre y rojo', [['sofia', 'Telas', ['mariana']], ['valentina', 'Telas', ['lucia']]])],
    },
    {
        id: 'sc-helios-medio', school: 'helios', name: 'Muestra de noviembre', ticketPrice: 150, presalePrice: 120, presaleUntil: '2026-11-10',
        slots: [slot('hm-1', '2026-11-14', '18:00', '19:30', SALA, 60, 'Abierta: cada quien su color',
            [['h-andrea', 'Telas', ['mariana-a', 'cristina']], ['h-lucia', 'Aro', ['mariana-a']], ['h-valeria', 'Aro', ['cristina']],
                ['h-paola', 'Aro', ['dafne']], ['h-diana', 'Telas', ['mariana-a', 'dafne']]])],
    },
    // Evaluating performances: Helios's advanced students two days ago (its teachers are evaluating
    // them), and Colibrí's in October (closed: the ranking and each student's results show).
    {
        id: 'sc-helios-avanzados', school: 'helios', name: 'Muestra de avanzados', ticketPrice: 150,
        slots: [slot('ha-1', '2026-11-24', '19:00', '20:30', SALA, 60, 'Avanzados: dúos y solos',
            [['h-fernanda', 'Trapecio', ['mariana-a']], ['h-carolina', 'Telas', ['mariana-a', 'cristina']], ['h-natalia', 'Trapecio', ['mariana-a']]])],
    },
    {
        id: 'sc-colibri-octubre', school: 'colibri', name: 'Muestra de octubre',
        slots: [slot('cx-1', '2026-10-31', '17:00', '18:30', 'Sala aérea 1', 80, 'Día de muertos: blanco y naranja',
            [['sofia', 'Telas', ['mariana', 'ana']], ['valentina', 'Telas', ['lucia']], ['mateo', 'Aro', ['lucia']], ['regina', 'Trapecio', ['ana']],
                ['andres', 'Aro', ['mariana']]])],
    },
];

// A función's days have no classes: every calendar shows that day's sessions as cancelled.
setShowcaseDays((school, date) => SHOWCASES.some(showcase => showcase.school === school && showcase.slots.some(item => item.date === date)));

/** A performer's name (staff read every student; a student only reads their own solos). */
export const performerName = (performer: Performer) => studentById(performer.student).name;

/**
 * The teachers who evaluate a performer: whoever gave a session they came to in the 90 days before
 * the slot (the substitute, for a session they covered). From attendance, so nobody picks them.
 */
export function attendanceEvaluators(student: string, slotDate: string): string[] {
    const from = addDays(slotDate, -90);
    return [...new Set((sessionsAttended().get(student) ?? []).filter(item => item.date >= from && item.date < slotDate).map(item => item.teacher))];
}

/** Each student's sessions attended (not cancelled), with who gave them: indexed once per render instead of scanned per solo. */
const sessionsAttended = () => perRender('sessions-attended', () => {
    const index = new Map<string, { date: string; teacher: string }[]>();
    for (const session of SESSIONS) {
        if (session.status === 'cancelled') continue;
        const rows = attendanceOf(session);
        if (!rows?.length) continue;
        const teacher = session.substitute ?? session.teacher ?? classById(session.classId).teacher;
        for (const row of rows) index.set(row.student, [...(index.get(row.student) ?? []), {date: session.date, teacher}]);
    }
    return index;
});

/** Who evaluates a performer: from attendance, or the teachers picked for a new student. */
export const evaluatorsOf = (performer: Performer, slotDate: string): string[] =>
    [...new Set([...attendanceEvaluators(performer.student, slotDate), ...(performer.evaluators ?? [])])];

export const showcaseById = (id: string) => SHOWCASES.find(item => item.id === id);
export const showcasesHere = () => SHOWCASES.filter(item => item.school === currentSchool());

const byTime = (a: ShowcaseSlot, b: ShowcaseSlot) => (a.date + a.start).localeCompare(b.date + b.start);
export const slotsOf = (showcase: Showcase) => [...showcase.slots].sort(byTime);

/** Its days, in order, each with its slots. */
export function slotDays(showcase: Showcase): { date: string; slots: ShowcaseSlot[] }[] {
    const days = [...new Set(slotsOf(showcase).map(item => item.date))];
    return days.map(date => ({date, slots: slotsOf(showcase).filter(item => item.date === date)}));
}

/** The school's presentations with slots on a day, each with that day's slots (the calendar's). */
export const showcasesOn = (date: string, school?: SchoolId) => (school ? SHOWCASES.filter(item => item.school === school) : showcasesHere()).map(showcase => ({showcase, slots: slotsOf(showcase).filter(item => item.date === date)}))
    .filter(item => item.slots.length > 0);

export const lastDay = (showcase: Showcase) => slotsOf(showcase).at(-1)?.date ?? '';

/** Over once its last day has gone (one with no slots yet is still being set). */
export const isOver = (showcase: Showcase) => showcase.slots.length > 0 && lastDay(showcase) < TODAY;

/** A slot that has started never changes: its performances are history. */
export const slotStarted = (item: ShowcaseSlot) => item.date < TODAY || (item.date === TODAY && item.start <= NOW);
export const showcaseStarted = (showcase: Showcase) => showcase.slots.some(slotStarted);

/** Its post on the board, while it shows. */
export const pinnedPost = (showcase: Showcase) => BOARD.find(notice => notice.kind === 'showcase' && notice.vars?.showcaseId === showcase.id
    && (notice.keep || (notice.vars?.until ?? '') >= TODAY));

/** The performances of these students (a student's own, a guardian's children's), soonest first. */
export function performancesOf(students: string[]): { showcase: Showcase; slot: ShowcaseSlot; performer: Performer }[] {
    return SHOWCASES.flatMap(showcase => slotsOf(showcase).flatMap(item => item.performers
        .filter(performer => students.includes(performer.student)).map(performer => ({
            showcase,
            slot: item,
            performer
        }))));
}

// ---- Checking the dates and times before anything is saved ----

/** A performance as the director types it, before it's saved. */
export interface SlotDraft {
    id: string;
    date: string;
    start: string;
    end: string;
    place: string;
    seats?: number;
    theme?: string;
}

export interface SlotCheck {
    /** What stops saving: missing, backwards, in the past, overlapping another at the same place. */
    errors: TextKey[];
    /** What looks like a typo but may be right: very long, odd hours, far ahead. */
    warnings: TextKey[];
}

const toMinutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const samePlace = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Each performance's problems, so a wrong date or hour is caught on the form (the database refuses
 * them too). Performances that have started are history and aren't checked again.
 */
export function checkSlots(slots: SlotDraft[], started: (id: string) => boolean = () => false): SlotCheck[] {
    return slots.map(item => {
        const errors: TextKey[] = [];
        const warnings: TextKey[] = [];
        if (started(item.id)) return {errors, warnings};
        if (!item.date || !item.start || !item.end || !item.place.trim()) errors.push('showcase.slotNeed');
        if (item.start && item.end && item.end <= item.start) errors.push('showcase.endAfter');
        if (item.date && item.start && (item.date < TODAY || (item.date === TODAY && item.start <= NOW))) errors.push('showcase.inPast');
        if (item.date && item.start && item.end && item.place.trim() && slots.some(other => other.id !== item.id && other.date === item.date
            && samePlace(other.place, item.place) && other.start && other.end && other.start < item.end && item.start < other.end)) {
            errors.push('showcase.overlaps');
        }
        if (item.start && item.end > item.start && toMinutes(item.end) - toMinutes(item.start) > 4 * 60) warnings.push('showcase.longSlot');
        if ((item.start && item.start < '07:00') || (item.end && item.end > '23:00')) warnings.push('showcase.oddHour');
        if (item.date && item.date > addDays(TODAY, 180)) warnings.push('showcase.farAhead');
        if ((item.seats ?? 0) > 3000) warnings.push('showcase.manySeats');
        return {errors, warnings};
    });
}

/** Performances spread over more than a week: usually a mistyped day. */
export function spreadTooWide(slots: SlotDraft[]): boolean {
    const days = slots.map(item => item.date).filter(Boolean).sort();
    return days.length > 1 && days.at(-1)! > addDays(days[0], 7);
}

// ---- The director's changes (the database does the same, and checks each rule again) ----
//
// Each waits for the database before changing what the screens show, and answers with the refusal's
// message (null when saved): a form keeps what was typed until its change is really saved.

type SlotFields = Omit<ShowcaseSlot, 'performers'>;
const fieldsOf = ({performers: _, ...fields}: ShowcaseSlot): SlotFields => fields;

/** The change on the prototype's data: the presentation, the slots given (the others stay, each keeping its performers), and its post. */
function apply(id: string, fields: { name: string }, slots: SlotFields[]): Showcase {
    let showcase = showcaseById(id);
    if (!showcase) {
        showcase = {id, school: currentSchool(), name: fields.name, slots: []};
        SHOWCASES.push(showcase);
    }
    showcase.name = fields.name;
    const had = showcase.slots;
    showcase.slots = [...had.filter(old => !slots.some(item => item.id === old.id)),
        ...slots.map(item => ({...item, performers: had.find(old => old.id === item.id)?.performers ?? []}))];
    const post = pinnedPost(showcase);
    if (post && !post.keep && post.vars) post.vars.until = lastDay(showcase) > TODAY ? lastDay(showcase) : TODAY;
    if (post) post.title = fields.name;
    // A presentation with performances ahead is on the board from the start, as the database does.
    if (!post && lastDay(showcase) >= TODAY && !BOARD.some(notice => notice.kind === 'showcase' && notice.vars?.showcaseId === id)) {
        BOARD.unshift({
            id: `showcase-${id}-${BOARD.length}`, school: showcase.school, date: TODAY, kind: 'showcase', title: showcase.name,
            vars: {showcaseId: id, until: lastDay(showcase)}, unread: true,
        });
    }
    return showcase;
}

/** A presentation's name and theme, and the performances given (a new one is created with all of them and pinned on the board in one go). */
export async function saveShowcase(id: string, fields: { name: string }, slots: SlotDraft[] = []): Promise<string | null> {
    const problem = await setup.saveShowcase(currentSchool(), id, fields, slots);
    if (problem) return problem;
    if (!LIVE.on) apply(id, fields, slots);
    return null;
}

/** One performance and who performs in it, saved together (the performance first, then its line-up). */
export async function saveSlot(showcaseId: string, item: ShowcaseSlot): Promise<string | null> {
    const showcase = showcaseById(showcaseId);
    if (!showcase) return null;
    // Only this performance is sent: one another director just added stays.
    const slots = [fieldsOf(item)];
    const fields = {name: showcase.name};
    const problem = await setup.saveShowcase(currentSchool(), showcaseId, fields, slots, {slot: item.id, performers: item.performers});
    if (problem) return problem;
    if (!LIVE.on) {
        const saved = apply(showcaseId, fields, slots).slots.find(old => old.id === item.id);
        if (saved) saved.performers = item.performers;
    }
    return null;
}

/** A director tells the school's teachers the función is ready for their students (in the app). */
export async function notifyTeachers(showcase: Showcase): Promise<string | null> {
    const problem = await setup.notifyShowcaseTeachers(showcase.id);
    if (problem || LIVE.on) return problem;
    PERSONAL.t.unshift({id: `lineups-${Date.now()}`, school: showcase.school, date: TODAY, unread: true, text: 'personal.showcaseLineups', showcaseId: showcase.id, vars: {showcase: showcase.name}});
    showcase.teachersNotified = TODAY;
    return null;
}

/** A teacher's save: only the bloque's line-up (its day, times and place are the directors'). */
export async function saveLineUp(showcaseId: string, slotId: string, performers: Performer[]): Promise<string | null> {
    const problem = await setup.saveShowcasePerformers(slotId, performers);
    if (problem || LIVE.on) return problem;
    const slot = showcaseById(showcaseId)?.slots.find(item => item.id === slotId);
    if (slot) slot.performers = performers;
    return null;
}

/**
 * A teacher's own students for a bloque, the ones whose solos they can add and change: in one of their
 * classes, or at a session they gave in the 90 days before it (the ones they evaluate). The database
 * checks the same.
 */
export function teacherStudents(teacher: string, slotDate: string): Set<string> {
    return perRender(`teacher-students:${teacher}:${slotDate}`, () => {
        const taught = CLASSES.filter(item => item.teacher === teacher).flatMap(item => classStudents(item.id));
        const came = studentsHere().filter(student => attendanceEvaluators(student.id, slotDate).includes(teacher)).map(student => student.id);
        return new Set([...taught, ...came]);
    });
}

export async function removeSlot(showcaseId: string, slotId: string): Promise<string | null> {
    const showcase = showcaseById(showcaseId);
    if (!showcase) return null;
    const problem = await setup.removeShowcaseSlot(slotId);
    if (problem) return problem;
    if (!LIVE.on) {
        showcase.slots = showcase.slots.filter(old => old.id !== slotId);
        const post = pinnedPost(showcase);
        if (post && !post.keep && post.vars) post.vars.until = lastDay(showcase) > TODAY ? lastDay(showcase) : TODAY;
    }
    return null;
}

/** More text for the presentation's post: a new post replaces the earlier one (posts are never edited). */
/** Moves a solo to another block of the function (neither started), last in its line-up, with its act and evaluators as edited. */
export async function moveSolo(showcase: Showcase, performer: Performer, toSlot: string): Promise<string | null> {
    const problem = await setup.moveShowcasePerformer(performer.id, toSlot, performer.piece, performer.evaluators);
    if (problem || LIVE.on) return problem;
    const from = showcase.slots.find(item => item.performers.some(solo => solo.id === performer.id));
    const to = showcase.slots.find(item => item.id === toSlot);
    if (from && to) {
        from.performers = from.performers.filter(solo => solo.id !== performer.id);
        to.performers = [...to.performers, performer];
    }
    return null;
}

/** Takes a student out of the whole function: every solo of theirs in blocks that haven't started. */
export async function removeFromShowcase(showcase: Showcase, student: string): Promise<string | null> {
    const problem = await setup.removeShowcaseStudent(showcase.id, student);
    if (problem || LIVE.on) return problem;
    for (const item of showcase.slots) {
        if (!slotStarted(item)) item.performers = item.performers.filter(solo => solo.student !== student);
    }
    return null;
}

export async function pinShowcase(showcase: Showcase, body: string): Promise<string | null> {
    const problem = await setup.pinShowcase(showcase.id, body);
    if (problem) return problem;
    if (LIVE.on) return null;
    for (const notice of BOARD) {
        if (notice.kind === 'showcase' && notice.vars?.showcaseId === showcase.id) {
            notice.keep = false;
            if (notice.vars) notice.vars.until = '';
        }
    }
    BOARD.unshift({
        id: `showcase-${showcase.id}-${BOARD.length}`, school: showcase.school, date: TODAY, kind: 'showcase', title: showcase.name,
        body: body.trim() || undefined, vars: {showcaseId: showcase.id, until: lastDay(showcase)}, unread: true,
    });
    return null;
}

export async function deleteShowcase(id: string): Promise<string | null> {
    const problem = await setup.deleteShowcase(id);
    if (problem) return problem;
    if (LIVE.on) return null;
    const index = SHOWCASES.findIndex(item => item.id === id);
    if (index >= 0) SHOWCASES.splice(index, 1);
    for (let i = BOARD.length - 1; i >= 0; i--) {
        if (BOARD[i].kind === 'showcase' && BOARD[i].vars?.showcaseId === id) BOARD.splice(i, 1);
    }
    return null;
}

// ---- A new presentation's draft, kept on this device until it's saved ----

const draftKey = () => `lyra.showcaseDraft.${currentSchool()}`;

export interface ShowcaseDraft {
    name: string;
    slots: SlotDraft[];
}

export function readDraft(): ShowcaseDraft | null {
    try {
        const raw = localStorage.getItem(draftKey());
        return raw ? JSON.parse(raw) as ShowcaseDraft : null;
    } catch {
        return null;
    }
}

export function keepDraft(draft: ShowcaseDraft) {
    try {
        localStorage.setItem(draftKey(), JSON.stringify(draft));
    } catch {
        // A private window may refuse: the form still holds it while it's open.
    }
}

export function dropDraft() {
    try {
        localStorage.removeItem(draftKey());
    } catch {
        // Nothing kept.
    }
}
