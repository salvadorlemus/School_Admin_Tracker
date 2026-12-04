import {addDays} from '../lib/format';
import {setup} from '../live/actions';
import {LIVE} from '../live/state';
import {NOW, studentById, TODAY, type SchoolId, type StudentLevel} from './data';
import {evaluatorsOf, lastDay, SHOWCASES, slotsOf, type Performer, type Showcase, type ShowcaseSlot} from './showcases';

/**
 * Evaluating performances (rule 28): each school's criteria (ten defaults the app names, and its
 * own), scored 1 to 10 by a solo's evaluators from when its bloque starts until the función's last
 * day is over (the directors see the ranking as it comes in, for the prizes on that day). Then
 * everyone at the school sees the ranking (per student: the average of their solos), and each student
 * (or guardian) their own scores and the feedback a director didn't hide. Nobody at the school sees
 * who scored what. The prototype's: Helios's advanced students being evaluated, Helios's November
 * función and Colibrí's October one closed.
 */

export const DEFAULT_CRITERIA = ['technique', 'expression', 'musicality', 'precision', 'presence', 'strength', 'flexibility', 'safety', 'memory', 'costume'] as const;
/** "Posture and alignment" left the defaults; evaluations made before keep it, named as before. */
export type CriterionKey = typeof DEFAULT_CRITERIA[number] | 'posture';

export interface Criterion {
    id: string;
    school: SchoolId;
    /** A default, named by the app in each language. */
    key?: CriterionKey;
    /** One the school typed. */
    name?: string;
    archived?: boolean;
}

export interface Evaluation {
    id: string;
    school: SchoolId;
    performerId: string;
    evaluator: string;
    /** Each criterion's score, 1 to 10. */
    scores: Record<string, number>;
    feedback?: string;
    hidden?: boolean;
}

/** A place in the ranking: a student and the average of their solos. */
export interface RankRow {
    showcaseId: string;
    student: string;
    name: string;
    average: number;
    /** Placed within their level: bloques mix levels, and the best of each get the prizes. */
    place: number;
    level?: StudentLevel;
}

/** A student's own result for one solo: each criterion's average and the feedback they may read. */
export interface SoloResult {
    showcaseId: string;
    performerId: string;
    scores: Record<string, number>;
    feedback: string[];
}

export const CRITERIA: Criterion[] = (['colibri', 'helios', 'ambar'] as SchoolId[])
    .flatMap(school => DEFAULT_CRITERIA.map(key => ({id: `crit-${school}-${key}`, school, key})));

export const criteriaOf = (school: SchoolId) => CRITERIA.filter(item => item.school === school && !item.archived);

/** Scores for every criterion of a school, from a pattern (one number per default, in order). */
const scored = (school: SchoolId, values: number[]) =>
    Object.fromEntries(criteriaOf(school).map((item, index) => [item.id, values[index % values.length]]));

export const EVALUATIONS: Evaluation[] = [
    // Helios's November función (closed).
    {id: 'ev-1', school: 'helios', performerId: 'hm-1-p1', evaluator: 'mariana-a', scores: scored('helios', [9, 8, 9, 8, 9]), feedback: 'Muy limpias las subidas; cuida la respiración al final.'},
    {id: 'ev-2', school: 'helios', performerId: 'hm-1-p1', evaluator: 'cristina', scores: scored('helios', [8, 9, 8, 9, 9])},
    {id: 'ev-3', school: 'helios', performerId: 'hm-1-p2', evaluator: 'mariana-a', scores: scored('helios', [7, 8, 7, 7, 8]), feedback: 'Buena energía. Trabaja los giros en el aro.'},
    {id: 'ev-4', school: 'helios', performerId: 'hm-1-p3', evaluator: 'cristina', scores: scored('helios', [9, 9, 10, 9, 10]), feedback: 'Excelente presencia en el escenario.'},
    {id: 'ev-5', school: 'helios', performerId: 'hm-1-p4', evaluator: 'dafne', scores: scored('helios', [6, 7, 7, 6, 7]), feedback: 'Se notó el nervio; en clase lo haces mejor.'},
    {id: 'ev-6', school: 'helios', performerId: 'hm-1-p5', evaluator: 'mariana-a', scores: scored('helios', [8, 8, 9, 8, 8])},
    {id: 'ev-7', school: 'helios', performerId: 'hm-1-p5', evaluator: 'dafne', scores: scored('helios', [8, 7, 8, 8, 9]), feedback: 'Bien. Ojo con las llaves de pie.'},
    // Helios's advanced students (open: Mariana has done one of three).
    {id: 'ev-8', school: 'helios', performerId: 'ha-1-p2', evaluator: 'mariana-a', scores: scored('helios', [9, 9, 8, 9, 9]), feedback: 'Gran avance desde la muestra pasada.'},
    // Colibrí's October función (closed).
    {id: 'ev-9', school: 'colibri', performerId: 'cx-1-p1', evaluator: 'mariana', scores: scored('colibri', [9, 9, 8, 9, 10]), feedback: 'La caída final salió perfecta. ¡Sigue así!'},
    {id: 'ev-10', school: 'colibri', performerId: 'cx-1-p1', evaluator: 'ana', scores: scored('colibri', [8, 9, 9, 8, 9]), feedback: 'Muy expresiva. Practica la extensión de piernas.'},
    {id: 'ev-11', school: 'colibri', performerId: 'cx-1-p2', evaluator: 'lucia', scores: scored('colibri', [8, 8, 7, 8, 8]), feedback: 'Bonita interpretación, Valentina.'},
    {id: 'ev-12', school: 'colibri', performerId: 'cx-1-p3', evaluator: 'lucia', scores: scored('colibri', [7, 8, 8, 7, 9]), feedback: 'Mateo, cuida la postura de la espalda en el aro.'},
    {id: 'ev-13', school: 'colibri', performerId: 'cx-1-p4', evaluator: 'ana', scores: scored('colibri', [9, 8, 9, 9, 8])},
    {id: 'ev-14', school: 'colibri', performerId: 'cx-1-p5', evaluator: 'mariana', scores: scored('colibri', [6, 7, 7, 6, 7]), feedback: 'Repasa la secuencia: te perdiste a la mitad.', hidden: true},
];

/** The live app's answers (the database computes them, and lets each person see only theirs). */
export const LIVE_RANKING: RankRow[] = [];
export const LIVE_RESULTS: SoloResult[] = [];
export const LIVE_TO_EVALUATE: { showcaseId: string; performerId: string; evaluated: boolean }[] = [];

const started = (slot: ShowcaseSlot) => slot.date < TODAY || (slot.date === TODAY && slot.start <= NOW);

/** A bloque's solos are open for evaluation from its start until the función's last day is over. */
export const evaluationOpen = (slot: ShowcaseSlot, showcase: Showcase) => started(slot) && TODAY <= lastDay(showcase);

/** The last day a función's solos can be evaluated: its last bloque's day; results show the day after. */
export const evaluationsClose = (showcase: Showcase) => lastDay(showcase);
export const evaluationsClosed = (showcase: Showcase) => showcase.slots.length > 0 && TODAY > evaluationsClose(showcase);

export const performerById = (id: string): { showcase: Showcase; slot: ShowcaseSlot; performer: Performer } | undefined => {
    for (const showcase of SHOWCASES) {
        for (const slot of showcase.slots) {
            const performer = slot.performers.find(item => item.id === id);
            if (performer) return {showcase, slot, performer};
        }
    }
    return undefined;
};

export const evaluationOf = (performerId: string, evaluator: string) =>
    EVALUATIONS.find(item => item.performerId === performerId && item.evaluator === evaluator);

/** The solos a teacher evaluates in a función, open now, and whether they did. */
export function toEvaluate(showcase: Showcase, teacher: string): { slot: ShowcaseSlot; performer: Performer; evaluated: boolean }[] {
    return slotsOf(showcase).filter(slot => evaluationOpen(slot, showcase)).flatMap(slot => slot.performers
        .filter(performer => LIVE.on
            ? LIVE_TO_EVALUATE.some(row => row.performerId === performer.id)
            : evaluatorsOf(performer, slot.date).includes(teacher))
        .map(performer => ({
            slot, performer,
            evaluated: LIVE.on ? LIVE_TO_EVALUATE.some(row => row.performerId === performer.id && row.evaluated) : Boolean(evaluationOf(performer.id, teacher)),
        })));
}

/** How far a función's evaluations are: those done, of the evaluators' solos (the directors'). */
export function evaluationProgress(showcase: Showcase): { done: number; of: number } {
    const pairs = slotsOf(showcase).flatMap(slot => slot.performers.flatMap(performer => evaluatorsOf(performer, slot.date).map(teacher => ({performer, teacher}))));
    return {done: pairs.filter(pair => evaluationOf(pair.performer.id, pair.teacher)).length, of: pairs.length};
}

const average = (values: number[]) => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 10) / 10 : 0;

/**
 * The ranking: each student by the average of their solos, placed within their level. The directors
 * (`live`) see it as the scores come in; everyone else once the función's evaluations have closed.
 */
export function ranking(showcase: Showcase, nameOf: (student: string) => string, live = false): RankRow[] {
    if (!evaluationsClosed(showcase) && !live) return [];
    if (LIVE.on) return LIVE_RANKING.filter(row => row.showcaseId === showcase.id);
    const byStudent = new Map<string, number[]>();
    for (const slot of showcase.slots) {
        for (const performer of slot.performers) {
            const scores = EVALUATIONS.filter(item => item.performerId === performer.id).flatMap(item => Object.values(item.scores));
            if (scores.length) byStudent.set(performer.student, [...(byStudent.get(performer.student) ?? []), ...scores]);
        }
    }
    const rows: RankRow[] = [...byStudent].map(([student, scores]) => ({
        showcaseId: showcase.id, student, name: nameOf(student), average: average(scores), place: 0, level: studentById(student).level,
    })).sort((a, b) => b.average - a.average || a.name.localeCompare(b.name));
    // Ties share a place, counted within each level.
    for (const level of new Set(rows.map(row => row.level))) {
        const same = rows.filter(row => row.level === level);
        same.forEach((row, index) => {
            row.place = index > 0 && same[index - 1].average === row.average ? same[index - 1].place : index + 1;
        });
    }
    return rows;
}

/** A student's own results, solo by solo, once the función's evaluations have closed. */
export function soloResults(showcase: Showcase, student: string): SoloResult[] {
    if (!evaluationsClosed(showcase)) return [];
    if (LIVE.on) return LIVE_RESULTS.filter(row => row.showcaseId === showcase.id
        && showcase.slots.some(slot => slot.performers.some(performer => performer.id === row.performerId && performer.student === student)));
    return showcase.slots.flatMap(slot => slot.performers.filter(performer => performer.student === student)).flatMap(performer => {
        const evaluations = EVALUATIONS.filter(item => item.performerId === performer.id);
        if (!evaluations.length) return [];
        const criteria = [...new Set(evaluations.flatMap(item => Object.keys(item.scores)))];
        return [{
            showcaseId: showcase.id, performerId: performer.id,
            scores: Object.fromEntries(criteria.map(id => [id, average(evaluations.flatMap(item => item.scores[id] === undefined ? [] : [item.scores[id]]))])),
            feedback: evaluations.filter(item => item.feedback && !item.hidden).map(item => item.feedback ?? ''),
        }];
    });
}

/** The funciones whose results these students can read, newest first (a Home card for a month after). */
export const recentResults = (students: string[]) => SHOWCASES
    .filter(showcase => evaluationsClosed(showcase) && TODAY <= addDays(evaluationsClose(showcase), 30)
        && showcase.slots.some(slot => slot.performers.some(performer => students.includes(performer.student))))
    .sort((a, b) => lastDay(b).localeCompare(lastDay(a)));

// ---- Changes ----

export async function evaluatePerformance(performerId: string, evaluator: string, scores: Record<string, number>, feedback: string): Promise<string | null> {
    const problem = await setup.evaluatePerformance(performerId, scores, feedback);
    if (problem || LIVE.on) return problem;
    const found = performerById(performerId);
    const saved = evaluationOf(performerId, evaluator);
    if (saved) {
        saved.scores = scores;
        saved.feedback = feedback.trim() || undefined;
    } else if (found) {
        EVALUATIONS.push({id: `ev-${Date.now().toString(36)}`, school: found.showcase.school, performerId, evaluator, scores, feedback: feedback.trim() || undefined});
    }
    return null;
}

export async function hideFeedback(evaluation: Evaluation, hidden: boolean): Promise<string | null> {
    const problem = await setup.hideFeedback(evaluation.id, hidden);
    if (problem || LIVE.on) return problem;
    evaluation.hidden = hidden;
    return null;
}

/** A school's criteria in their new order: kept ones by id, new ones by name; the rest are archived. */
export async function saveCriteria(school: SchoolId, list: { id?: string; name?: string }[]): Promise<string | null> {
    const problem = await setup.saveEvaluationCriteria(school, list);
    if (problem || LIVE.on) return problem;
    const kept = list.map(item => {
        const existing = item.id ? CRITERIA.find(other => other.id === item.id) : undefined;
        if (existing) {
            existing.archived = false;
            if (!existing.key && item.name) existing.name = item.name.trim();
            return existing;
        }
        return {id: `crit-${school}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, school, name: (item.name ?? '').trim()};
    });
    for (const item of CRITERIA.filter(other => other.school === school)) {
        if (!kept.includes(item)) item.archived = true;
    }
    // The school's criteria in their new order, then the archived ones.
    const others = CRITERIA.filter(item => item.school !== school);
    const archived = CRITERIA.filter(item => item.school === school && !kept.includes(item));
    CRITERIA.splice(0, CRITERIA.length, ...others, ...kept, ...archived);
    return null;
}
