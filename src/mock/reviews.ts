import {addDays} from '../lib/format';
import {setup} from '../live/actions';
import {LIVE} from '../live/state';
import {TODAY} from './data';
import {lastDay, showcaseById, slotsOf, type Showcase} from './showcases';

/**
 * Students rate their teachers, once per función (rule 27): in the week after it (from the day after
 * its last bloque), on five things from 1 to 5. Only teachers they came to 80% of their classes with in a month
 * (the database works that out from attendance; the prototype's are listed). Nobody at the school reads
 * who answered: the teacher and the directors see each teacher's averages once rating closes, for a
 * week, and then they're deleted.
 */

export const REVIEW_CRITERIA = ['attendance', 'punctuality', 'explanations', 'attention', 'listening'] as const;
export type Criterion = typeof REVIEW_CRITERIA[number];
export type Scores = Record<Criterion, number>;

export function reviewDates(showcase: Showcase): { opens: string; closes: string; gone: string } | undefined {
    if (slotsOf(showcase).length === 0) return undefined;
    return {opens: addDays(lastDay(showcase), 1), closes: addDays(lastDay(showcase), 7), gone: addDays(lastDay(showcase), 14)};
}

export const ratingOpen = (showcase: Showcase) => {
    const dates = reviewDates(showcase);
    return Boolean(dates && TODAY >= dates.opens && TODAY <= dates.closes);
};

export const resultsShow = (showcase: Showcase) => {
    const dates = reviewDates(showcase);
    return Boolean(dates && TODAY > dates.closes && TODAY <= dates.gone);
};

/** A teacher a student may rate for a función, and whether they already did. */
export interface Reviewable {
    showcaseId: string;
    student: string;
    teacher: string;
    reviewed: boolean;
}

/** One teacher's results: how many answered and each criterion's average. Never who. */
export interface ReviewResult {
    showcaseId: string;
    teacher: string;
    answers: number;
    scores: Scores;
}

export const REVIEWABLE: Reviewable[] = [
    {showcaseId: 'sc-colibri-otono', student: 'sofia', teacher: 'mariana', reviewed: false},
    {showcaseId: 'sc-colibri-otono', student: 'sofia', teacher: 'ana', reviewed: true},
    {showcaseId: 'sc-colibri-otono', student: 'mateo', teacher: 'lucia', reviewed: false},
    {showcaseId: 'sc-colibri-otono', student: 'valentina', teacher: 'lucia', reviewed: false},
    {showcaseId: 'sc-colibri-otono', student: 'valentina', teacher: 'mariana', reviewed: false},
];

export const REVIEW_RESULTS: ReviewResult[] = [
    {
        showcaseId: 'sc-helios-medio',
        teacher: 'mariana-a',
        answers: 9,
        scores: {attendance: 4.9, punctuality: 4.2, explanations: 4.6, attention: 4.4, listening: 4.8}
    },
    {
        showcaseId: 'sc-helios-medio',
        teacher: 'cristina',
        answers: 14,
        scores: {attendance: 4.7, punctuality: 4.8, explanations: 4.1, attention: 3.6, listening: 4.0}
    },
    {
        showcaseId: 'sc-helios-medio',
        teacher: 'dafne',
        answers: 6,
        scores: {attendance: 3.9, punctuality: 3.1, explanations: 4.5, attention: 4.7, listening: 4.6}
    },
    {
        showcaseId: 'sc-helios-medio',
        teacher: 'pablo',
        answers: 2,
        scores: {attendance: 5, punctuality: 5, explanations: 4.5, attention: 5, listening: 4.5}
    },
];

/** The teachers these students may still rate, or already did, in funciones open for rating. */
export const toRate = (students: string[]) =>
    REVIEWABLE.filter(row => students.includes(row.student) && ratingOpen(showcaseById(row.showcaseId) ?? {slots: []} as unknown as Showcase));

export const resultsOf = (showcaseId: string) => REVIEW_RESULTS.filter(row => row.showcaseId === showcaseId);

/** A criterion's average across a teacher's results, in the order they're shown. */
export const overall = (scores: Scores) => Math.round(REVIEW_CRITERIA.reduce((sum, key) => sum + scores[key], 0) / REVIEW_CRITERIA.length * 10) / 10;

export async function rateTeacher(showcase: Showcase, student: string, teacher: string, scores: Scores): Promise<string | null> {
    const problem = await setup.rateTeacher(showcase.id, student, teacher, scores);
    if (problem || LIVE.on) return problem;
    const row = REVIEWABLE.find(item => item.showcaseId === showcase.id && item.student === student && item.teacher === teacher);
    if (row) row.reviewed = true;
    return null;
}
