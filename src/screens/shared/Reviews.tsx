import {useState} from 'react';
import {t} from '../../lib/texts';
import {dayLong, dayMonth as dayMonthOf, personName} from '../../lib/format';
import {useEntryState, useRouter} from '../../lib/router';
import {BOARD_READERS, STAFF_ME, studentById, teacherName} from '../../mock/data';
import {showcaseById, showcasesHere, type Showcase} from '../../mock/showcases';
import {SEEN} from '../../mock/changes';
import {
    overall,
    rateTeacher,
    ratingOpen,
    resultsOf,
    resultsShow,
    REVIEW_CRITERIA,
    reviewDates,
    toRate,
    type ReviewResult,
    type Scores
} from '../../mock/reviews';
import {DoneMessage, ShowcaseCard} from './pieces';
import {Screen} from '../../ui/Screen';
import {Empty, ListRow, MenuText, Segmented} from '../../ui/Fields';
import {Banner, Chip} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {useConfirm} from '../../ui/Layers';

/** Every rating is from 1 to 10. */
export const SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Teachers in lists and cards: first name and first surname. */
const teacherShort = (id: string) => personName(teacherName(id));

/**
 * On a student's (or guardian's) Home: the teachers still to rate after a función, while rating is
 * open, as a card opening the función (the board's post has left by then).
 */
/** The función whose teachers they still have to rate, if any (Inicio's card). */
export function ratingShowcase(role: 's' | 'g'): Showcase | undefined {
    const pending = toRate(BOARD_READERS[role] ?? []).filter(row => !row.reviewed);
    const showcase = pending[0] ? showcaseById(pending[0].showcaseId) : undefined;
    return showcase && reviewDates(showcase) ? showcase : undefined;
}

/** Inicio's card while they can rate; `withResults` when the same función's results are in too, so it's one card. */
export function RatePrompt({role, withResults}: { role: 's' | 'g'; withResults?: boolean }) {
    const router = useRouter();
    const pending = toRate(BOARD_READERS[role] ?? []).filter(row => !row.reviewed);
    const showcase = ratingShowcase(role);
    const dates = showcase ? reviewDates(showcase) : undefined;
    if (!showcase || !dates) return null;
    const n = pending.filter(row => row.showcaseId === showcase.id).length;
    const sub = t('reviews.promptSub', {n, when: dayLong(dates.closes)});
    return (
        <ShowcaseCard label={t('reviews.prompt')} name={showcase.name} sub={withResults ? `${sub} · ${t('eval.resultsShort')}` : sub}
                      onClick={() => router.navigate(`/${role}/showcase/${showcase.id}`)}/>
    );
}

/** On a función's screen, for students and guardians: whom they may rate, and who's done. */
export function RateSection({showcase, role}: { showcase: Showcase; role: 's' | 'g' }) {
    const router = useRouter();
    const dates = reviewDates(showcase);
    if (!dates || !ratingOpen(showcase)) return null;
    const rows = toRate(BOARD_READERS[role] ?? []).filter(row => row.showcaseId === showcase.id);
    if (rows.length === 0) return null;
    return (
        <>
            <h2 className="section-title">{t('reviews.title')}</h2>
            <p className="small">{t('reviews.why', {when: dayLong(dates.closes)})}</p>
            <ul className="list">
                {rows.map(row => (
                    <ListRow key={`${row.student}-${row.teacher}`} left={<Icon name="user"/>}
                             title={teacherShort(row.teacher)}
                             sub={role === 'g' ? t('reviews.forChild', {name: personName(studentById(row.student).name).split(' ')[0]}) : undefined}
                             right={row.reviewed ? <Chip tone="confirmed">{t('reviews.done')}</Chip> : undefined}
                             onClick={row.reviewed ? undefined : () => router.navigate(`/${role}/showcase/${showcase.id}/rate/${row.student}/${row.teacher}`)}/>
                ))}
            </ul>
        </>
    );
}

/** Rating one teacher: the five criteria, each 1 to 5; sent once, after asking. */
export function RateTeacher({id, student, teacher, role}: {
    id: string;
    student: string;
    teacher: string;
    role: 's' | 'g'
}) {
    const router = useRouter();
    const confirm = useConfirm();
    const [scores, setScores] = useEntryState<Partial<Scores>>('rateScores', {});
    const [problem, setProblem] = useState('');
    const showcase = showcaseById(id);
    const back = `/${role}/showcase/${id}`;
    const row = toRate([student]).find(item => item.showcaseId === id && item.teacher === teacher);
    if (!showcase || !row) {
        return <Screen title={t('reviews.title')} back={back} nav={false}><Empty>{t('reviews.closed')}</Empty></Screen>;
    }
    const name = teacherShort(teacher);
    // Once sent, the screen says so: back never reopens the form.
    if (row.reviewed) {
        return (
            <Screen title={t('reviews.title')} back={back} nav={false}
                    footer={<button type="button" className="btn btn-lg"
                                    onClick={() => router.leave(1, back)}>{t('common.done')}</button>}>
                <DoneMessage title={t('reviews.sentTitle', {name})} body={t('reviews.sentBody')}/>
            </Screen>
        );
    }
    const missing = REVIEW_CRITERIA.filter(key => !scores[key]).length;
    return (
        <Screen title={name}
                subtitle={role === 'g' ? t('reviews.forChild', {name: personName(studentById(student).name).split(' ')[0]}) : showcase.name}
                back={back} nav={false}
                footer={<>
                    {missing > 0 && <p className="hint center">{t('reviews.missing', {n: missing})}</p>}
                    <button type="button" className="btn btn-lg" disabled={missing > 0} onClick={async () => {
                        if (!await confirm({
                            title: t('reviews.confirmTitle', {name}),
                            body: t('reviews.confirmBody'),
                            confirm: t('reviews.send')
                        })) return;
                        const refused = await rateTeacher(showcase, student, teacher, scores as Scores);
                        if (refused) return setProblem(refused);
                        setScores({});
                    }}>{t('reviews.send')}</button>
                </>}>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <p className="small">{t('reviews.anonymous')}</p>
            {REVIEW_CRITERIA.map(key => (
                <section key={key} className="stack-sm">
                    <span className="strong">{t(`reviews.c.${key}`)}</span>
                    <span className="small">{t(`reviews.h.${key}`)}</span>
                    <Segmented label={t(`reviews.c.${key}`)} value={String(scores[key] ?? '')}
                               options={SCALE.map(n => ({value: String(n), label: String(n)}))}
                               onChange={value => setScores({...scores, [key]: Number(value)})}/>
                </section>
            ))}
            <p className="hint">{t('reviews.scale')}</p>
        </Screen>
    );
}

/**
 * On a teacher's My schedule, while their results show: a card saying they're ready, opening the
 * función (the results live there, and the función's day has passed off the calendar's view).
 */
export function ResultsReadyCard() {
    const router = useRouter();
    return <>{showcasesHere().filter(resultsShow).flatMap(showcase => {
        const mine = resultsOf(showcase.id).find(row => row.teacher === STAFF_ME.t);
        const dates = reviewDates(showcase);
        if (!mine || !dates) return [];
        return [(
            <ShowcaseCard key={showcase.id} label={t('reviews.readyTitle')} name={showcase.name}
                          sub={`${t(mine.answers === 1 ? 'reviews.answersOne' : 'reviews.answers', {n: mine.answers, avg: overall(mine.scores).toFixed(1)})} · ${t('reviews.until', {when: dayLong(dates.gone)})}`}
                          onClick={() => router.navigate(`/t/showcase/${showcase.id}`)}/>
        )];
    })}</>;
}

/** The directors' to-do while a función's results show and they haven't opened them. */
export const resultsToDo = () => showcasesHere().filter(showcase => resultsShow(showcase) && resultsOf(showcase.id).length > 0 && !SEEN.has(`reviews:${showcase.id}`))
    .map(showcase => ({
        title: t('todo.reviewsReady'),
        sub: t('todo.reviewsReadySub', {name: showcase.name, when: dayMonthOf(reviewDates(showcase)?.gone ?? '')}),
        to: `/d/showcases/${showcase.id}`,
    }));

/** One teacher's results: how many answered, the overall average, and each criterion's. */
function ResultCard({result, title}: { result: ReviewResult; title?: string }) {
    return (
        <article className="card">
            {title && <span className="strong">{title}</span>}
            <span className="small">{t('reviews.answers', {
                n: result.answers,
                avg: overall(result.scores).toFixed(1)
            })}</span>
            <ul className="list">
                {REVIEW_CRITERIA.filter(key => result.scores[key] !== undefined).map(key => (
                    <li key={key} className="list-row">
                        <span className="grow">{t(`reviews.c.${key}`)}</span>
                        <span className="strong num">{result.scores[key]?.toFixed(1)}</span>
                    </li>
                ))}
            </ul>
        </article>
    );
}

/**
 * The results on a función's screen once rating has closed, until they're deleted: a teacher's own,
 * or every teacher's for the directors. While rating is open, when they'll show.
 */
export function ReviewResults({showcase, role}: { showcase: Showcase; role: 't' | 'd' }) {
    const router = useRouter();
    const dates = reviewDates(showcase);
    if (!dates) return null;
    if (ratingOpen(showcase)) {
        return (
            <>
                <h2 className="section-title">{t('reviews.resultsTitle')}</h2>
                <p className="hint">{t('reviews.resultsLater', {when: dayLong(dates.closes)})}</p>
            </>
        );
    }
    if (!resultsShow(showcase)) return null;
    // Opened: the director's to-do about them clears.
    if (role === 'd') SEEN.add(`reviews:${showcase.id}`);
    const results = resultsOf(showcase.id).filter(row => role === 'd' || row.teacher === STAFF_ME.t)
        .sort((a, b) => teacherShort(a.teacher).localeCompare(teacherShort(b.teacher)));
    // The directors read one teacher at a time, picked from the heading (kept in the URL, so back finds it).
    const picked = results.find(result => result.teacher === router.query.get('teacher')) ?? results[0];
    return (
        <>
            {role === 'd' && picked ? (
                <h2 className="section-title heading-pick">{t('reviews.resultsOf')}
                    <MenuText id="reviews-teacher" label={t('reviews.whichTeacher')} value={picked.teacher}
                              options={results.map(result => ({value: result.teacher, label: teacherShort(result.teacher)}))}
                              onChange={value => router.replace(router.withQuery('teacher', value))}/>
                </h2>
            ) : <h2 className="section-title">{t(role === 'd' ? 'reviews.resultsTitle' : 'reviews.yourResults')}</h2>}
            <p className="small">{t('reviews.resultsGone', {when: dayLong(dates.gone)})}</p>
            {picked ? <ResultCard result={picked}/> : <p className="hint">{t('reviews.noAnswers')}</p>}
        </>
    );
}
