import {useState} from 'react';
import {t} from '../../lib/texts';
import {addDays, dayLong, dayShort, personName, timeRange} from '../../lib/format';
import {useEntryState, useRouter} from '../../lib/router';
import {BOARD_READERS, STAFF_ME, STUDENT_LEVELS, studentById, teacherName, TODAY, type SchoolId, type StudentLevel} from '../../mock/data';
import {performerName, showcasesHere, type Showcase} from '../../mock/showcases';
import {
    criteriaOf,
    CRITERIA,
    evaluatePerformance,
    evaluationOf,
    evaluationProgress,
    evaluationsClose,
    evaluationsClosed,
    EVALUATIONS,
    hideFeedback,
    performerById,
    ranking,
    recentResults,
    saveCriteria,
    soloResults,
    toEvaluate,
    type Criterion,
    type Evaluation,
} from '../../mock/evaluations';
import {currentSchool} from '../../state/school';
import {SCALE} from './Reviews';
import {ShowcaseCard} from './pieces';
import {levelText} from './Level';
import {Screen} from '../../ui/Screen';
import {Empty, ListRow, MenuText, Segmented, TextArea, TextField} from '../../ui/Fields';
import {Banner, Chip, Parts} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {useConfirm, useToast} from '../../ui/Layers';

/** A criterion's name: a default's in the reader's language, or the one the school typed. */
export const criterionName = (item: Criterion | undefined) =>
    !item ? '' : item.key ? t(`eval.c.${item.key}`) : item.name ?? '';

const criterionById = (id: string) => CRITERIA.find(item => item.id === id);
const studentShort = (student: string) => personName(studentById(student).name);

/** On a teacher's función: the solos they evaluate whose bloque is open, each opening its form. */
export function EvaluateSection({showcase}: { showcase: Showcase }) {
    const router = useRouter();
    const rows = toEvaluate(showcase, STAFF_ME.t);
    if (rows.length === 0) return null;
    const left = rows.filter(row => !row.evaluated).length;
    return (
        <>
            <h2 className="section-title">{t('eval.title')}</h2>
            <p className="small">{t('eval.why', {when: dayLong(evaluationsClose(showcase))})}</p>
            <ul className="list">
                {rows.map(({slot, performer, evaluated}) => (
                    <ListRow key={performer.id} oneLineTitle title={personName(performerName(performer))}
                             sub={<Parts items={[performer.piece ?? '', `${dayShort(slot.date)} ${timeRange(slot.start, slot.end)}`].filter(Boolean)}/>}
                             right={evaluated ? <Chip tone="confirmed">{t('eval.done')}</Chip> : undefined}
                             onClick={() => router.navigate(`/t/showcase/${showcase.id}/evaluate/${performer.id}`)}/>
                ))}
            </ul>
            {left === 0 && <p className="hint">{t('eval.allDone')}</p>}
        </>
    );
}

/** On a teacher's My schedule, while they have solos to evaluate: a card opening the función. */
export function ToEvaluateCard() {
    const router = useRouter();
    return <>{showcasesHere().flatMap(showcase => {
        const left = toEvaluate(showcase, STAFF_ME.t).filter(row => !row.evaluated).length;
        if (left === 0) return [];
        return [(
            <ShowcaseCard key={showcase.id} label={t('eval.cardTitle')} name={showcase.name}
                          sub={t('eval.cardSub', {n: left, when: dayLong(evaluationsClose(showcase))})} onClick={() => router.navigate(`/t/showcase/${showcase.id}`)}/>
        )];
    })}</>;
}

/** Evaluating one solo: each criterion 1 to 10, and feedback for the student; it can change until it closes. */
export function EvaluatePerformance({id, performerId}: { id: string; performerId: string }) {
    const router = useRouter();
    const toast = useToast();
    const found = performerById(performerId);
    const saved = evaluationOf(performerId, STAFF_ME.t);
    const [scores, setScores] = useEntryState<Record<string, number>>('evalScores', saved?.scores ?? {});
    const [feedback, setFeedback] = useEntryState('evalFeedback', saved?.feedback ?? '');
    const [problem, setProblem] = useState('');
    const back = `/t/showcase/${id}`;
    const open = found ? toEvaluate(found.showcase, STAFF_ME.t).some(row => row.performer.id === performerId) : false;
    if (!found || !open) {
        return <Screen title={t('eval.title')} back={back} nav={false}><Empty>{t('eval.closed')}</Empty></Screen>;
    }
    const criteria = criteriaOf(found.showcase.school);
    const level = studentById(found.performer.student).level;
    const missing = criteria.filter(item => !scores[item.id]).length;
    return (
        <Screen title={personName(performerName(found.performer))}
                subtitle={[found.performer.piece, `${dayShort(found.slot.date)} · ${timeRange(found.slot.start, found.slot.end)}`].filter(Boolean) as string[]}
                back={back} nav={false}
                footer={<>
                    {missing > 0 && <p className="hint center">{t('reviews.missing', {n: missing})}</p>}
                    <button type="button" className="btn btn-lg" disabled={missing > 0} onClick={async () => {
                        const refused = await evaluatePerformance(performerId, STAFF_ME.t,
                            Object.fromEntries(criteria.map(item => [item.id, scores[item.id]])), feedback);
                        if (refused) return setProblem(refused);
                        toast(t('eval.saved'));
                        router.back(back);
                    }}>{t('form.saveChanges')}</button>
                </>}>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <p className="row-start small">
                <span>{t('level.title')}:</span>
                <span className="strong">{level ? levelText(level) : t('level.none')}</span>
            </p>
            <p className="small">{t('eval.anonymous', {when: dayLong(evaluationsClose(found.showcase))})}</p>
            {criteria.map(item => (
                <section key={item.id} className="stack-sm">
                    <span className="strong">{criterionName(item)}</span>
                    <Segmented label={criterionName(item)} value={String(scores[item.id] ?? '')}
                               options={SCALE.map(n => ({value: String(n), label: String(n)}))}
                               onChange={value => setScores({...scores, [item.id]: Number(value)})}/>
                </section>
            ))}
            <p className="hint">{t('reviews.scale')}</p>
            <TextArea id="eval-feedback" label={t('eval.feedback')} hint={t('eval.feedbackHint')} value={feedback} onChange={setFeedback} rows={4} maxLength={160}/>
        </Screen>
    );
}

/** The levels in the order their places show, the students without one last. */
const LEVEL_ORDER = [...STUDENT_LEVELS].reverse();
/** How many places each level shows: the best five, for the prizes. */
const TOP = 5;

/**
 * The best five of each level (bloques mix levels, and each level has its prizes), by the average of
 * their solos: for everyone at the school once the función's evaluations have closed, and for the
 * directors (`live`) as the scores come in. The reader's own (or their children's) are marked.
 */
export function RankingSection({showcase, mine = [], live = false}: { showcase: Showcase; mine?: string[]; live?: boolean }) {
    const router = useRouter();
    const rows = ranking(showcase, studentShort, live);
    if (rows.length === 0) return null;
    // One level at a time, picked from the heading ("Los mejores · Avanzado ▾"), kept in the URL.
    const levels = [...LEVEL_ORDER, undefined].filter(level => rows.some(row => row.level === level));
    const key = (level: StudentLevel | undefined) => level ?? 'none';
    const level = levels.find(item => key(item) === router.query.get('level')) ?? levels[0];
    const shown = rows.filter(row => row.level === level && row.place <= TOP);
    return (
        <>
            <h2 className="section-title heading-pick">{t('eval.best')}
                <MenuText id="ranking-level" label={t('level.title')} value={key(level)}
                          options={levels.map(item => ({value: key(item), label: item ? levelText(item) : t('level.none')}))}
                          onChange={value => router.replace(router.withQuery('level', value))}/>
            </h2>
            {live && <p className="small">{t('eval.liveRanking', {when: dayLong(addDays(evaluationsClose(showcase), 1))})}</p>}
            <ol className="list">
                {shown.map(row => (
                    <li key={row.student} className={mine.includes(row.student) ? 'list-row list-row-mine' : 'list-row'}>
                        <span className="rank num">{row.place}</span>
                        <span className="grow list-row-title">{personName(row.name)}</span>
                        <span className="strong num">{row.average.toFixed(1)}</span>
                    </li>
                ))}
            </ol>
        </>
    );
}

/** A student's (or guardian's children's) own results: per solo, each criterion's average and the feedback. */
export function MyResultsSection({showcase, students}: { showcase: Showcase; students: string[] }) {
    const solos = students.flatMap(student => soloResults(showcase, student).map(result => ({student, result})));
    if (solos.length === 0) return null;
    return (
        <>
            <h2 className="section-title">{t('eval.yourResults')}</h2>
            <div className="card-grid">
                {solos.map(({student, result}) => {
                    const found = performerById(result.performerId);
                    const values = Object.values(result.scores);
                    const overall = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
                    return (
                        <article key={result.performerId} className="card">
                            <span className="strong">{students.length > 1 ? `${studentShort(student)} · ` : ''}{found?.performer.piece ?? showcase.name}</span>
                            <span className="small">{t('eval.overall', {avg: overall.toFixed(1)})}</span>
                            <ul className="list">
                                {Object.entries(result.scores).sort(([a], [b]) => CRITERIA.findIndex(item => item.id === a) - CRITERIA.findIndex(item => item.id === b)).map(([criterion, value]) => (
                                    <li key={criterion} className="list-row">
                                        <span className="grow">{criterionName(criterionById(criterion))}</span>
                                        <span className="strong num">{value.toFixed(1)}</span>
                                    </li>
                                ))}
                            </ul>
                            {result.feedback.length > 0 && <span className="label">{t('eval.feedbackFor')}</span>}
                            {result.feedback.map((text, index) => <p key={index} className="small quote">{text}</p>)}
                        </article>
                    );
                })}
            </div>
        </>
    );
}

/** On a student's (or guardian's) Home, for a month after: their función's results are ready. */
export function ResultsCard({role}: { role: 's' | 'g' }) {
    const router = useRouter();
    const showcase = recentResults(BOARD_READERS[role] ?? [])[0];
    if (!showcase) return null;
    return (
        <ShowcaseCard label={t('eval.resultsReady')} name={showcase.name} sub={t('eval.resultsSub')} onClick={() => router.navigate(`/${role}/showcase/${showcase.id}`)}/>
    );
}

/**
 * The directors' view on a función: while evaluations are open, how far they are; and from its first
 * bloque, the ranking as it comes in (prizes are given on the last day) and every piece of feedback
 * with who wrote it, each of which they can hide before the students read it.
 */
export function DirectorEvaluations({showcase}: { showcase: Showcase }) {
    const confirm = useConfirm();
    const toast = useToast();
    const [, redraw] = useState(0);
    const [problem, setProblem] = useState('');
    // Nothing to show before its first bloque starts.
    if (!showcase.slots.some(slot => slot.date <= TODAY)) return null;
    const performers = new Set(showcase.slots.flatMap(slot => slot.performers.map(performer => performer.id)));
    const open = !evaluationsClosed(showcase);
    const progress = evaluationProgress(showcase);
    if (open && progress.of === 0) return null;
    const notes = EVALUATIONS.filter(item => performers.has(item.performerId) && item.feedback);
    const toggle = async (item: Evaluation) => {
        if (!await confirm(item.hidden
            ? {title: t('eval.showTitle'), body: t('eval.showBody'), confirm: t('eval.show')}
            : {title: t('eval.hideTitle'), body: t('eval.hideBody'), confirm: t('eval.hide'), danger: true})) return;
        const refused = await hideFeedback(item, !item.hidden);
        if (refused) return setProblem(refused);
        toast(t(item.hidden ? 'eval.hidden' : 'eval.shown'));
        redraw(n => n + 1);
    };
    return (
        <>
            {open && (
                <>
                    <h2 className="section-title">{t('eval.title')}</h2>
                    <p className="small">{t('eval.progress', {done: progress.done, of: progress.of, when: dayLong(evaluationsClose(showcase))})}</p>
                </>
            )}
            <RankingSection showcase={showcase} live={open}/>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            {notes.length > 0 && (
                <>
                    <h2 className="section-title">{t('eval.feedbackTitle')}</h2>
                    <p className="small">{t('eval.feedbackHow')}</p>
                    {/* A long list scrolls in its own box, so the screen below it stays in reach. */}
                    <ul className="list list-max-5">
                        {notes.map(item => {
                            const found = performerById(item.performerId);
                            return (
                                <li key={item.id} className="list-row">
                                    <span className="grow">
                                        <span className="list-row-title">{found ? personName(performerName(found.performer)) : ''}</span>
                                        <span className={item.hidden ? 'small strike' : 'small'}>{item.feedback}</span>
                                        <span className="list-row-sub">{t('eval.by', {name: personName(teacherName(item.evaluator))})}</span>
                                        {item.hidden && <Chip>{t('eval.hiddenChip')}</Chip>}
                                    </span>
                                    <button type="button" className={item.hidden ? 'btn btn-secondary btn-sm' : 'btn btn-danger-outline btn-sm'}
                                            onClick={() => void toggle(item)}>{t(item.hidden ? 'eval.show' : 'eval.hide')}</button>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}
        </>
    );
}

/**
 * A school's evaluation criteria: the defaults it kept and its own, in order. Removing one stops it
 * being scored from now on; evaluations already made keep it.
 */
export function CriteriaScreen() {
    const router = useRouter();
    const confirm = useConfirm();
    const toast = useToast();
    const school: SchoolId = currentSchool();
    const [list, setList] = useEntryState<{ id?: string; name?: string }[]>('criteria', criteriaOf(school).map(item => ({id: item.id, name: item.name})));
    const [draft, setDraft] = useEntryState('criterionDraft', '');
    const [problem, setProblem] = useState('');
    const label = (item: { id?: string; name?: string }) => item.id ? criterionName(criterionById(item.id)) || item.name || '' : item.name ?? '';
    const changed = JSON.stringify(list) !== JSON.stringify(criteriaOf(school).map(item => ({id: item.id, name: item.name})));
    const add = () => {
        const name = draft.trim();
        if (!name || list.length >= 15 || list.some(item => label(item).toLowerCase() === name.toLowerCase())) return;
        setList([...list, {name}]);
        setDraft('');
    };
    return (
        <Screen title={t('eval.criteriaTitle')} back="/d/showcases" nav={false}
                footer={<>
                    {list.length === 0 && <p className="hint center">{t('eval.criteriaNeedOne')}</p>}
                    <button type="button" className="btn btn-lg" disabled={!changed || list.length === 0} onClick={async () => {
                        if (!await confirm({title: t('eval.criteriaConfirm'), body: t('eval.criteriaConfirmBody'), confirm: t('form.saveChanges')})) return;
                        const refused = await saveCriteria(school, list);
                        if (refused) return setProblem(refused);
                        toast(t('form.saved'));
                        router.back('/d/showcases');
                    }}>{t('form.saveChanges')}</button>
                </>}>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <p className="small">{t('eval.criteriaHow')}</p>
            <ul className="list">
                {list.map((item, index) => (
                    <li key={item.id ?? `new-${index}`} className="list-row">
                        <span className="grow list-row-title">{label(item)}</span>
                        <button type="button" className="icon-btn icon-up" aria-label={t('eval.up')} disabled={index === 0}
                                onClick={() => setList(list.map((other, i) => i === index - 1 ? item : i === index ? list[index - 1] : other))}><Icon name="back"/></button>
                        <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setList(list.filter((_, i) => i !== index))}>{t('eval.remove')}</button>
                    </li>
                ))}
            </ul>
            <form className="row" onSubmit={event => {
                event.preventDefault();
                add();
            }}>
                <TextField id="criterion-new" label={t('eval.newCriterion')} autoComplete="off" value={draft} onChange={event => setDraft(event.target.value.slice(0, 60))}/>
                <button type="submit" className="btn btn-secondary" disabled={!draft.trim() || list.length >= 15}>{t('eval.add')}</button>
            </form>
        </Screen>
    );
}
