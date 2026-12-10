import {monthRange, shiftMonth} from '../../lib/months';
import {showcasesOn} from '../../mock/showcases';
import {createFreeLive, live} from '../../live/actions';
import {CARD_LOG, LIVE, LIVE_FEES} from '../../live/state';
import {currentSchool} from '../../state/school';
import {useState} from 'react';
import {t} from '../../lib/texts';
import {
    addDays,
    listOf,
    dayLong,
    dayMonth,
    dayShort,
    money,
    monthInSentence,
    monthYear,
    personName,
    time,
    timeRange,
    weekdayLetter,
    weekdayLong,
    weekdayOf,
    weekdayShort
} from '../../lib/format';
import {useRouter} from '../../lib/router';
import {
    classById,
    CLASSES,
    hasClasses,
    noClasses,
    isVacationDate,
    schoolOfClass,
    schoolOfSession,
    PROOFS,
    REVIEWED,
    roomName,
    SCHOOLS,
    sessionById,
    SESSIONS,
    sessionsOn,
    buyerName, findStudent, studentById,
    teacherName,
    TEACHERS,
    TODAY,
    NOW,
    STRESS,
    STUDENTS,
    type SchoolClass,
    type Session,
    teacherSchools,
    isPass,
    methodsFor,
    roomsHere,
    studentsHere,
    pricesHere,
    type Student,
    STAFF_ME,
    SCHOOL_PAYMENT_METHODS
} from '../../mock/data';
import {Screen} from '../../ui/Screen';
import {useWide} from '../../ui/media';
import {
    Avatar,
    Carousel,
    Check,
    DateField,
    Empty,
    ListRow,
    MoneyField,
    NumberField,
    SearchField,
    Segmented,
    SelectField,
    TextField,
    TimeField,
    useQueryIndex,
} from '../../ui/Fields';
import {Icon} from '../../ui/Icon';
import {Sheet, useConfirm, useSheetRoute, useToast} from '../../ui/Layers';
import {resultsToDo} from '../shared/Reviews';
import {
    DoneMessage,
    DotLegend,
    GrowthPausedBanner,
    NoClassesBanner,
    ProofChip,
    ProofImage,
    SessionCard,
    SessionBody,
    sessionDot,
    ShowcaseCard
} from '../shared/pieces';
import {billingOf, directorGrowthPaused} from '../../mock/admin';
import {byOldest, isDefaultMethod, schoolMethods, waitingOverADay, type PaymentMethod} from '../../mock/data';
import {savePaymentMethods} from '../../mock/changes';
import {trackEvent} from '../../lib/analytics';
import {SummaryView} from './Insights';
import {paymentState, payRule, periodsOf, teacherPay} from '../../mock/pay';
import {coversText, methodText, planText, LOG_TEXT} from '../shared/labels';
import {
    cancelSession,
    changeTeacher,
    createClass,
    decideProof,
    FEES_DONE,
    GROWN,
    SEEN,
    termsState,
    editClass,
    endClass,
    giveToSubstitute,
    moveSession,
    teacherOf,
    type ClassFields
} from '../../mock/changes';
import {Banner, Chip, Progress, Parts} from '../../ui/Display';
import {NEW_SCHOOL, SAMPLE_IDS} from '../../mock/samples';

/** Director screens, part 1: dashboard, calendar (month and weekly plan), payments. Ana Torres, Colibrí. */

export function Dashboard() {
    const router = useRouter();
    const platformBilling = billingOf(currentSchool());
    const billingDue = platformBilling.billing === 'late'
        ? t('billing.overdue', {month: platformBilling.due ? monthInSentence(platformBilling.due.month) : ''})
        : platformBilling.billing === 'soon'
            ? t('billing.dueSoon', {when: platformBilling.due ? dayMonth(platformBilling.due.on) : ''})
            : '';
    const today = sessionsOn(TODAY).filter(hasClasses);
    // Selected at first: the session going on now, or the next one to start.
    const now = today.findIndex(session => session.end > NOW);
    const [picked, setPicked] = useQueryIndex('pick', today.length, Math.max(now, 0));
    // Each to-do lasts until it's dealt with: screenshots reviewed, the fee marked paid, the student's
    // file opened (what's only to know), the adult registration done, every student's acceptance.
    const pendingProofs = PROOFS.filter(proof => proof.school === currentSchool() && proof.state === 'uploaded' && !isPass(proof.method) && !REVIEWED.has(proof.id));
    const oldestPendingProof = [...pendingProofs].sort(byOldest)[0];
    const colibri = currentSchool() === 'colibri';
    const here = studentsHere();
    const newOnes = here.filter(s => s.newEnrollment && !SEEN.has(`new:${s.id}`));
    const feesOwed = here.filter(s => s.feeOwed && s.status === 'active' && !FEES_DONE.has(s.id));
    const fee = pricesHere().find(price => price.kind === 'fee')?.amount ?? 0;
    const lastClosed = periodsOf(payRule(currentSchool())).find(period => !period.current);
    const payStates = lastClosed ? TEACHERS.filter(teacher => teacher.status === 'active' && teacherSchools(teacher).includes(currentSchool()) && teacherPay(teacher.id, currentSchool(), lastClosed).amount > 0)
        .map(teacher => ({teacher, state: paymentState(teacher.id, currentSchool(), lastClosed.from)})) : [];
    const flaggedPay = payStates.filter(row => row.state === 'flagged');
    const unpaidPay = payStates.filter(row => row.state === 'unpaid');
    const noTeacher = CLASSES.filter(item => schoolOfClass(item) === currentSchool() && !item.teacher && item.until >= TODAY);
    const todos: { title: string; sub: string; to: string; chip?: JSX.Element }[] = [
        ...(pendingProofs.length ? [{
            title: t('todo.proofs', {n: pendingProofs.length}),
            sub: oldestPendingProof
                ? t('todo.proofOldest', {
                    name: personName(studentById(oldestPendingProof.student).name),
                    when: dayMonth(oldestPendingProof.sent)
                })
                : '',
            to: `/d/payments/review/${oldestPendingProof?.id ?? pendingProofs[0].id}`,
            // The count is in the title (and on the bottom bar): the chip only says when they've waited over a day.
            chip: oldestPendingProof && waitingOverADay(oldestPendingProof) ? <Chip tone="warning">{t('review.waitingOver24h')}</Chip> : undefined
        }] : []),
        // Classes set up before their teacher joined: each waits until the director gives it to one who accepted.
        ...(noTeacher.length ? [{
            title: t('todo.noTeacher', {n: noTeacher.length}),
            sub: noTeacher.map(item => item.name).join(' · '),
            to: '/d/calendar?tab=plan'
        }] : []),
        ...(flaggedPay.length ? [{
            title: t('todo.payFlagged', {n: flaggedPay.length}),
            sub: flaggedPay.map(row => personName(row.teacher.name)).join(' · '),
            to: `/d/teachers/${flaggedPay[0].teacher.id}/pay?period=${lastClosed?.from}`
        }] : []),
        ...(unpaidPay.length ? [{
            title: t('todo.payTeachers', {n: unpaidPay.length}),
            sub: lastClosed ? t('pay.periodPaid', {
                from: Number(lastClosed.from.slice(8)),
                to: dayMonth(lastClosed.to),
                payday: dayMonth(lastClosed.payday)
            }) : '',
            to: '/d/teacher-payments'
        }] : []),
        ...(!colibri || FEES_DONE.has('hector') ? [] : [{
            title: t('todo.fee', {n: 1}),
            sub: `Héctor Navarro · ${money(800)}`,
            to: '/d/payments?tab=fees'
        }]),
        ...(!colibri || SEEN.has('over:regina') ? [] : [{
            title: t('todo.overPlan', {n: 1}),
            sub: t('todo.overPlanSub', {name: personName(studentById(SAMPLE_IDS.overPlan).name), count: '5 / 4'}),
            to: '/d/students/regina'
        }]),
        // The other schools' to-dos come from their own records.
        ...(!colibri && feesOwed.length ? [{
            title: t('todo.fee', {n: feesOwed.length}),
            sub: `${feesOwed.map(s => personName(s.name)).join(' · ')} · ${money(fee)}`,
            to: '/d/payments?tab=fees'
        }] : []),
        ...(colibri ? [] : here.filter(s => s.overPlan && !SEEN.has(`over:${s.id}`)).map(s => ({
            title: t('todo.overPlan', {n: 1}),
            sub: t('todo.overPlanSub', {name: personName(s.name), count: s.overPlan ?? ''}),
            to: `/d/students/${s.id}`
        }))),
        ...(!colibri || SEEN.has('card:sofia') ? [] : [{
            title: t('todo.cardChanged', {n: 1}),
            sub: t('todo.cardChangedSub', {
                name: personName(studentById(SAMPLE_IDS.cardChanged).name),
                when: dayMonth('2026-11-24')
            }),
            to: '/d/students/sofia?tab=log'
        }]),
        ...[...GROWN].map(id => ({
            title: t('todo.deleteMinor', {name: personName(studentById(id).name)}),
            sub: t('todo.deleteMinorSub'),
            to: `/d/students/${id}/delete`
        })),
        ...(!colibri || GROWN.has('emilio') ? [] : [{
            title: t('todo.turns18', {n: 1}),
            sub: t('todo.turns18Sub', {
                name: personName(studentById(SAMPLE_IDS.turns18).name),
                when: dayMonth('2026-11-29')
            }),
            to: '/d/students/emilio'
        }]),
        // The real data's card changes, each until the director opens that student's change history.
        ...(LIVE.on ? here.filter(s => s.cardChangedOn && !SEEN.has(`card:${s.id}`)).map(s => ({
            title: t('todo.cardChanged', {n: 1}),
            // What changed last, in the history's own words.
            sub: t('todo.cardChangedWhat', {
                name: personName(s.name),
                what: t(LOG_TEXT[CARD_LOG.find(item => item.student === s.id && item.school === currentSchool())?.change ?? 'card']).toLowerCase(),
                when: dayMonth(s.cardChangedOn ?? TODAY)
            }),
            to: `/d/students/${s.id}?tab=log`
        })) : []),
        ...(newOnes.length ? [{
            title: t('todo.newEnrollments', {n: newOnes.length}),
            sub: t('todo.newEnrollmentsSub', {names: newOnes.map(s => `${personName(s.name)} (${s.newEnrollment?.what})`).join(' · ')}),
            to: '/d/students?new=1'
        }] : []),
        ...resultsToDo(),
        ...(termsState().waiting.length ? [{
            title: t('todo.terms', {n: termsState().version}),
            sub: t('todo.termsSub', {done: termsState().accepted, of: termsState().students}),
            to: '/d/terms',
            chip: <Chip tone="terms">{termsState().waiting.length}</Chip>
        }] : []),
        ...(STRESS && colibri ? STUDENTS.filter(student => student.id.startsWith('st')).filter(student => !SEEN.has(`${Number(student.id.slice(2)) % 2 ? 'card' : 'new'}:${student.id}`)).map(student => Number(student.id.slice(2)) % 2
            ? {
                title: t('todo.cardChanged', {n: 1}),
                sub: t('todo.cardChangedSub', {name: personName(student.name), when: dayMonth('2026-11-25')}),
                to: `/d/students/${student.id}?tab=log`
            }
            : {
                title: t('todo.newEnrollments', {n: 1}),
                sub: t('todo.newEnrollmentsSub', {names: personName(student.name)}),
                to: `/d/students/${student.id}`
            }) : []),
    ];
    // A wide desktop window shows every session of the day as a tile, beside the to-dos.
    const wide = useWide();
    // The first few to-dos on the dashboard; the rest in a popup, so today's sessions stay near the top.
    const allTodos = useSheetRoute('todos');
    const FEW = 6;
    const view = router.query.get('view') === 'summary' ? 'summary' : 'today';
    const steps = setupSteps();
    const setup = {done: steps.filter(step => step.done).length, of: steps.length};
    const sessionExtra = (session: Session) => <span className="small strong">{session.checkedIn !== undefined
        ? t('schedule.arrived', {n: session.checkedIn, of: session.expected ?? 0})
        : t('schedule.expected', {n: session.expected ?? 0})}</span>;
    return (
        <Screen title={t('dash.title')} subtitle={[SCHOOLS[currentSchool()].name, dayLong(TODAY)]} wide>
            {billingDue && (
                <Banner tone={platformBilling.billing === 'late' ? 'error' : 'warning'}>
                    <span
                        className="strong">{platformBilling.billing === 'late' ? t('billing.overdueTitle') : t('billing.dueSoonTitle')}</span>
                    <span className="small">{billingDue}</span>
                </Banner>
            )}
            <Segmented label={t('dash.title')} value={view}
                       onChange={value => router.replace(router.withQuery('view', value === 'today' ? null : value))}
                       options={[{value: 'today', label: t('dash.viewToday')}, {
                           value: 'summary',
                           label: t('dash.viewSummary')
                       }]}/>
            {view === 'summary' ? <SummaryView/> : (
                <>
                    {/* A school still setting up: its first steps stay one tap away until they're all done. */}
                    {LIVE.on && setup.done < setup.of && (
                        <button type="button" className="card card-accent" onClick={() => router.navigate('/d/setup')}>
                            <span className="strong">{t('setup.title')}</span>
                            <span className="small">{t('setup.progress', {done: setup.done, of: setup.of})}</span>
                            <Progress value={setup.done} max={setup.of}/>
                        </button>
                    )}
                    {/* A función day: checking and selling tickets one tap away, not under More. */}
                    {showcasesOn(TODAY).map(({showcase, slots}) => (
                        <article key={showcase.id} className="card card-showcase">
                            <button type="button" className="card-link"
                                    onClick={() => router.navigate(`/d/showcases/${showcase.id}?tab=tickets`)}>
                                <span className="small"><Icon name="star" size={12}/> {t('dash.showcaseToday')}</span>
                                <span className="strong">{showcase.name}</span>
                                <span
                                    className="small">{`${timeRange(slots[0].start, slots.at(-1)?.end ?? slots[0].end)} · ${t('showcase.slotsCount', {n: slots.length})}`}</span>
                            </button>
                            {showcase.ticketPrice !== undefined && (
                                <div className="btn-row">
                                    <button type="button" className="btn"
                                            onClick={() => router.navigate(`/d/showcases/${showcase.id}/door`)}>
                                        <Icon name="scan"/>{t('tickets.scan')}</button>
                                    <button type="button" className="btn btn-secondary"
                                            onClick={() => router.navigate(`/d/showcases/${showcase.id}?${new URLSearchParams({
                                                tab: 'tickets',
                                                sheet: 'sell'
                                            })}`)}>
                                        <Icon name="plus"/>{t('btn.sell')}</button>
                                </div>
                            )}
                        </article>
                    ))}
                    <div className="columns">
                        <section className="column">
                            <div className="section-head">
                                <h2 className="section-title">{t('dash.today', {n: today.length})}</h2>
                            </div>
                            {wide ? (
                                <div className="tile-grid">
                                    {today.map(session => (
                                        <button key={session.id} type="button" className="carousel-card"
                                                onClick={() => router.navigate(`/d/session/${session.id}`)}>
                                            <SessionBody session={session} extra={sessionExtra(session)}/>
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <Carousel label={t('dash.today', {n: today.length})} items={today} selected={picked}
                                          onSelect={setPicked} keyOf={session => session.id}
                                          onOpen={index => router.navigate(`/d/session/${today[index].id}`)}
                                          openOnTap
                                          render={session => <SessionBody session={session}
                                                                          extra={sessionExtra(session)}/>}/>
                            )}
                        </section>
                        <section className="column">
                            <h2 className="section-title">{t('dash.todoN', {n: todos.length})}</h2>
                            <ul className="list">
                                {todos.slice(0, FEW).map((todo, index) => (
                                    <ListRow key={index} fixed title={todo.title} sub={todo.sub} right={todo.chip}
                                             onClick={() => router.navigate(todo.to)}/>
                                ))}
                                {todos.length > FEW && (
                                    <ListRow title={t('dash.moreTodos', {n: todos.length - FEW})}
                                             onClick={() => allTodos.show()}/>
                                )}
                            </ul>
                        </section>
                    </div>
                    <Sheet open={allTodos.open} onClose={allTodos.close} title={t('dash.todoN', {n: todos.length})}
                           tall>
                        <p className="hint">{t('dash.todosHow')}</p>
                        <ul className="list">
                            {todos.map((todo, index) => (
                                <ListRow key={index} fixed title={todo.title} sub={todo.sub} right={todo.chip}
                                         onClick={() => router.navigate(todo.to)}/>
                            ))}
                        </ul>
                    </Sheet>
                </>
            )}
        </Screen>
    );
}

/**
 * The school's payment methods: transfer or deposit, terminal and cash always; card, TotalPass and
 * Wellhub when it takes them; and any of its own (a name the director types).
 */
export function PaymentMethods() {
    const router = useRouter();
    const toast = useToast();
    const school = currentSchool();
    const [methods, setMethods] = useState<PaymentMethod[]>(() => schoolMethods(school).map(method => ({...method})));
    const [custom, setCustom] = useState('');
    const add = () => {
        const label = custom.trim();
        // A name already listed (a known method in the reader's language, or one of the school's) turns that one on.
        const same = methods.find(method => methodText(school, method.key).toLocaleLowerCase() === label.toLocaleLowerCase());
        const slug = label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const key = same?.key ?? `custom-${slug || Date.now()}`;
        setMethods(list => list.some(method => method.key === key)
            ? list.map(method => method.key === key ? {...method, enabled: true} : method)
            : [...list, {key, label, enabled: true}]);
        setCustom('');
    };
    return (
        <Screen title={t('paymentMethods.title')} back="/d/more" nav={false}
                footer={<button type="button" className="btn btn-lg" onClick={() => {
                    savePaymentMethods(methods);
                    toast(t('paymentMethods.saved'));
                    router.back('/d/more');
                }}>{t('form.saveChanges')}</button>}>
            <p className="hint">{t('paymentMethods.intro')}</p>
            {methods.map(method => (
                <Check key={method.key} id={`pm-${method.key}`} label={methodText(school, method.key)}
                       checked={method.enabled}
                       disabled={isDefaultMethod(method.key)}
                       onChange={enabled => setMethods(list => list.map(item => item.key === method.key ? {
                           ...item,
                           enabled
                       } : item))}
                       hint={isDefaultMethod(method.key) ? t('paymentMethods.defaultHint') : undefined}/>
            ))}
            <h2 className="section-title">{t('paymentMethods.other')}</h2>
            <TextField id="pm-custom" label={t('paymentMethods.customName')} value={custom}
                       onChange={event => setCustom(event.target.value)}
                       placeholder={t('paymentMethods.customPlaceholder')}/>
            <button type="button" className="btn btn-secondary" disabled={custom.trim().length < 2} onClick={add}>
                <Icon name="plus"/>{t('paymentMethods.add')}
            </button>
        </Screen>
    );
}

/**
 * A new school's first steps, in the order they depend on each other: the terms (students can't be
 * registered without them), rooms and teachers (a class needs both), prices (a class's payment
 * options take them), the classes in Plan, then the students. Each row opens its screen and shows
 * whether it's done; the sample school (Colibrí) has them all done, `?new=1` shows a new one.
 */
export function setupSteps(fresh = false): { title: string; sub: string; to: string; done: boolean }[] {
    // The live school's own state; the prototype's sample school has them all done (`fresh`: none).
    const school = currentSchool();
    const classes = CLASSES.filter(item => schoolOfClass(item) === school).length > 0;
    const real = {
        terms: termsState().version > 0,
        rooms: roomsHere().some(room => !room.archived),
        // A class needs whoever gives it: a teacher invited, or the director teaching it.
        teachers: classes || TEACHERS.some(teacher => !teacher.director && teacher.status !== 'inactive' && teacherSchools(teacher).includes(school)),
        methods: Boolean(SCHOOL_PAYMENT_METHODS[school]?.length),
        prices: pricesHere().length > 0,
        classes,
        students: studentsHere().length > 0,
    };
    const done = (key: keyof typeof real) => LIVE.on ? real[key] : !fresh;
    return [
        {title: t('setup.terms'), sub: t('setup.termsSub'), to: '/d/terms', done: done('terms')},
        {title: t('setup.rooms'), sub: t('setup.roomsSub'), to: '/d/rooms', done: done('rooms')},
        {title: t('setup.teachers'), sub: t('setup.teachersSub'), to: '/d/teachers', done: done('teachers')},
        {title: t('setup.paymentMethods'), sub: t('setup.paymentMethodsSub'), to: '/d/payment-methods', done: done('methods')},
        {title: t('setup.prices'), sub: t('setup.pricesSub'), to: '/d/prices', done: done('prices')},
        {title: t('setup.classes'), sub: t('setup.classesSub'), to: '/d/calendar?tab=plan', done: done('classes')},
        {title: t('setup.students'), sub: t('setup.studentsSub'), to: '/d/register', done: done('students')},
    ];
}

export function Setup() {
    const router = useRouter();
    const fresh = router.query.get('new') === '1';
    const steps = setupSteps(fresh);
    const done = steps.filter(step => step.done).length;
    const next = steps.findIndex(step => !step.done);
    return (
        <Screen title={t('setup.title')} subtitle={fresh && !LIVE.on ? NEW_SCHOOL : SCHOOLS[currentSchool()].name} back="/d/home"
                nav={false}
                footer={next >= 0
                    ? <button type="button" className="btn btn-lg"
                              onClick={() => router.navigate(steps[next].to)}>{t('setup.next', {step: steps[next].title})}</button>
                    : <button type="button" className="btn btn-lg"
                              onClick={() => router.back('/d/home')}>{t('setup.toDashboard')}</button>}>
            <div className="card">
                <div className="row"><span className="strong">{t('setup.progress', {done, of: steps.length})}</span>
                </div>
                <Progress value={done} max={steps.length}/>
                <span className="small muted">{t('setup.body')}</span>
            </div>
            <ul className="list">
                {steps.map((step, index) => (
                    <ListRow key={step.to} title={step.title} sub={step.sub}
                             left={<span className={step.done ? 'avatar avatar-ok' : 'avatar'}>{step.done ?
                                 <Icon name="check" size={18}/> : index + 1}</span>}
                             right={index === next ? <Chip tone="outline">{t('setup.now')}</Chip> : undefined}
                             onClick={() => router.navigate(step.to)}/>
                ))}
            </ul>
        </Screen>
    );
}

// ---- Calendar: Mes (what happens) and Planear (the weekly pattern) ----

export function Calendar() {
    const router = useRouter();
    const tab = router.query.get('tab') === 'plan' ? 'plan' : 'month';
    return (
        <Screen title={t('cal.title')} subtitle={SCHOOLS[currentSchool()].name} wide
                footer={tab === 'plan' ? (
                    <div className="btn-row">
                        <button type="button" className="btn btn-secondary btn-lg"
                                disabled={directorGrowthPaused(currentSchool())}
                                title={directorGrowthPaused(currentSchool()) ? t('billing.growthPaused') : undefined}
                                onClick={() => router.navigate('/d/activity/new?kind=free')}>
                            <Icon name="plus"/>{t('plan.addFreeShort')}
                        </button>
                        <button type="button" className="btn btn-lg" disabled={directorGrowthPaused(currentSchool())}
                                title={directorGrowthPaused(currentSchool()) ? t('billing.growthPaused') : undefined}
                                onClick={() => router.navigate('/d/activity/new')}>
                            <Icon name="plus"/>{t('plan.addShort')}
                        </button>
                    </div>
                ) : undefined}>
            <Segmented label={t('cal.view')} value={tab}
                       onChange={value => router.replace(router.withQuery('tab', value === 'month' ? null : value))}
                       options={[{value: 'month', label: t('cal.month')}, {value: 'plan', label: t('cal.plan')}]}/>
            {tab === 'month' ? <MonthView/> : <PlanView/>}
        </Screen>
    );
}

/** Is the session over? Past sessions only offer their attendance: there's nothing left to change. */
const isPast = (session: Session) => session.date < TODAY || (session.date === TODAY && session.end <= NOW);

/** The month: every session by day (vacations and función days marked), and the day picked beside it. */
function MonthView() {
    const router = useRouter();
    const day = router.query.get('day') ?? TODAY;
    const onlyMine = router.query.get('mine') === '1';
    // A director who teaches: their own sessions, or ones they cover.
    const isMine = (session: Session) => teacherOf(session) === STAFF_ME.d || session.substitute === STAFF_ME.d;
    // A day without classes (vacation, función) lists none: the day says why, with the función's card.
    const on = (date: string) => sessionsOn(date).filter(session => hasClasses(session) && (!onlyMine || isMine(session)));
    const sheet = useSheetRoute('session');
    const first = `${day.slice(0, 7)}-01`;
    const lead = weekdayOf(first) - 1;
    const cells = Array.from({length: 42}, (_, i) => addDays(first, i - lead)).filter((date, i) => i < 35 || date.startsWith(first.slice(0, 7)));
    const goMonth = (iso: string) => router.replace(router.withQuery('day', iso === TODAY.slice(0, 7) + '-01' ? TODAY : iso));
    const open = sheet.item ? sessionById(sheet.item) : null;
    // A day: why there are no classes (if so), its función's card, and its sessions.
    const dayBody = (date: string) => {
        const list = on(date);
        return (
            <>
                <NoClassesBanner school={currentSchool()} date={date}/>
                {showcasesOn(date).map(({showcase, slots}) => (
                    <ShowcaseCard key={showcase.id} label={t('showcase.chip')} name={showcase.name}
                                  sub={`${timeRange(slots[0].start, slots.at(-1)?.end ?? slots[0].end)} · ${t('showcase.slotsCount', {n: slots.length})}`}
                                  onClick={() => router.navigate(`/d/showcases/${showcase.id}`)}/>
                ))}
                {list.length === 0 && showcasesOn(date).length === 0 && !noClasses(currentSchool(), date) &&
                    <Empty>{t('cal.noSessions')}</Empty>}
                {list.map(session => (
                    <SessionCard key={session.id} session={session} onClick={() => sheet.show(session.id)}
                                 extra={(isPast(session) && session.status !== 'cancelled') || isMine(session) ? (
                                     <span className="wrap">
                                         {isMine(session) && <Chip tone="outline">{t('cal.yours')}</Chip>}
                                         {isPast(session) && session.status !== 'cancelled' &&
                                             <Chip>{t('cal.past')}</Chip>}
                                     </span>
                                 ) : undefined}/>
                ))}
            </>
        );
    };

    return (
        <div className="columns">
            <section className="column">
                <div className="row">
                <span className="month-nav">
                    <button type="button" className="icon-btn" aria-label={t('schedule.prevMonth')}
                            disabled={first <= monthRange().min}
                            onClick={() => goMonth(shiftMonth(first, -1))}><Icon name="back"/></button>
                    <span className="big">{monthYear(first)}</span>
                    <button type="button" className="icon-btn" aria-label={t('schedule.nextMonth')}
                            disabled={first >= monthRange().max}
                            onClick={() => goMonth(shiftMonth(first, 1))}><Icon name="chevron"/></button>
                </span>
                    <button type="button" className="chip-toggle" aria-pressed={onlyMine} aria-label={t('cal.mine')}
                            title={t('cal.mine')}
                            onClick={() => router.replace(router.withQuery('mine', onlyMine ? null : '1'))}>
                        {t('cal.mineShort')}
                    </button>
                </div>


                <div className="month" role="group" aria-label={monthYear(first)}>
                    {[1, 2, 3, 4, 5, 6, 7].map(w => <span key={w} className="month-head"
                                                          aria-hidden="true">{weekdayShort(w).slice(0, 2)}</span>)}
                    {cells.map(date => {
                        const sessions = on(date);
                        const out = !date.startsWith(first.slice(0, 7));
                        const vacation = isVacationDate(currentSchool(), date);
                        return (
                            <button key={date} type="button" aria-pressed={date === day} data-out={out}
                                    data-today={date === TODAY}
                                    data-vacation={vacation || undefined}
                                    aria-label={`${dayLong(date)}: ${t('cal.nSessions', {n: sessions.length})}${vacation ? `, ${t('legend.vacation')}` : ''}`}
                                    onClick={() => router.replace(router.withQuery('day', date))}>
                                {Number(date.slice(8))}
                                <span className="dots">
                                {vacation && <i data-kind="vacation"/>}
                                    {showcasesOn(date).length > 0 && <i data-kind="showcase"/>}
                                    {sessions.slice(0, 4).map(session => (
                                        <i key={session.id} data-kind={sessionDot(session)}/>
                                    ))}
                            </span>
                            </button>
                        );
                    })}
                </div>
                <DotLegend showcase/>
            </section>
            <section className="column">
                <h2 className="section-title">{dayLong(day)}</h2>
                {dayBody(day)}
            </section>
            <Sheet open={sheet.open} onClose={sheet.close} title={open ? classById(open.classId).name : ''}>
                {open && (
                    <>
                        <NoClassesBanner school={currentSchool()} date={open.date}/>
                        <p className="muted">{dayLong(open.date)} · {timeRange(open.start, open.end)} · {roomName(open.room)}</p>
                        <p>{open.substitute ? t('session.givenBy', {name: teacherName(open.substitute)}) : teacherName(teacherOf(open))}</p>
                        {open.status === 'cancelled' ? (
                            <Banner>{t('cal.isCancelled')}</Banner>
                        ) : isPast(open) ? (
                            <>
                                <p className="hint">{t('cal.pastHint')}</p>
                                <ul className="list">
                                    <ListRow left={<Icon name="people"/>} title={t('cal.attendance')}
                                             sub={t('cal.attendanceSub')}
                                             onClick={() => router.navigate(`/d/session/${open.id}`)}/>
                                </ul>
                            </>
                        ) : (
                            <>
                                <ul className="list">
                                    <ListRow left={<Icon name="qr"/>} title={t('cal.openSession')}
                                             sub={t('cal.sessionSub')}
                                             onClick={() => router.navigate(`/d/session/${open.id}`)}/>
                                </ul>
                                {/* Once or from now on: the two ways a director thinks of a change, each with its own rows. */}
                                <h3 className="section-title">{t('cal.onlyThis', {when: dayMonth(open.date)})}</h3>
                                <ul className="list">
                                    <ListRow left={<Icon name="clock"/>} title={t('cal.move')} sub={t('cal.moveSub')}
                                             onClick={() => router.navigate(`/d/move/${open.id}`)}/>
                                    <ListRow left={<Icon name="swap"/>} title={t('cal.substitute')}
                                             sub={t('cal.substituteSub')}
                                             onClick={() => router.navigate(`/d/substitute/${open.id}`)}/>
                                    <ListRow left={<span className="text-danger"><Icon name="close"/></span>}
                                             title={<span className="text-danger">{t('cal.cancel')}</span>}
                                             sub={t('cal.cancelSub')}
                                             onClick={() => router.navigate(`/d/cancel/${open.id}`)}/>
                                </ul>
                                {classById(open.classId).kind === 'weekly' && (
                                    <>
                                        <h3 className="section-title">{t('cal.fromThis', {when: dayMonth(open.date)})}</h3>
                                        <ul className="list">
                                            <ListRow left={<Icon name="repeat"/>} title={t('cal.editPattern')}
                                                     sub={t('cal.editPatternSub')}
                                                     onClick={() => router.navigate(`/d/activity/${open.classId}?since=${open.date}`)}/>
                                            <ListRow left={<Icon name="people"/>} title={t('cal.newTeacher')}
                                                     sub={t('cal.newTeacherSub')}
                                                     onClick={() => router.navigate(`/d/substitute/${open.id}?all=1`)}/>
                                            <ListRow left={<span className="text-danger"><Icon name="trash"/></span>}
                                                     title={<span className="text-danger">{t('cal.endClass')}</span>}
                                                     sub={t('cal.endClassSub')}
                                                     onClick={() => router.navigate(`/d/activity/${open.classId}/end?last=${open.date}&via=cal`)}/>
                                        </ul>
                                    </>
                                )}
                            </>
                        )}
                    </>
                )}
            </Sheet>
        </div>
    );
}

function PlanView() {
    const router = useRouter();
    const [query, setQuery] = useState('');
    const ours = CLASSES.filter(item => item.kind === 'weekly' && schoolOfClass(item) === currentSchool());
    const matches = (item: typeof ours[number]) => [item.name, teacherName(item.teacher), ...item.slots.map(slot => roomName(slot.room))]
        .some(text => text.toLowerCase().includes(query.trim().toLowerCase()));
    const weekly = ours.filter(matches);
    const many = ours.length > 15;
    const onlyDay = Number(router.query.get('wd')) || 0;
    const free = SESSIONS.filter(session => classById(session.classId).kind === 'free' && schoolOfSession(session) === currentSchool());
    return (
        <>
            <p className="small">{t('plan.intro')}</p>
            {ours.length > 15 && (
                <SearchField id="plan-search" label={t('plan.search')} value={query} onChange={setQuery}
                             beside={<span className="small muted">{t('plan.count', {
                                 n: weekly.filter(item => !onlyDay || item.slots.some(slot => slot.weekday === onlyDay)).length,
                                 of: ours.length
                             })}</span>}/>
            )}
            {many && (
                <div className="day-filter">
                    <span className="small muted">{t('dayFilter.label')}</span>
                    <div className="day-row" role="group" aria-label={t('dayFilter.label')}>
                        {[1, 2, 3, 4, 5, 6, 7].map(weekday => (
                            <button key={weekday} type="button" className="day-toggle"
                                    aria-pressed={onlyDay === weekday} aria-label={weekdayLong(weekday)}
                                    onClick={() => router.replace(router.withQuery('wd', onlyDay === weekday ? null : String(weekday)))}>
                                {weekdayLetter(weekday)}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {[1, 2, 3, 4, 5, 6, 7].filter(weekday => !onlyDay || weekday === onlyDay).map(weekday => {
                const slots = weekly.flatMap(item => item.slots.filter(slot => slot.weekday === weekday).map(slot => ({
                    item,
                    slot
                })))
                    .sort((a, b) => a.slot.start.localeCompare(b.slot.start));
                if (slots.length === 0) return null;
                return (
                    <section key={weekday} className="stack">
                        <h2 className="section-title">{weekdayLong(weekday)}</h2>
                        <div className="card-grid">
                            {slots.map(({item, slot}) => {
                                const overCapacity = weekday === 6 && slot.room === 's1' && item.id === 'retrato';
                                return (
                                    <div key={item.id + slot.start} className="card">
                                        <button type="button" className="list-row list-row-bare"
                                                onClick={() => router.navigate(`/d/activity/${item.id}`)}>
                                        <span className="grow">
                                            <span className="big">{item.name}</span>
                                            <span
                                                className="small">{teacherName(item.teacher)} · {roomName(slot.room)}</span>
                                            <span className="small muted">{t('plan.slotSub', {
                                                start: time(slot.start),
                                                end: time(slot.end),
                                                n: item.students,
                                                until: dayMonth(item.until)
                                            })}</span>
                                        </span>
                                            <span className="chev"><Icon name="chevron" size={18}/></span>
                                        </button>
                                        <span className="wrap">
                                        {overCapacity &&
                                            <Chip tone="warning"><Icon name="alert" size={12}/>{t('plan.capacityChip')}
                                            </Chip>}
                                            {item.ending && <Chip
                                                tone="cancelled">{t('plan.ends', {when: dayMonth(item.until)})}</Chip>}
                                            {item.from > TODAY &&
                                                <Chip>{t('plan.startsOn', {when: dayMonth(item.from)})}</Chip>}
                                            {item.inPackages && <Chip>{t('classes.inPackages')}</Chip>}
                                            {item.monthly &&
                                                <Chip>{t('classes.monthly', {amount: money(item.monthly.price)})}</Chip>}
                                            {item.perVisit && <Chip>{t('classes.perVisit')}</Chip>}
                                    </span>
                                        <button type="button" className="btn btn-secondary btn-sm self-start"
                                                disabled={directorGrowthPaused(currentSchool())}
                                                onClick={() => router.navigate(`/d/activity/new?from=${item.id}`)}>
                                            <Icon name="copy" size={18}/>{t('plan.duplicate')}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                );
            })}
            <h2 className="section-title">{t('plan.freeHours')}</h2>
            <div className="card-grid">
                {free.map(session => (
                    <SessionCard key={session.id} session={session} showDate
                                 onClick={() => router.navigate(`/d/activity/${session.classId}`)}
                                 extra={<span className="small">{t('plan.booked', {n: 3, of: 4})}</span>}/>
                ))}
            </div>
        </>
    );
}

/**
 * One activity of the plan: a class with its teacher, days and times, room, dates and maximum of
 * students. "Duplicar" opens this prefilled from another one. Students enroll themselves from
 * their app; the button turns on once everything needed is filled in.
 */
export function ActivityForm({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const copyOf = router.query.get('from');
    // A replacement for a class that ends: it starts the day after the old one's last session.
    const after = router.query.get('after');
    const starts = after ? addDays(after, 1) : TODAY;
    const source = id !== 'new' ? classById(id) : copyOf ? classById(copyOf) : null;
    const editing = id !== 'new';
    // A late platform fee pauses new classes only: an existing one can still change or end.
    const paused = !editing && directorGrowthPaused(currentSchool());
    const isGrabado = id === 'grabado';
    const [name, setName] = useState(source ? source.name : '');
    // A class can wait for its teacher ("to assign") until one accepts their invitation; one that has a teacher keeps one.
    const [teacher, setTeacher] = useState(source ? source.teacher || NO_TEACHER : '');
    // Which kind it is was chosen already: the button (Actividad or Horas libres), or the activity itself.
    const kind = router.query.get('kind') === 'free' || source?.kind === 'free' ? 'free' : 'weekly';
    const [days, setDays] = useState<number[]>((editing || after) && source ? source.slots.map(slot => slot.weekday) : []);
    // Editing a weekly class changes it from one of its next sessions on; the earlier ones stay.
    const upcoming = editing && source && kind === 'weekly' ? datesOf(source, TODAY) : [];
    const [since, setSince] = useState(router.query.get('since') ?? upcoming[0] ?? '');
    const started = editing && source ? source.from <= TODAY : false;
    const [notify, setNotify] = useState(true);
    const [from, setFrom] = useState(editing && source ? source.from : starts);
    const [until, setUntil] = useState(source && source.until > starts ? source.until : addDays(starts, 84));
    const [start, setStart] = useState(isGrabado ? '13:30' : source?.slots[0]?.start ?? '');
    const [end, setEnd] = useState(isGrabado ? '15:30' : source?.slots[0]?.end ?? '');
    const [room, setRoom] = useState(source?.slots[0]?.room ?? '');
    const [max, setMax] = useState(source?.max ? String(source.max) : '');
    // A children's class: guardians enroll their children in it (and adults don't see it).
    const [forKids, setForKids] = useState(Boolean(source?.forKids));
    const [freeDate, setFreeDate] = useState(source?.kind === 'free' ? source.from : starts);
    // The per-visit option names the methods this school takes for a visit (its own list).
    const visitMethods = listOf(methodsFor(currentSchool(), 'visit').map(value => methodText(currentSchool(), value)));
    const [pays, setPays] = useState({
        pkg: Boolean(source?.inPackages),
        monthly: Boolean(source?.monthly),
        visit: Boolean(source?.perVisit)
    });
    // A class taking a monthly plan for the first time sets its price and sessions here; later, the price changes in Prices.
    const [monthlyPrice, setMonthlyPrice] = useState('');
    const [monthlySessions, setMonthlySessions] = useState('');
    const newMonthly = pays.monthly && !source?.monthly;
    // Invited teachers give classes once they accept: until then they can't be picked, and the field says so.
    const invited = TEACHERS.filter(item => item.status === 'invited' && (item.schools ?? ['colibri']).includes(currentSchool())).map(item => personName(item.name));
    // Room capacity (rule 9, a warning only): the other classes in that room at the same time, on the same days and dates.
    const roomRow = roomsHere().find(item => item.id === room);
    const together = room && start && end ? CLASSES.filter(item => item.id !== id && schoolOfClass(item) === currentSchool() && !item.ending
        && item.from <= until && item.until >= from
        && item.slots.some(slot => slot.room === room && (kind === 'free' || days.includes(slot.weekday)) && slot.start < end && start < slot.end)) : [];
    const studentsTogether = together.reduce((sum, item) => sum + item.students, 0) + (Number(max) || 0);
    const overClasses = Boolean(roomRow?.classesAtOnce && together.length + 1 > roomRow.classesAtOnce);
    const overStudents = Boolean(roomRow?.students && together.length && studentsTogether > roomRow.students);
    const capacity = LIVE.on ? overClasses || overStudents : days.includes(6) && room === 's1' && start >= '13:00' && start < '15:00';
    // Editing: the name is the first field, so the title says what's being done and the subtitle which one.
    const title = editing ? t(kind === 'free' ? 'activity.editFreeTitle' : 'activity.editTitle') : after ? t('activity.replaceTitle') : copyOf ? t('activity.copyTitle') : t(kind === 'free' ? 'activity.newFreeTitle' : 'activity.newTitle');
    const missing = [
        name.trim().length < 2 && t('activity.name'),
        !teacher && t('activity.teacher'),
        kind === 'weekly' && days.length === 0 && t('activity.days'),
        kind === 'weekly' && (!from || !until || until < from) && t('activity.dates'),
        (!start || !end || end <= start) && t('activity.times'),
        !room && t('activity.room'),
        !Number(max) && t('activity.max'),
        kind === 'weekly' && !pays.pkg && !pays.monthly && !pays.visit && t('activity.howPaid'),
        kind === 'weekly' && newMonthly && (!Number(monthlyPrice) || !Number(monthlySessions)) && t('activity.monthlyFields'),
    ].filter(Boolean) as string[];

    return (
        <Screen title={title}
                subtitle={editing ? source?.name : after ? t('activity.replaceSub', {name: source?.name ?? ''}) : copyOf ? t(kind === 'free' ? 'activity.free' : 'activity.weekly') : undefined}
                back="/d/calendar?tab=plan" nav={false}
                note={missing.length ? t('activity.missing', {list: listOf(missing)}) : undefined}
                footer={<>
                    <button type="button" className="btn btn-lg" disabled={paused || missing.length > 0}
                            onClick={async () => {
                                if (editing && !(await confirm({
                                    title: t('activity.saveTitle'),
                                    body: kind === 'weekly' ? t(source?.students ? 'activity.saveBody' : 'activity.saveBodyNone', {
                                        when: dayMonth(since),
                                        n: source?.students ?? 0
                                    }) : t('activity.saveBodyFree'),
                                    confirm: t('form.saveChanges'),
                                }))) return;
                                if (kind === 'weekly') {
                                    const fields: ClassFields = {
                                        name: name.trim(),
                                        teacher: teacher === NO_TEACHER ? '' : teacher,
                                        from,
                                        until,
                                        max: Number(max),
                                        inPackages: pays.pkg,
                                        perVisit: pays.visit,
                                        monthly: pays.monthly ? source?.monthly ?? {price: Number(monthlyPrice), sessions: Number(monthlySessions)} : undefined,
                                        slots: [...days].sort().map(weekday => ({weekday, start, end, room})),
                                        forKids,
                                    };
                                    if (editing) editClass(id, fields, since);
                                    else createClass(fields, after && notify ? copyOf ?? undefined : undefined);
                                } else if (LIVE.on && !editing) {
                                    // Free hours: the class and its session, saved together.
                                    const problem = await createFreeLive(currentSchool(), {
                                        name: name.trim(), teacher: teacher === NO_TEACHER ? '' : teacher, max: Number(max), forKids,
                                    }, freeDate, start, end, room);
                                    if (problem) return toast(t('live.refused', {reason: problem}));
                                }
                                toast(t(after && notify ? 'activity.savedNotified' : 'activity.saved', {n: source?.students ?? 0}));
                                if (after) router.leave(1, '/d/calendar?tab=plan');
                                else router.back('/d/calendar?tab=plan');
                            }}>{editing ? t('form.saveChanges') : t(kind === 'free' ? 'activity.createFree' : 'activity.create')}</button>
                    {editing && kind === 'weekly' && (
                        <button type="button" className="btn btn-danger-outline"
                                onClick={() => router.navigate(`/d/activity/${id}/end`)}>{t('btn.endClass')}</button>
                    )}
                </>}>
            {paused && <GrowthPausedBanner/>}
            {copyOf && <Banner>{after ? t('activity.replaceNote', {
                name: source?.name ?? '',
                when: dayMonth(after)
            }) : t('activity.copyNote', {name: source?.name ?? ''})}</Banner>}
            {upcoming.length > 0 && (
                <SelectField id="ac-since" label={t('activity.since')} value={since} onChange={setSince}
                             hint={t('activity.sinceHint')}
                             options={upcoming.map(date => ({value: date, label: dayLong(date)}))}/>
            )}
            <TextField id="ac-name" label={t('activity.name')} value={name} disabled={paused}
                       onChange={event => setName(event.target.value)}/>
            <SelectField id="ac-teacher" label={t('activity.teacher')} value={teacher} disabled={paused}
                         onChange={setTeacher} placeholder={t('common.pick')}
                         hint={teacher === NO_TEACHER ? t('activity.noTeacherHint')
                             : invited.length ? t('activity.invitedHint', {names: listOf(invited)}) : undefined}
                         options={[
                             ...(source?.teacher ? [] : [{value: NO_TEACHER, label: t('activity.noTeacher')}]),
                             ...TEACHERS.filter(item => item.status === 'active' && (item.schools ?? ['colibri']).includes(currentSchool())).map(item => ({
                                 value: item.id,
                                 label: item.name
                             }))]}/>
            {kind === 'weekly' ? (
                <>
                    <div className="field">
                        <span className="label" id="ac-days">{t('activity.days')}</span>
                        <div className="day-row" role="group" aria-labelledby="ac-days">
                            {[1, 2, 3, 4, 5, 6, 7].map(weekday => {
                                const on = days.includes(weekday);
                                return (
                                    <button key={weekday} type="button" className="day-toggle" aria-pressed={on}
                                            disabled={paused} aria-label={weekdayLong(weekday)}
                                            onClick={() => setDays(list => on ? list.filter(d => d !== weekday) : [...list, weekday])}>
                                        {weekdayLetter(weekday)}
                                    </button>
                                );
                            })}
                        </div>
                        <span className="hint">{t('activity.daysHint')}</span>
                    </div>
                    <div className="two">
                        <DateField id="ac-from" label={t('activity.from')} disabled={paused || started}
                                   hint={started ? t('activity.startedHint') : undefined}
                                   value={from} onChange={setFrom}/>
                        <DateField id="ac-until" label={t('activity.until')} disabled={paused}
                                   hint={editing ? t('activity.untilHint') : undefined}
                                   value={until} onChange={setUntil}/>
                    </div>
                </>
            ) : (
                <DateField id="ac-date" label={t('activity.date')} value={freeDate} onChange={setFreeDate} min={TODAY} disabled={paused || editing}/>
            )}
            <div className="two">
                <TimeField id="ac-start" label={t('activity.start')} value={start} disabled={paused}
                           onChange={setStart}/>
                <TimeField id="ac-end" label={t('activity.end')} value={end} disabled={paused} onChange={setEnd}/>
            </div>
            <SelectField id="ac-room" label={t('activity.room')} value={room} disabled={paused} onChange={setRoom}
                         placeholder={t('common.pick')}
                         options={roomsHere().filter(r => !r.archived).map(r => ({value: r.id, label: r.name}))}/>
            {capacity && (
                <Banner tone="warning" role="status">
                    <span className="strong row-start"><Icon name="alert"
                                                             size={18}/>{t('activity.capacityTitle')}</span>
                    <span>{LIVE.on ? overStudents ? t('activity.capacityBody', {
                        room: roomName(room),
                        n: studentsTogether,
                        max: roomRow?.students ?? 0,
                        other: listOf(together.map(item => item.name))
                    }) : t('activity.capacityClasses', {
                        room: roomName(room),
                        n: together.length + 1,
                        max: roomRow?.classesAtOnce ?? 0,
                        other: listOf(together.map(item => item.name))
                    }) : t('activity.capacityBody', {
                        room: roomName(SAMPLE_IDS.capacityRoom),
                        n: 32,
                        max: 30,
                        other: classById(SAMPLE_IDS.capacityOther).name
                    })}</span>
                    <span className="small">{t('activity.capacityCan')}</span>
                </Banner>
            )}
            <h2 className="section-title">{t('activity.students')}</h2>
            <Check id="ac-kids" label={t('activity.forKids')} checked={forKids} disabled={paused}
                   onChange={setForKids} hint={t('activity.forKidsHint')}/>
            <NumberField id="ac-max" label={t(kind === 'free' ? 'activity.maxFree' : 'activity.max')} value={max}
                         disabled={paused} onChange={event => setMax(event.target.value)}
                         hint={t(kind === 'free' ? 'activity.maxFreeHint' : 'activity.maxHint')}/>
            {source && editing &&
                <p className="small">{t(kind === 'free' ? 'activity.bookedN' : 'activity.enrolledN', {n: source.students})}{source.inPackages ? ` · ${t('activity.packageNote')}` : ''}</p>}
            <p className="hint">{t('activity.selfEnroll')}</p>
            {after && source && source.students > 0 && (
                <Check id="ac-notify" label={t('activity.notifyOld', {n: source.students, name: source.name})}
                       checked={notify} disabled={paused} onChange={setNotify}
                       hint={t('activity.notifyOldHint')}/>
            )}
            {kind === 'weekly' && (
                <>
                    <h2 className="section-title">{t('activity.howPaid')}</h2>
                    <Check id="ac-pkg" label={t('activity.inPackages')} checked={pays.pkg} disabled={paused}
                           onChange={pkg => setPays({...pays, pkg})}/>
                    <Check id="ac-monthly" label={t('activity.monthly')} checked={pays.monthly} disabled={paused}
                           onChange={monthly => setPays({...pays, monthly})}
                           hint={source?.monthly ? t('activity.monthlyPrice', {
                               amount: money(source.monthly.price),
                               n: source.monthly.sessions
                           }) : undefined}/>
                    {newMonthly && (
                        <div className="two">
                            <MoneyField id="ac-monthly-price" label={t('activity.monthlyAmount')} value={monthlyPrice} disabled={paused}
                                        onChange={event => setMonthlyPrice(event.target.value.replace(/\D/g, ''))}/>
                            <TextField id="ac-monthly-sessions" label={t('activity.monthlySessions')} inputMode="numeric" pattern="[0-9]*"
                                       value={monthlySessions} disabled={paused}
                                       onChange={event => setMonthlySessions(event.target.value.replace(/\D/g, ''))}/>
                        </div>
                    )}
                    <Check id="ac-visit" label={visitMethods ? t('activity.perVisitMethods', {methods: visitMethods}) : t('activity.perVisit')}
                           checked={pays.visit} disabled={paused}
                           onChange={visit => setPays({...pays, visit})}/>
                    <p className="hint">{t('activity.pricesHint')}</p>
                </>
            )}
        </Screen>
    );
}

/** A weekly class's next dates (from a date on, up to its last date): for "from when" and "last session" dropdowns. */
function datesOf(item: SchoolClass, since: string, count = 16): string[] {
    const out: string[] = [];
    for (let date = since < item.from ? item.from : since; date <= item.until && out.length < count; date = addDays(date, 1)) {
        if (item.slots.some(slot => slot.weekday === weekdayOf(date))) out.push(date);
    }
    return out;
}

/** The teacher field's "to assign": the class is saved with no teacher. */
const NO_TEACHER = 'none';

const ourRooms = () => roomsHere().filter(r => !r.archived).map(r => ({value: r.id, label: r.name}));

/**
 * Moving a session to another day, time or room: in the data, a cancellation with its replacement
 * linked to it (rule 17), so there's no separate "move"; on screen it's what the director means.
 */
export function MoveSession({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const session = sessionById(id);
    const [date, setDate] = useState(session.date);
    const [start, setStart] = useState(session.start);
    const [end, setEnd] = useState(session.end);
    const [room, setRoom] = useState(session.room);
    const changed = date !== session.date || start !== session.start || end !== session.end || room !== session.room;
    const valid = changed && Boolean(date) && date >= TODAY && end > start;
    return (
        <Screen title={t('move.title')} back="/d/calendar" nav={false}
                note={valid ? t('cancel.hint') : changed && end <= start ? t('move.badTimes') : t('move.pick')}
                footer={<button type="button" className="btn btn-lg" disabled={!valid} onClick={async () => {
                    if (await confirm({
                        title: t('move.confirmTitle'),
                        body: t(session.expected ? 'move.confirmBody' : 'move.confirmBodyNone', {
                            when: `${dayMonth(date)} · ${timeRange(start, end)}`,
                            n: session.expected ?? 0
                        }),
                        confirm: t('move.button'),
                    })) {
                        moveSession(id, {date, start, end, room});
                        toast(t('move.done'));
                        router.back('/d/calendar');
                    }
                }}>{t('move.button')}</button>}>
            <SessionCard session={session} showDate/>
            <h2 className="section-title">{t('move.to')}</h2>
            <DateField id="mv-date" label={t('activity.date')} min={TODAY} value={date} onChange={setDate}/>
            <div className="two">
                <TimeField id="mv-start" label={t('activity.start')} value={start} onChange={setStart}/>
                <TimeField id="mv-end" label={t('activity.end')} value={end} onChange={setEnd}/>
            </div>
            <SelectField id="mv-room" label={t('activity.room')} value={room} onChange={setRoom} options={ourRooms()}/>
            <p className="hint">{t('move.onlyThis')}</p>
        </Screen>
    );
}

/** Cancelling a session that won't be given at all; one given another day is moved instead. */
export function CancelSession({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const session = sessionById(id);
    return (
        <Screen title={t('cancel.title')} back="/d/calendar" nav={false}
                note={t('cancel.hint')}
                footer={<button type="button" className="btn btn-danger btn-lg" onClick={async () => {
                    if (await confirm({
                        title: t('cancel.confirmTitle'),
                        body: t(session.expected ? 'cancel.confirmBody' : 'cancel.confirmBodyNone', {n: session.expected ?? 0}),
                        confirm: t('cancel.button'),
                        danger: true,
                    })) {
                        cancelSession(id);
                        toast(t('cancel.done'));
                        router.back('/d/calendar');
                    }
                }}>{t('cancel.button')}</button>}>
            <SessionCard session={session} showDate/>
            <p>{t(session.expected ? 'cancel.what' : 'cancel.whatNone', {n: session.expected ?? 0})}</p>
            <div className="card">
                <span>{t('cancel.otherDay')}</span>
                <button type="button" className="btn btn-secondary" onClick={() => router.replace(`/d/move/${id}`)}>
                    <Icon name="clock" size={18}/>{t('cancel.moveInstead')}
                </button>
            </div>
        </Screen>
    );
}

/**
 * Who gives it: a substitute for this session only, or (`?all=1`) a new teacher for the class from
 * one of its sessions on. The popup's two rows open it in one mode each, so it doesn't ask which.
 */
export function Substitute({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const session = sessionById(id);
    const item = classById(session.classId);
    const all = router.query.get('all') === '1';
    const [who, setWho] = useState('');
    const dates = datesOf(item, session.date);
    const [from, setFrom] = useState(session.date);
    // This session's own teacher (it may differ from the class's now, after a change of teacher).
    const regular = all ? item.teacher : teacherOf(session);
    const others = TEACHERS.filter(teacher => teacher.status === 'active' && teacher.id !== regular && teacher.id !== session.substitute
        && (teacher.schools ?? ['colibri']).includes(currentSchool())).map(teacher => ({
        value: teacher.id,
        label: personName(teacher.name)
    }));
    // Already given to a substitute: the session's teacher is offered first, to take it back.
    const options = !all && session.substitute ? [{
        value: regular,
        label: t('sub.backTo', {name: teacherName(regular)})
    }, ...others] : others;
    return (
        <Screen title={t(all ? 'sub.allTitle' : 'sub.title')} subtitle={all ? item.name : undefined} back="/d/calendar"
                nav={false}
                note={who ? t('sub.hint') : t('sub.pickWho')}
                footer={<button type="button" className="btn btn-lg" disabled={!who} onClick={async () => {
                    if (await confirm({
                        title: t(all ? 'sub.confirmAll' : 'sub.confirmOne'),
                        body: all ? t('sub.confirmAllBody', {
                            name: teacherName(who),
                            when: dayMonth(from)
                        }) : t('sub.confirmBody'),
                        confirm: t('form.saveChanges'),
                    })) {
                        if (all) changeTeacher(item.id, who, from);
                        else giveToSubstitute(id, who);
                        toast(t('sub.done'));
                        router.back('/d/calendar');
                    }
                }}>{t('form.saveChanges')}</button>}>
            {all ? (
                <p>{t('sub.nowAll', {
                    name: teacherName(item.teacher),
                    slots: listOf(item.slots.map(slot => `${weekdayShort(slot.weekday)} ${time(slot.start)}`))
                })}</p>
            ) : (
                <>
                    <SessionCard session={session} showDate/>
                    <p>{session.substitute ? t('sub.nowSub', {
                        name: teacherName(session.substitute),
                        teacher: teacherName(regular)
                    }) : t('sub.now', {name: teacherName(regular)})}</p>
                </>
            )}
            <SelectField id="sub-who" label={t(all ? 'sub.newTeacher' : 'sub.who')} value={who} onChange={setWho}
                         placeholder={t('common.pick')}
                         options={options}/>
            {all && (
                <SelectField id="sub-from" label={t('sub.from')} value={from} onChange={setFrom}
                             hint={t('sub.fromHint', {name: teacherName(item.teacher)})}
                             options={dates.map(date => ({value: date, label: dayLong(date)}))}/>
            )}
            <p className="hint">{t(all ? 'sub.allHint' : 'sub.oneHint')}</p>
        </Screen>
    );
}

/**
 * Ending a class: its last session is picked from the ones ahead; the sessions after it go, the past
 * ones and their attendance stay, and its students' enrollments end with it.
 */
export function EndClass({id}: { id: string }) {
    const router = useRouter();
    const confirm = useConfirm();
    const item = classById(id);
    const dates = datesOf(item, TODAY);
    const [last, setLast] = useState(router.query.get('last') ?? '');
    const via = router.query.get('via');
    return (
        <Screen title={t('end.title')} subtitle={item.name} back={via === 'cal' ? '/d/calendar' : `/d/activity/${id}`}
                nav={false}
                note={last ? t('end.hint') : t('end.pick')}
                footer={<button type="button" className="btn btn-danger btn-lg" disabled={!last} onClick={async () => {
                    if (await confirm({
                        title: t('end.confirmTitle', {name: item.name}),
                        body: t('end.confirmBody', {when: dayMonth(last)}),
                        confirm: t('end.button'),
                        danger: true
                    })) {
                        endClass(id, last);
                        const done = `/d/activity/${id}/ended?last=${last}${via ? `&via=${via}` : ''}`;
                        // From the class's form, the form goes too: back from done lands on Plan.
                        if (via === 'cal') router.replace(done);
                        else router.leave(1, done);
                    }
                }}>{t('end.button')}</button>}>
            <p className="muted">{t('sub.nowAll', {
                name: teacherName(item.teacher),
                slots: listOf(item.slots.map(slot => `${weekdayShort(slot.weekday)} ${time(slot.start)}`))
            })}</p>
            <SelectField id="end-last" label={t('end.last')} value={last} onChange={setLast}
                         placeholder={t('common.pick')}
                         options={dates.map(date => ({value: date, label: dayLong(date)}))}/>
            <h2 className="section-title">{t('end.what')}</h2>
            <ul className="stack plain-list">
                <li>{t('end.enrollments', {n: item.students})}</li>
                {item.inPackages && <li>{t('end.packages')}</li>}
                <li>{t('end.board')}</li>
                <li>{t('end.kept')}</li>
            </ul>
            <ul className="list">
                <ListRow left={<Icon name="repeat"/>} title={t('cal.editPattern')} sub={t('end.onlyChangeShort')}
                         onClick={() => router.replace(`/d/activity/${id}`)}/>
            </ul>
        </Screen>
    );
}

/** The class is ended; the one that takes its place can start from a copy of it. */
export function ClassEnded({id}: { id: string }) {
    const router = useRouter();
    const item = classById(id);
    const last = router.query.get('last') ?? TODAY;
    const exit = router.query.get('via') === 'cal' ? '/d/calendar' : '/d/calendar?tab=plan';
    return (
        <Screen title={t('end.title')} back={exit} nav={false}
                footer={<>
                    <button type="button" className="btn btn-lg"
                            onClick={() => router.replace(`/d/activity/new?from=${id}&after=${last}`)}>{t('end.replace')}</button>
                    <button type="button" className="btn btn-secondary btn-lg"
                            onClick={() => router.leave(1, exit)}>{t('common.done')}</button>
                </>}>
            <DoneMessage title={t('end.doneTitle', {name: item.name, when: dayMonth(last)})}
                         body={t('end.doneBody', {n: item.students})} confetti={false}/>
        </Screen>
    );
}

// ---- Payments ----

export function DirectorPayments() {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const tab = router.query.get('tab') ?? 'review';
    const pending = PROOFS.filter(proof => proof.school === currentSchool() && proof.state === 'uploaded' && !isPass(proof.method) && !REVIEWED.has(proof.id))
        .sort(byOldest);
    const [, redraw] = useState(0);
    const feeDone = FEES_DONE.has(SAMPLE_IDS.feeOwed);
    const feeOwed = personName(studentById(SAMPLE_IDS.feeOwed).name);
    const colibri = currentSchool() === 'colibri';
    return (
        <Screen title={t('dpay.title')} subtitle={SCHOOLS[currentSchool()].name} fixedList={tab === 'due' || tab === 'review'} wide>
            <Segmented label={t('dpay.title')} value={tab}
                       onChange={value => router.replace(router.withQuery('tab', value === 'review' ? null : value))}
                       options={[{value: 'review', label: t('dpay.review', {n: pending.length})}, {
                           value: 'fees',
                           label: t('dpay.fees')
                       }, {value: 'due', label: t('dpay.due')}]}/>
            {tab === 'review' && (
                <>
                    {pending.length === 0 && <Empty>{t('dpay.allDone')}</Empty>}
                    {/* Oldest first: one line says how many have waited over a day, instead of a chip on each. */}
                    {pending.some(waitingOverADay) &&
                        <p className="small strong">{t('review.waitingCount', {n: pending.filter(waitingOverADay).length})}</p>}
                    {/* A long queue scrolls in its own box: the tabs stay, and it ends above the bottom bar. */}
                    <div className="list-fill">
                    <ul className="list">
                        {pending.map(proof => (
                            <ListRow key={proof.id} left={<Avatar name={buyerName(proof.student)}/>}
                                     title={personName(buyerName(proof.student))}
                                     sub={<Parts
                                         items={[coversText(proof.covers), `${dayMonth(proof.sent)} ${time(proof.sentAt)}`]}/>}
                                     onClick={() => router.navigate(`/d/payments/review/${proof.id}`)}/>
                        ))}
                    </ul>
                    {/* Only for a school that takes TotalPass or Wellhub. */}
                    {methodsFor(currentSchool(), 'visit').some(isPass) && <p className="hint">{t('dpay.totalpassHint')}</p>}
                    </div>
                </>
            )}
            {!colibri && tab === 'fees' && <SchoolDues tab={tab} redraw={() => redraw(n => n + 1)}/>}
            {!colibri && tab === 'due' && (
                <div className="list-fill">
                    <SchoolDues tab={tab} redraw={() => redraw(n => n + 1)}/>
                </div>
            )}
            {tab === 'fees' && colibri && (
                <ul className="list">
                    <ListRow left={<Avatar name={feeOwed}/>} title={feeOwed}
                             sub={t('dpay.feeSub', {months: '3', amount: money(800)})}
                             right={feeDone
                                 ? <Chip tone="confirmed">{t('dpay.feeDone')}</Chip>
                                 : <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                                     if (await confirm({
                                         title: t('dpay.feeConfirm', {name: feeOwed}),
                                         body: t('dpay.feeConfirmBody'),
                                         confirm: t('dpay.markDone')
                                     })) {
                                         FEES_DONE.add('hector');
                                         redraw(n => n + 1);
                                         toast(t('dpay.feeSaved'));
                                     }
                                 }}>{t('dpay.markDone')}</button>}/>
                </ul>
            )}
            {tab === 'due' && colibri && (
                <div className="list-fill">
                    <h2 className="section-title">{t('dpay.dueOn', {when: dayMonth('2026-11-30')})}</h2>
                    <ul className="list">
                        {['camila', 'regina', 'mateo', 'valentina', 'jimena'].map(id => {
                            const student = studentById(id);
                            const state = id === 'camila' ? 'rejected' : ['regina', 'mateo', 'valentina'].includes(id) ? 'uploaded' : null;
                            return (
                                <ListRow key={id} left={<Avatar name={student.name}/>} title={personName(student.name)}
                                         sub={planText(student)}
                                         right={state ? <ProofChip state={state}/> :
                                             <Chip>{t('dpay.nothingYet')}</Chip>}
                                         onClick={() => router.navigate(`/d/students/${id}?tab=pay`)}/>
                            );
                        })}
                    </ul>
                    <h2 className="section-title">{t('dpay.overdue')}</h2>
                    <Empty>{t('dpay.noOverdue')}</Empty>
                </div>
            )}
        </Screen>
    );
}

/** Fees owed and this month's plan payments, from the school's own records (every school but the sample's Colibrí). */
function SchoolDues({tab, redraw}: { tab: string; redraw: () => void }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const here = studentsHere().filter(student => student.status === 'active');
    if (tab === 'fees') {
        const feePrice = pricesHere().find(price => price.kind === 'fee');
        const fee = feePrice?.amount ?? 0;
        // The months without paying after which the school charges it again (its own setting).
        const months = feePrice?.extra ?? '3';
        const owing = here.filter(student => student.feeOwed);
        if (owing.length === 0) return <Empty>{t('dpay.noFees')}</Empty>;
        return (
            <ul className="list">
                {owing.map(student => {
                    // The real data's own fee row: what it was charged at, and since when.
                    const owed = LIVE_FEES.find(item => item.student === student.id && item.school === currentSchool());
                    const since = owed?.since ?? student.since;
                    return (
                    <ListRow key={student.id} left={<Avatar name={student.name}/>} title={personName(student.name)}
                             sub={since && since >= addDays(TODAY, -31) ? t('dpay.feeNewSub', {
                                 when: dayMonth(since),
                                 amount: money(owed?.amount ?? fee)
                             }) : t('dpay.feeSub', {months, amount: money(owed?.amount ?? fee)})}
                             right={FEES_DONE.has(student.id)
                                 ? <Chip tone="confirmed">{t('dpay.feeDone')}</Chip>
                                 : <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                                     if (await confirm({
                                         title: t('dpay.feeConfirm', {name: personName(student.name)}),
                                         body: t('dpay.feeConfirmBody'),
                                         confirm: t('dpay.markDone')
                                     })) {
                                         FEES_DONE.add(student.id);
                                         live.markFeeDone(student.id);
                                         redraw();
                                         toast(t('dpay.feeSaved'));
                                     }
                                 }}>{t('dpay.markDone')}</button>}/>
                    );
                })}
            </ul>
        );
    }
    // Who pays monthly, and where this month's payment stands.
    const month = TODAY.slice(0, 7);
    const dueOf = (student: Student) => `${month}-${student.paymentDay === 15 ? '15' : '30'}`;
    const stateOf = (student: Student) => PROOFS.filter(proof => proof.student === student.id && proof.school === currentSchool() && proof.covers.endsWith(`· ${month}`))
        .sort((a, b) => (b.sent + b.sentAt).localeCompare(a.sent + a.sentAt))[0]?.state;
    const monthly = here.filter(student => (student.plan === 'package' || student.plan === 'monthly' || student.passExtra) && (student.since ?? '') <= dueOf(student) && stateOf(student) !== 'confirmed');
    const upcoming = monthly.filter(student => dueOf(student) >= TODAY);
    const overdue = monthly.filter(student => dueOf(student) < TODAY && stateOf(student) !== 'uploaded');
    const row = (student: Student, right: JSX.Element) => (
        <ListRow key={student.id} left={<Avatar name={student.name}/>} title={personName(student.name)}
                 sub={planText(student)} right={right}
                 onClick={() => router.navigate(`/d/students/${student.id}?tab=pay`)}/>
    );
    const days = (student: Student) => Math.round((Date.parse(TODAY) - Date.parse(dueOf(student))) / 86400000);
    return (
        <>
            {[...new Set(upcoming.map(dueOf))].sort().map(due => (
                <section key={due} className="stack">
                    <h2 className="section-title">{t('dpay.dueOn', {when: dayMonth(due)})}</h2>
                    <ul className="list">
                        {upcoming.filter(student => dueOf(student) === due).map(student => {
                            const state = stateOf(student);
                            return row(student, state ? <ProofChip state={state}/> :
                                <Chip>{t('dpay.nothingYet')}</Chip>);
                        })}
                    </ul>
                </section>
            ))}
            <h2 className="section-title">{t('dpay.overdue')}</h2>
            {overdue.length === 0 ? <Empty>{t('dpay.noOverdue')}</Empty> : (
                <ul className="list">
                    {overdue.map(student => row(student, stateOf(student) === 'rejected' ? <ProofChip state="rejected"/>
                        : <Chip tone="rejected">{t('dpay.daysLate', {n: days(student)})}</Chip>))}
                </ul>
            )}
        </>
    );
}

const REASONS = ['review.reasonBlurry', 'review.reasonAmount', 'review.reasonMonth'] as const;

/**
 * One screenshot to check. Confirming or rejecting moves straight on to the next one waiting;
 * the back arrow returns to the list, not through every screenshot already checked.
 */
export function Review({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    // The reject popup is a history entry (back closes it); sending drops it and replaces the screen with the next one.
    const rejectSheet = useSheetRoute('reject');
    const [reason, setReason] = useState('');
    const proof = PROOFS.find(item => item.id === id) ?? PROOFS[0];
    const queue = PROOFS.filter(item => item.school === currentSchool() && (item.state === 'uploaded' || REVIEWED.has(item.id)) && !isPass(item.method))
        .sort(byOldest);
    const left = queue.filter(item => !REVIEWED.has(item.id));
    // A teacher's own ticket purchase has no student behind it.
    const student = findStudent(proof.student);

    const done = (message: string, fromSheet = false) => {
        decideProof(proof.id, fromSheet ? 'rejected' : 'confirmed', reason.trim());
        REVIEWED.add(proof.id);
        trackEvent(fromSheet ? 'payment.review_rejected' : 'payment.review_confirmed', router.path, 'd');
        toast(message);
        const next = queue.find(item => !REVIEWED.has(item.id));
        const url = next ? `/d/payments/review/${next.id}` : '/d/payments/review/done';
        if (fromSheet) router.leave(1, url);
        else router.replace(url);
    };

    if (id === 'done' || REVIEWED.has(proof.id) && left.length === 0) {
        return (
            <Screen title={t('review.title')} back="/d/payments" nav={false}
                    footer={<button type="button" className="btn btn-lg"
                                    onClick={() => router.back('/d/payments')}>{t('review.backToList')}</button>}>
                <DoneMessage title={t('review.allDone')} body={t('review.allDoneBody')}/>
            </Screen>
        );
    }

    return (
        <Screen title={buyerName(proof.student)} subtitle={t('review.left', {n: left.length})}
                back="/d/payments" nav={false} note={t('review.autoNext')} wide
                footer={
                    <div className="btn-row">
                        <button type="button" className="btn btn-secondary btn-lg"
                                onClick={() => rejectSheet.show()}>{t('review.reject')}</button>
                        <button type="button" className="btn btn-lg"
                                onClick={() => done(t('review.confirmed'))}>{t('review.confirm')}</button>
                    </div>
                }>
            {/* On a desktop, the details beside the picture, to compare them at a glance. */}
            <div className="columns columns-even">
                <section className="column">
                    <dl className="dl">
                        <dt>{t('review.covers')}</dt>
                        <dd>{coversText(proof.covers)}</dd>
                        <dt>{t('review.method')}</dt>
                        <dd>{methodText(proof.school, proof.method)}</dd>
                        <dt>{t('review.amount')}</dt>
                        <dd className="num">{money(proof.amount)}</dd>
                        <dt>{t('review.sent')}</dt>
                        <dd>{dayShort(proof.sent)} · {time(proof.sentAt)}</dd>
                    </dl>
                    {proof.method === 'cash' && <p className="hint">{t('review.cashHint')}</p>}
                    {student?.overPlan &&
                        <Banner tone="over" small>{t('review.overPlan', {count: student?.overPlan})}</Banner>}
                </section>
                <section className="column">
                    <ProofImage path={proof.path} review/>
                </section>
            </div>
            <Sheet open={rejectSheet.open} onClose={rejectSheet.close} title={t('review.rejectTitle')}
                   footer={<>
                       {reason.trim().length < 3 && <p className="hint center">{t('review.needReason')}</p>}
                       <button type="button" className="btn btn-danger btn-lg" disabled={reason.trim().length < 3}
                               onClick={() => {
                                   setReason('');
                                   done(t('review.rejected'), true);
                               }}>{t('review.rejectSend')}</button>
                   </>}>
                {/* The usual reasons, or "Other…" to write one; what's picked is what the student reads. */}
                <SelectField id="rej-reason" label={t('review.reason')} value={reason} onChange={setReason} other
                             placeholder={t('common.pick')}
                             hint={t(student?.minor ? 'review.reasonHintGuardian' : 'review.reasonHint')}
                             options={REASONS.map(key => ({value: t(key), label: t(key)}))}/>
            </Sheet>
        </Screen>
    );
}
