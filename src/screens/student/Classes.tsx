import {LIVE} from '../../live/state';
import {liveJoin} from './LiveStudent';
import {classSlots} from '../shared/pieces';
import {monthRange, pickedMonth, shiftMonth} from '../../lib/months';
import {useState} from 'react';
import {Icon} from '../../ui/Icon';
import {useRouter} from '../../lib/router';
import {t} from '../../lib/texts';
import {
    addDays,
    dayLong,
    dayMonth,
    dayShort,
    listOf,
    money,
    monthYear,
    personName,
    time,
    timeRange,
    weekdayLetter,
    weekdayLong,
    weekdayOf,
    weekdayShort
} from '../../lib/format';
import {
    classById,
    classesOf,
    CLASSES,
    ENROLLMENTS,
    isVacationDate,
    PACKAGES,
    PRICES,
    roomName,
    schoolOfClass,
    SCHOOLS,
    SESSIONS,
    studentById,
    studentsOf,
    methodsFor,
    teacherName,
    TODAY,
    TRIALS_TAKEN,
    type SchoolClass,
    type SchoolId,
    SOFIA_SCHOOLS,
    ME,
    GUARDIAN_SCHOOLS,
    packageLabel,
    hasClasses,
    noClasses
} from '../../mock/data';
import {Screen} from '../../ui/Screen';
import {Empty, ListRow, MenuText, Segmented, SelectField, SearchField} from '../../ui/Fields';
import {useSheetRoute, useToast} from '../../ui/Layers';
import {ShowcaseDayCards} from '../shared/ShowcaseView';
import {NoClassesBanner, SchoolChip, SchoolLogo, SessionCard, sessionDot} from '../shared/pieces';
import {KIDS, owedFee, plansFor, useWho} from './Student';
import {ClassSheet} from './ClassSheet';
import {methodText} from '../shared/labels';
import {ENDED_ENROLLMENTS} from '../../mock/changes';
import {Banner, Chip} from '../../ui/Display';

/**
 * Students (and guardians, for each child) choose their own classes: the school's weekly classes,
 * its packages and free hours. Enrolling is active at once and the director gets a notice; a full
 * class can't be joined; a trial class can be taken once per class, at the school's trial price.
 */


const slots = classSlots;
/** A package's name: the prototype's two have their own text; the others, the price's label. */
const packName = (id: string) => id === 'pk3' || id === 'pk2' ? t(id === 'pk3' ? 'payments.package3' : 'payments.package2') : packageLabel(id);
/** A free-hours session's places left: the class's maximum minus who has booked it. */
const freeLeft = (session: typeof SESSIONS[number]) => Math.max(0, (classById(session.classId).max ?? 0) - (session.expected ?? 0));

/** Free hours' price per person with that many attendants: the school's row for the most attendants up to it. */
export function freePrice(school: string, attendants: number): number {
    const rows = PRICES.filter(price => price.kind === 'free' && (price.school ?? 'colibri') === school)
        .map(price => ({at: parseInt(price.label, 10) || 1, amount: price.amount})).sort((a, b) => a.at - b.at);
    return [...rows].reverse().find(row => row.at <= attendants)?.amount ?? rows[0]?.amount ?? 0;
}

const placesLeft = (item: SchoolClass) => Math.max(0, (item.max ?? 99) - item.students);

function enrolledIn(student: string) {
    return ENROLLMENTS.filter(enrollment => enrollment.student === student);
}

function packageCovers(student: string, classId: string) {
    return enrolledIn(student).some(enrollment => enrollment.packageId
        && PACKAGES.find(pack => pack.id === enrollment.packageId)?.classes.includes(classId));
}

/**
 * The class of theirs (enrolled, at the same school) a class's times would overlap, if any: rule 5
 * refuses it, so the list says so before they try.
 */
export function clashOf(student: string, item: SchoolClass): string | undefined {
    const taken = enrolledIn(student).map(enrollment => enrollment.classId).filter((id): id is string => Boolean(id) && id !== item.id)
        .map(id => classById(id)).filter(other => schoolOfClass(other) === schoolOfClass(item));
    return taken.find(other => other.slots.some(a => item.slots.some(b => a.weekday === b.weekday && a.start < b.end && b.start < a.end)))?.name;
}

function useStudent() {
    const who = useWho();
    const kid = who.router.query.get('kid') ?? KIDS[0]?.id ?? '';
    return {...who, student: who.guardian ? kid : ME.student};
}

export function Classes() {
    const {base, router, guardian, student} = useStudent();
    const classSheet = useSheetRoute('class');
    const mineAll = enrolledIn(student);
    const join = router.query.get('join') ?? 'classes';
    const day = Number(router.query.get('wd')) || 0;
    // The school keeps to one school's classes in both views; kept in the URL, so back finds it.
    const school = router.query.get('school') ?? 'all';
    const setSchool = (value: string) => router.replace(router.withQuery('school', value === 'all' ? null : value));
    // Their schools: the ones they study at (a guardian, their children's).
    const memberOf = new Set<string>([...(guardian ? GUARDIAN_SCHOOLS : SOFIA_SCHOOLS), ...classesOf(student).map(id => schoolOfClass(classById(id)))]);
    const offered = CLASSES.filter(item => item.kind === 'weekly' && !item.ending && Boolean(item.forKids) === guardian && memberOf.has(schoolOfClass(item))
        && !mineAll.some(enrollment => enrollment.classId === item.id) && !packageCovers(student, item.id));
    const schools = [...new Set(offered.map(schoolOfClass))];
    const rank = (item: SchoolClass) => placesLeft(item) === 0 ? 2 : clashOf(student, item) ? 1 : 0;
    // With many classes, a search too (by class or teacher); once one school is picked, the day row is enough.
    const [search, setSearch] = useState('');
    const found = (item: SchoolClass) => !search.trim() || `${item.name} ${teacherName(item.teacher)}`.toLowerCase().includes(search.trim().toLowerCase());
    const catalogue = offered
        .filter(item => (!day || item.slots.some(slot => slot.weekday === day)) && (school === 'all' || schoolOfClass(item) === school) && found(item))
        .sort((a, b) => rank(a) - rank(b) || (a.slots[0]?.weekday ?? 0) - (b.slots[0]?.weekday ?? 0) || (a.slots[0]?.start ?? '').localeCompare(b.slots[0]?.start ?? ''));
    const mine = mineAll.filter(enrollment => school === 'all' || (enrollment.classId ? schoolOfClass(classById(enrollment.classId)) : PACKAGES.find(pack => pack.id === enrollment.packageId)?.school ?? 'colibri') === school);
    const many = offered.length > 8;
    // Free hours: each coming session of the school's free-hours classes, with places left or not.
    const freeSessions = SESSIONS.filter(session => {
        const item = classById(session.classId);
        return item.kind === 'free' && session.date >= TODAY && session.status !== 'cancelled' && Boolean(item.forKids) === guardian
            && memberOf.has(schoolOfClass(item)) && (school === 'all' || schoolOfClass(item) === school);
    });
    const packs = PACKAGES.filter(pack => !pack.retired && memberOf.has(pack.school ?? 'colibri') && (school === 'all' || (pack.school ?? 'colibri') === school));
    const view = router.query.get('view') === 'cal' ? 'cal' : 'list';
    // Their own classes' schools and the ones they could join: the calendar filters by them too.
    const allSchools = [...new Set([...classesOf(student).map(id => schoolOfClass(classById(id))), ...schools])];
    const title = (enrollment: typeof mine[number]) => enrollment.packageId
        ? t(enrollment.packageId === 'pk3' ? 'payments.package3' : 'payments.package2')
        : classById(enrollment.classId ?? '').name;

    return (
        <Screen title={t('classes.title')} wide
                topActions={<button type="button" className="icon-btn" aria-pressed={view === 'cal'} aria-label={t('classes.viewCalendar')}
                                    onClick={() => router.replace(router.withQuery('view', view === 'cal' ? null : 'cal'))}><Icon name="calendar"/></button>}
                titleLine={allSchools.length > 1 && (
            <span className="title-school">{school !== 'all' && <SchoolLogo school={school}/>}<MenuText id="cl-school"
                                                                                                        label={t('classes.school')}
                                                                                                        value={school}
                                                                                                        onChange={setSchool}
                                                                                                        options={[{
                                                                                                            value: 'all',
                                                                                                            label: t('classes.allSchools', {n: allSchools.length})
                                                                                                        }, ...allSchools.map(id => ({
                                                                                                            value: id,
                                                                                                            label: SCHOOLS[id].name
                                                                                                        }))]}/></span>
        )}>
            {guardian && (
                <div className="heading-pick">{t('classes.forWhomPick')}<MenuText id="cl-kid"
                                                                                  label={t('classes.forWhom')}
                                                                                  value={student}
                                                                                  onChange={kid => router.replace(router.withQuery('kid', kid))}
                                                                                  options={KIDS.map(kid => ({
                                                                                      value: kid.id,
                                                                                      label: personName(kid.name)
                                                                                  }))}/></div>
            )}
            {view === 'cal' ? (
                <ClassesCalendar student={student} offered={offered} school={school}
                                 onOpenClass={id => classSheet.show(id)}
                                 onJoin={(id, date) => router.navigate(`${base}/classes/${id}?start=${date}${guardian ? `&kid=${student}` : ''}`)}/>
            ) : <>
                <h2 className="section-title">{guardian ? t('classes.ofKid', {name: personName(studentById(student).name).split(' ')[0]}) : t('classes.mine')}</h2>
                {mine.length === 0 ? <Empty>{guardian ? t('classes.noneYetKid', {name: personName(studentById(student).name).split(' ')[0]}) : t('classes.noneYet')}</Empty> : (
                    <ul className="list">
                        {mine.map(enrollment => (
                            <ListRow key={enrollment.id} oneLineTitle title={title(enrollment)}
                                     corner={<SchoolChip
                                         school={enrollment.classId ? schoolOfClass(classById(enrollment.classId)) : PACKAGES.find(pack => pack.id === enrollment.packageId)?.school ?? 'colibri'}/>}
                                     sub={enrollment.packageId
                                         ? PACKAGES.find(pack => pack.id === enrollment.packageId)?.classes.map(id => classById(id).name).join(' · ')
                                         : `${slots(classById(enrollment.classId ?? ''))} · ${t(enrollment.how === 'monthly' ? 'enroll.monthly' : 'enroll.visit')}`}
                                     chips={ENDED_ENROLLMENTS.has(`${student}:${enrollment.id}`) ?
                                         <Chip>{t('dstu.endsOn', {when: dayMonth(ENDED_ENROLLMENTS.get(`${student}:${enrollment.id}`) ?? '')})}</Chip> : undefined}
                                     onClick={() => classSheet.show(enrollment.classId ?? enrollment.packageId)}/>
                        ))}
                    </ul>
                )}
                <section className="join-area">
                    <h2 className="section-title">{t('classes.join')}</h2>
                    {/* Classes (packages first: one price for several of them) and free hours: tabs, so a long class list doesn't bury the hours. */}
                    <Segmented label={t('classes.join')} value={join === 'free' ? 'free' : 'classes'}
                               onChange={value => router.replace(router.withQuery('join', value === 'classes' ? null : value))}
                               options={[{value: 'classes', label: t('classes.tabClasses')}, {value: 'free', label: t('plan.freeHours')}]}/>
                    {join !== 'free' && (
                        <>
                            {packs.length > 0 && <>
                                <h3 className="section-title">{t('classes.packages')}</h3>
                                <ul className="list">
                                    {packs.map(pack => (
                                        <ListRow key={pack.id} title={packName(pack.id)} oneLineTitle
                                                 sub={t('detail.packageChoice', {amount: money(pack.price), n: pack.perWeek})}
                                                 corner={<SchoolChip school={pack.school ?? 'colibri'}/>}
                                                 chips={<>
                                                     {/* Its days as one chip, so they never crowd the row. */}
                                                     <Chip>{[...new Set(pack.classes.flatMap(id => classById(id).slots.map(slot => slot.weekday)))]
                                                         .sort((a, b) => a - b).map(weekday => weekdayShort(weekday)).join(' ')}</Chip>
                                                     {mine.some(enrollment => enrollment.packageId === pack.id) &&
                                                         <Chip tone="confirmed">{t('classes.yourPackage')}</Chip>}
                                                 </>}
                                                 onClick={() => router.navigate(`${base}/classes/${pack.id}${guardian ? `?kid=${student}` : ''}`)}/>
                                    ))}
                                </ul>
                                <h3 className="section-title">{t('classes.tabClasses')}</h3>
                            </>}
                            {/* One school picked: its classes are few enough for the day row alone. */}
                            {many && school === 'all' &&
                                <SearchField id="cl-search" label={t('classes.search')} value={search}
                                             onChange={setSearch}/>}
                            {many && (
                                <div className="day-filter">
                                    <span className="small muted">{t('dayFilter.label')}</span>
                                    <div className="day-row" role="group" aria-label={t('dayFilter.label')}>
                                        {[1, 2, 3, 4, 5, 6, 7].map(weekday => (
                                            <button key={weekday} type="button" className="day-toggle"
                                                    aria-pressed={day === weekday} aria-label={weekdayLong(weekday)}
                                                    onClick={() => router.replace(router.withQuery('wd', day === weekday ? null : String(weekday)))}>
                                                {weekdayLetter(weekday)}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {many && <p className="small muted">{t('plan.count', {
                                n: catalogue.length,
                                of: offered.length
                            })}</p>}
                            {catalogue.length === 0 && <Empty>{t('classes.noMatch')}</Empty>}
                            <ul className="list">
                                {catalogue.map(item => {
                                    const left = placesLeft(item);
                                    const clash = clashOf(student, item);
                                    return (
                                        <ListRow key={item.id} oneLineTitle title={item.name}
                                                 sub={`${slots(item)} · ${teacherName(item.teacher)}`}
                                                 corner={<SchoolChip school={schoolOfClass(item)}/>}
                                                 chips={<>
                                                     <Chip tone="outline">{item.monthly ? t('classes.monthly', {amount: money(item.monthly.price)}) : t('classes.perVisit')}</Chip>
                                                     {left === 0 ? <Chip tone="cancelled">{t('classes.full')}</Chip>
                                                         : clash ? <Chip
                                                                 tone="warning">{t('classes.clashes', {name: clash})}</Chip>
                                                             : item.max !== undefined && <Chip>{t('classes.placesLeft', {n: left})}</Chip>}
                                                     {item.from > TODAY && <Chip
                                                         tone="outline">{t('plan.startsOn', {when: dayMonth(item.from)})}</Chip>}
                                                 </>}
                                                 onClick={() => router.navigate(`${base}/classes/${item.id}${guardian ? `?kid=${student}` : ''}`)}/>
                                    );
                                })}
                            </ul>
                        </>
                    )}
                    {join === 'free' && (freeSessions.length === 0 ? <Empty>{t('classes.noFreeHours')}</Empty> : (
                        <ul className="list">
                            {freeSessions.map(session => {
                                const item = classById(session.classId);
                                const left = freeLeft(session);
                                return (
                                    <ListRow key={session.id} title={item.name} oneLineTitle
                                             corner={<SchoolChip school={schoolOfClass(item)}/>}
                                             sub={`${dayShort(session.date)} · ${timeRange(session.start, session.end)} · ${teacherName(item.teacher)}`}
                                             chips={left === 0 ? <Chip tone="cancelled">{t('classes.full')}</Chip> : <Chip>{t('classes.placesLeft', {n: left})}</Chip>}
                                             onClick={() => router.navigate(`${base}/classes/libre?s=${session.id}${guardian ? `&kid=${student}` : ''}`)}/>
                                );
                            })}
                        </ul>
                    ))}
                </section>
            </>}
            <ClassSheet id={classSheet.item} student={student} open={classSheet.open} onClose={classSheet.close}/>
        </Screen>
    );
}

function PackageWeek({pack}: { pack: typeof PACKAGES[number] }) {
    const router = useRouter();
    const day = Number(router.query.get('wd')) || 0;
    const schedule = pack.classes.flatMap(id => {
        const item = classById(id);
        return item.slots.map(slot => ({item, slot}));
    }).sort((a, b) => a.slot.weekday - b.slot.weekday || a.slot.start.localeCompare(b.slot.start));
    const days = [...new Set(schedule.map(entry => entry.slot.weekday))].filter(weekday => !day || weekday === day);
    return (
        <>
            <div className="card">
                <span className="big num">{money(pack.price)} {t('detail.perMonth')}</span>
                <span className="small">{t('detail.packageBody')}</span>
            </div>
            <h2 className="section-title">{t('detail.packageSchedule')}</h2>
            <div className="day-filter">
                <span className="small muted">{t('dayFilter.label')}</span>
                <div className="day-row" role="group" aria-label={t('dayFilter.label')}>
                    {[1, 2, 3, 4, 5, 6, 7].map(weekday => (
                        <button key={weekday} type="button" className="day-toggle" aria-pressed={day === weekday}
                                aria-label={weekdayLong(weekday)}
                                onClick={() => router.replace(router.withQuery('wd', day === weekday ? null : String(weekday)))}>
                            {weekdayLetter(weekday)}
                        </button>
                    ))}
                </div>
            </div>
            {days.length === 0 ? <Empty>{t('detail.noPackageClasses')}</Empty> : days.map(weekday => (
                <section key={weekday} className="stack-sm">
                    {!day && <h3 className="section-title">{weekdayLong(weekday)}</h3>}
                    <ul className="list">
                        {schedule.filter(entry => entry.slot.weekday === weekday).map(({item, slot}) => (
                            <ListRow key={`${item.id}-${slot.start}`} oneLineTitle title={item.name}
                                     sub={`${timeRange(slot.start, slot.end)} · ${teacherName(item.teacher)} · ${roomName(slot.room)}`}
                                     chips={<Chip tone="outline">{t('detail.dates', {
                                         from: dayMonth(item.from),
                                         until: dayMonth(item.until)
                                     })}</Chip>}/>
                        ))}
                    </ul>
                </section>
            ))}
        </>
    );
}

/**
 * Clases › Calendario: the month with the days they have class (dots) and, when they choose, the
 * classes they could join (rings). A day lists their sessions, then "Puedes sumarte": classes with
 * places left that day, the ones at the same time as theirs marked. Joining opens the usual enroll
 * screen starting that day (it's every week, not one day). Packages and free hours stay in the list.
 */
function ClassesCalendar({student, offered, school, onOpenClass, onJoin}: {
    student: string;
    offered: SchoolClass[];
    school: string;
    onOpenClass: (id: string) => void;
    onJoin: (id: string, date: string) => void;
}) {
    const router = useRouter();
    const month = pickedMonth(router.query.get('month'));
    const day = router.query.get('day') ?? (month === TODAY.slice(0, 7) + '-01' ? TODAY : month);
    const all = router.query.get('all') === '1';
    const takes = new Set(classesOf(student));
    const inSchool = (classId: string) => school === 'all' || schoolOfClass(classById(classId)) === school;
    const takenOn = (date: string) => SESSIONS.filter(session => session.date === date && takes.has(session.classId) && inSchool(session.classId));
    // A day without classes (vacation, función) lists none: it says why instead.
    const mineOn = (date: string) => takenOn(date).filter(hasClasses);
    const offOn = (date: string) => [...new Set(takenOn(date).map(session => schoolOfClass(classById(session.classId))))]
        .flatMap(where => (noClasses(where, date) ? [{
            school: where,
            kind: noClasses(where, date) ?? 'vacation'
        }] : []));
    const joinOn = (date: string) => date < TODAY ? [] : offered.filter(item => inSchool(item.id) && !noClasses(schoolOfClass(item), date) && placesLeft(item) > 0
        && date >= item.from && date <= item.until && item.slots.some(slot => slot.weekday === weekdayOf(date)))
        .sort((x, y) => (x.slots.find(slot => slot.weekday === weekdayOf(date))?.start ?? '').localeCompare(y.slots.find(slot => slot.weekday === weekdayOf(date))?.start ?? ''));
    const lead = weekdayOf(month) - 1;
    const cells = Array.from({length: 42}, (_, i) => addDays(month, i - lead)).filter((date, i) => i < 35 || date.slice(0, 7) === month.slice(0, 7));
    const mine = mineOn(day);
    const joinable = joinOn(day);
    return (
        <>
            <div className="row">
                <button type="button" className="icon-btn" aria-label={t('schedule.prevMonth')}
                        disabled={month <= monthRange().min}
                        onClick={() => router.replace(router.withQuery('month', shiftMonth(month, -1)))}><Icon
                    name="back"/></button>
                <span className="big">{monthYear(month)}</span>
                <button type="button" className="icon-btn" aria-label={t('schedule.nextMonth')}
                        disabled={month >= monthRange().max}
                        onClick={() => router.replace(router.withQuery('month', shiftMonth(month, 1)))}><Icon
                    name="chevron"/></button>
            </div>
            <div className="month" role="group" aria-label={monthYear(month)}>
                {[1, 2, 3, 4, 5, 6, 7].map(w => <span key={w} className="month-head"
                                                      aria-hidden="true">{weekdayShort(w).slice(0, 2)}</span>)}
                {cells.map(date => {
                    const sessions = mineOn(date);
                    const rings = all ? joinOn(date) : [];
                    const off = offOn(date);
                    const hasVacation = off.some(item => item.kind === 'vacation');
                    return (
                        <button key={date} type="button" aria-pressed={date === day}
                                data-out={date.slice(0, 7) !== month.slice(0, 7)} data-today={date === TODAY}
                                aria-label={`${dayLong(date)}: ${t('cal.nSessions', {n: sessions.length})}${hasVacation ? `, ${t('legend.vacation')}` : ''}`}
                                onClick={() => router.replace(router.withQuery('day', date))}>
                            {Number(date.slice(8))}
                            <span className="dots">
                                {[...new Set(off.map(item => item.kind))].map(kind => <i key={kind} data-kind={kind}/>)}
                                {sessions.slice(0, 4).map(session => (
                                    <i key={session.id} data-kind={sessionDot(session)}/>
                                ))}
                                {rings.slice(0, Math.max(0, 4 - sessions.length - off.length)).map(item => <i
                                    key={item.id} data-kind="join"/>)}
                            </span>
                        </button>
                    );
                })}
            </div>
            <div className="row">
                <div className="legend" aria-hidden="true">
                    <span><i data-kind="class"/>{t('classes.legendMine')}</span>
                    {all && <span><i data-kind="join"/>{t('classes.legendJoin')}</span>}
                </div>
                <button type="button" className="chip-toggle" aria-pressed={all}
                        onClick={() => router.replace(router.withQuery('all', all ? null : '1'))}>
                    {t('classes.showJoinable')}
                </button>
            </div>
            {offOn(day).map(item => (
                <div key={item.school} className="stack">
                    <NoClassesBanner school={item.school} date={day}/>
                    {item.kind === 'showcase' &&
                        <ShowcaseDayCards date={day} role={router.path.startsWith('/g') ? 'g' : 's'}
                                          school={item.school}/>}
                </div>
            ))}
            <h2 className="section-title">{dayLong(day)}</h2>
            {mine.length === 0 ? (offOn(day).length ? null :
                <p className="small muted">{t('classes.noClassThisDay')}</p>) : mine.map(session => (
                <SessionCard key={session.id} session={session} school={schoolOfClass(classById(session.classId))}
                             onClick={() => onOpenClass(session.classId)}/>
            ))}
            {day >= TODAY && (
                <>
                    <h2 className="section-title">{t('classes.canJoin')}</h2>
                    {joinable.length === 0 ? <p className="small muted">{t('classes.nothingToJoin')}</p> : (
                        <ul className="list">
                            {joinable.map(item => {
                                const slot = item.slots.find(other => other.weekday === weekdayOf(day)) ?? item.slots[0];
                                const clash = clashOf(student, item);
                                return (
                                    <ListRow key={item.id} oneLineTitle title={item.name}
                                             sub={`${timeRange(slot.start, slot.end)} · ${teacherName(item.teacher)} · ${roomName(slot.room)}`}
                                             corner={<SchoolChip school={schoolOfClass(item)}/>}
                                             chips={<>
                                                 {clash ?
                                                     <Chip tone="warning">{t('classes.clashes', {name: clash})}</Chip>
                                                     : item.max !== undefined && <Chip>{t('classes.placesLeft', {n: placesLeft(item)})}</Chip>}
                                             </>}
                                             onClick={() => onJoin(item.id, day)}/>
                                );
                            })}
                        </ul>
                    )}
                    <p className="hint">{t('classes.joinWeekly')}</p>
                </>
            )}
        </>
    );
}

/**
 * One class (or package, or free-hours session) to join: how to pay, when to start, or a trial
 * (`?trial=1`, with its own day). The button says the price, so there's no confirmation repeating
 * it; joining a monthly plan or a package goes straight on to upload its screenshot.
 */
export function ClassDetail({id}: { id: string }) {
    const {base, router, guardian, student} = useStudent();
    const pack = PACKAGES.find(item => item.id === id);
    const free = id === 'libre';
    // Free hours: one session (?s=), booked on its own; its price per person goes by how many come.
    const freeSession = free ? SESSIONS.find(session => session.id === router.query.get('s')) : undefined;
    const freeClass = freeSession ? classById(freeSession.classId) : undefined;
    const freeTaken = freeSession?.expected ?? 0;
    const item = pack || free ? null : classById(id);
    const trialMode = router.query.get('trial') === '1' && Boolean(item);
    // From the calendar (?start=), the first session on or after the day tapped comes first.
    const from = router.query.get('start');
    const next = item ? SESSIONS.filter(session => session.classId === item.id && session.date > TODAY && (!from || session.date >= from)
        && session.status !== 'cancelled' && !isVacationDate(schoolOfClass(item), session.date)).slice(0, 4) : [];
    const [chosen, setHow] = useState('');
    const [start, setStart] = useState(next[0]?.id ?? '');
    const [trialDay, setTrialDay] = useState(next[0]?.id ?? '');
    const left = item ? placesLeft(item) : 1;
    const covered = item ? packageCovers(student, item.id) : false;
    const trialTaken = item ? (TRIALS_TAKEN[student] ?? []).includes(item.id) : true;
    const back = `${base}/classes${guardian ? `?kid=${student}` : ''}`;
    const kidQuery = guardian ? `&kid=${student}` : '';
    const name = pack ? packName(pack.id) : freeClass?.name ?? item?.name ?? '';
    const school: SchoolId = pack ? pack.school ?? 'colibri' : item ? schoolOfClass(item) : freeClass ? schoolOfClass(freeClass) : 'colibri';
    const freeAmount = freePrice(school, freeTaken + 1);
    // The school's own prices: one it hasn't set isn't offered (the database would refuse it anyway).
    const visitPrice = PRICES.find(price => price.kind === 'visit' && (price.school ?? 'colibri') === school)?.amount;
    const trialPrice = PRICES.find(price => price.kind === 'trial' && (price.school ?? 'colibri') === school)?.amount;
    // A first class at a school also owes its registration fee: said here, paid with its own screenshot.
    const fee = owedFee(plansFor(guardian), school, student, guardian);
    const toast = useToast();
    /** In the live app, the database saves it (and may refuse: full, a clash, no price); the screen moves on once it's saved. */
    const saved = async (kind: 'enroll' | 'package' | 'trial' | 'free', sessionId: string) => {
        if (!LIVE.on) return true;
        const problem = await liveJoin({student, kind, classId: item?.id, packageId: pack?.id, how, sessionId});
        if (problem) toast(t('live.refused', {reason: problem}));
        return !problem;
    };
    // Each school has its own payment day for the student.
    const payDay = (studentsOf(school).find(row => row.id === student) ?? studentById(student)).paymentDay;
    // A guardian reads about their child (by first name), and pays for them.
    const kid = guardian ? personName(studentById(student).name).split(' ')[0] : '';
    const visitMethods = listOf(methodsFor(school, 'visit').map(value => methodText(school, value)));

    const howOptions = item ? [
        ...(item.monthly ? [{
            value: 'monthly',
            label: `${t('enroll.monthly')} · ${money(item.monthly.price)}`,
            // The methods this school takes for a month (its own list).
            hint: t('enroll.monthlyHint', {amount: money(item.monthly.price), n: item.monthly.sessions,
                methods: listOf(methodsFor(school, 'monthly').map(value => methodText(school, value)))})
        }] : []),
        ...(item.perVisit && visitPrice !== undefined ? [{
            value: 'visit',
            label: t('enroll.visit'),
            hint: t('enroll.visitHint', {amount: money(visitPrice ?? 0),
                methods: listOf(methodsFor(school, 'visit').map(value => methodText(school, value)))})
        }] : []),
    ] : [];
    const how = howOptions.length === 1 ? howOptions[0].value : chosen;
    const monthlyPrice = pack ? pack.price : how === 'monthly' && item?.monthly ? item.monthly.price : null;

    /** Saved: a month to pay goes on to its upload (the new plan picked); per visit there's nothing to pay yet. */
    const joined = () => {
        if (monthlyPrice === null) {
            toast(guardian ? t('detail.enrolledVisitKid', {name, kid}) : t('detail.enrolledVisit', {name}));
            router.replace(back);
            return;
        }
        // The live app finds the plan it just saved; the prototype builds it from the class or package.
        const enrollment = LIVE.on ? [...ENROLLMENTS].reverse().find(e => e.student === student && (pack ? e.packageId === pack.id : e.classId === item?.id)) : undefined;
        const plan = LIVE.on ? (enrollment ? `${pack ? 'p' : 'm'}:${enrollment.id}` : '') : `new&c=${id}`;
        router.replace(plan ? `${base}/upload?plan=${plan}&joined=${encodeURIComponent(name)}${kidQuery}` : `${base}/payments`);
    };

    const enroll = async () => {
        if (free) {
            // Booked: its screenshot is next, like a trial's.
            if (freeSession && await saved('free', freeSession.id)) {
                router.replace(`${base}/upload?plan=free&s=${freeSession.id}&joined=${encodeURIComponent(name)}${kidQuery}`);
            }
            return;
        }
        if (await saved(pack ? 'package' : 'enroll', start)) joined();
    };

    const trial = async () => {
        if (!item || !await saved('trial', trialDay)) return;
        router.replace(`${base}/upload?plan=trial&c=${item.id}&s=${trialDay}&joined=${encodeURIComponent(t('payments.trialOf', {name}))}${kidQuery}`);
    };

    // A student holds a package once: taking it again would charge twice for the same classes.
    const hasPack = pack ? ENROLLMENTS.some(enrollment => enrollment.student === student && enrollment.packageId === pack.id) : false;
    const clash = item ? clashOf(student, item) : undefined;
    const canEnroll = pack ? !hasPack : free ? Boolean(freeSession) && freeLeft(freeSession as typeof SESSIONS[number]) > 0 : left > 0 && !covered && !clash && Boolean(how) && Boolean(start);
    const why = hasPack ? (guardian ? t('detail.whyHasPackageKid', {kid}) : t('detail.whyHasPackage')) : item && left === 0 ? t('detail.whyFull') : clash ? t('detail.whyClash', {name: clash})
        : covered ? undefined : item && !how ? t('detail.whyHow') : undefined;
    const canTrial = Boolean(item) && trialPrice !== undefined && !trialTaken && !covered && !clash && left > 0;
    const feeLine = fee && <p className="hint">{t('detail.feeToo', {amount: money(fee.amount)})}</p>;

    if (trialMode && item) {
        return (
            <Screen title={name} subtitle={guardian ? studentById(student).name : undefined} back={back} nav={false}
                    footer={<button type="button" className="btn btn-lg" disabled={!canTrial || !trialDay} onClick={trial}>
                        {t('detail.book')}</button>}>
                <div className="card">
                    <span className="strong">{t('detail.trialHeading')}</span>
                    <span className="big num">{money(trialPrice ?? 0)}</span>
                    <span className="small">{teacherName(item.teacher)} · {roomName(item.slots[0]?.room ?? '')}</span>
                </div>
                <SelectField id="cd-trial-day" label={t(guardian ? 'detail.trialDayKid' : 'detail.trialDay')} value={trialDay} onChange={setTrialDay}
                             options={next.map(session => ({
                                 value: session.id,
                                 label: `${dayShort(session.date)} · ${time(session.start)}`
                             }))}/>
                {feeLine}
            </Screen>
        );
    }

    return (
        <Screen title={name} subtitle={guardian ? studentById(student).name : undefined} back={back} nav={false}
                note={canEnroll ? undefined : why}
            // A class the package already covers has nothing to join: it shows when it meets instead.
                footer={covered || hasPack ? undefined : (
                    <>
                        {canTrial && (
                            <button type="button" className="btn btn-secondary"
                                    onClick={() => router.navigate(router.withQuery('trial', '1'))}>
                                {t('detail.trialButton', {price: money(trialPrice ?? 0)})}
                            </button>
                        )}
                        <button type="button" className="btn btn-lg" disabled={!canEnroll} onClick={enroll}>
                            {free ? t('detail.book') : monthlyPrice !== null
                                ? guardian ? t('detail.enrollMonthlyKid', {price: money(monthlyPrice), kid}) : t('detail.enrollMonthly', {price: money(monthlyPrice)})
                                : guardian ? t('detail.enrollKid', {kid}) : t('detail.enroll')}
                        </button>
                    </>
                )}>
            {item && (
                <div className="card">
                    <div className="row"><span className="small">{slots(item)}</span><SchoolChip
                        school={schoolOfClass(item)}/></div>
                    <span className="small">{teacherName(item.teacher)} · {roomName(item.slots[0]?.room ?? '')}</span>
                    <span className="small muted">{t('detail.dates', {
                        from: dayMonth(item.from),
                        until: dayMonth(item.until)
                    })}</span>
                    {/* A class with no maximum has no places to count. */}
                    {item.max !== undefined && <Chip
                        tone={left === 0 ? 'cancelled' : undefined}>{left === 0 ? t('classes.full') : t('detail.places', {
                        n: left,
                        of: item.max
                    })}</Chip>}
                </div>
            )}
            {pack && (
                <PackageWeek pack={pack}/>
            )}
            {free && (freeSession && freeClass ? (
                <div className="card">
                    <div className="row"><span className="small">{dayShort(freeSession.date)} · {timeRange(freeSession.start, freeSession.end)}</span>
                        <SchoolChip school={school}/></div>
                    <span className="small">{teacherName(freeClass.teacher)} · {roomName(freeSession.room)}</span>
                    <span className="small">{t('detail.freeBody', {amount: money(freeAmount), n: freeTaken + 1})}</span>
                    <Chip tone={freeLeft(freeSession) === 0 ? 'cancelled' : undefined}>{t('plan.booked', {n: freeTaken, of: freeClass.max ?? 0})}</Chip>
                </div>
            ) : <Empty>{t('classes.noFreeHours')}</Empty>)}
            {covered && (
                <>
                    <Banner tone="ok">{guardian ? t('detail.whyCoveredKid', {kid}) : t('detail.whyCovered')}</Banner>
                    <h2 className="section-title">{t('classSheet.next')}</h2>
                    {next.map(session => <SessionCard key={session.id} session={session} showDate/>)}
                </>
            )}
            {hasPack && <Banner tone="ok">{guardian ? t('detail.hasPackageKid', {kid}) : t('detail.hasPackage')}</Banner>}
            {pack && !hasPack && <>
                <p className="hint">{t('detail.packagePayDay', {day: payDay})}</p>
                {feeLine}
            </>}
            {clash && <Banner tone="warning">{t('detail.clash', {name: clash})}</Banner>}
            {item && left > 0 && !covered && !clash && (
                <>
                    {howOptions.length === 1 ? (
                        <div className="row"><span className="muted">{t('detail.how')}</span><span
                            className="strong">{howOptions[0].label}</span></div>
                    ) : (
                        <SelectField id="cd-how" label={t('detail.how')} value={how} onChange={setHow}
                                     placeholder={t('common.pick')} options={howOptions}/>
                    )}
                    <SelectField id="cd-start" label={t(guardian ? 'detail.startKid' : 'detail.start')} value={start} onChange={setStart}
                                 options={next.map(session => ({
                                     value: session.id,
                                     label: `${dayShort(session.date)} · ${time(session.start)}`
                                 }))}/>
                    <p className="hint">{how === 'visit' ? t(guardian ? 'detail.visitPaysKid' : 'detail.visitPays', {price: money(visitPrice ?? 0), methods: visitMethods}) : t('detail.payDay', {day: payDay})}</p>
                    {feeLine}
                </>
            )}
            {item && trialTaken && !covered && <p className="hint">{guardian ? t('detail.trialTakenKid', {kid}) : t('detail.trialTaken')}</p>}
        </Screen>
    );
}
