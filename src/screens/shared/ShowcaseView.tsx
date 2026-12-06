import {t} from '../../lib/texts';
import {TicketsSection} from './Tickets';
import {ShowcaseCard} from './pieces';
import {RateSection, ReviewResults} from './Reviews';
import {EvaluateSection, MyResultsSection, RankingSection} from './Evaluations';
import {dayLong, personName, timeRange} from '../../lib/format';
import {BOARD_READERS, STAFF_ME, type SchoolId} from '../../mock/data';
import {evaluatorsOf, performancesOf, performerName, showcaseById, showcasesOn, slotDays, slotsOf, slotStarted} from '../../mock/showcases';
import {useRouter} from '../../lib/router';
import {TODAY} from '../../mock/data';
import {Screen} from '../../ui/Screen';
import {Empty} from '../../ui/Fields';
import {Chip} from '../../ui/Display';
import {showcaseWhen} from './labels';
import {Icon} from '../../ui/Icon';

/**
 * A function for students, guardians and teachers, opened from its post on the board: its
 * programme, each block with its theme (a teacher also sees each line-up; a student or guardian only
 * the blocks, theirs marked: the database gives them only their own solos), and the reader's part in it: a student's (or guardian's children's) performances, a teacher's students.
 */
export function ShowcaseView({id, role}: { id: string; role: 's' | 'g' | 't' }) {
    const router = useRouter();
    const showcase = showcaseById(id);
    const home = role === 't' ? '/t/schedule' : `/${role}/home`;
    if (!showcase) {
        return <Screen title={t('showcase.chip')} back={home} nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    }
    const readers = role === 't' ? [] : BOARD_READERS[role] ?? [];
    const mine = performancesOf(readers).filter(item => item.showcase.id === id);
    return (
        <Screen title={showcase.name} subtitle={showcaseWhen(showcase)} back={home} nav={false}>
            {role !== 't' && (
                <>
                    <h2 className="section-title">{t(role === 'g' ? 'showcase.theirPerformances' : 'showcase.yourPerformances')}</h2>
                    {mine.length === 0 ? <p className="hint">{t('showcase.notPerforming')}</p> : mine.map(({
                                                                                                               slot,
                                                                                                               performer
                                                                                                           }) => (
                        <article key={performer.id} className="card card-accent">
                            {role === 'g' &&
                                <span className="strong">{personName(performerName(performer))}</span>}
                            <span
                                className={role === 'g' ? 'small' : 'strong'}>{dayLong(slot.date)} · {timeRange(slot.start, slot.end)}</span>
                            {slot.theme && <span className="small strong">{slot.theme}</span>}
                            <span className="small">{[slot.place, performer.piece].filter(Boolean).join(' · ')}</span>
                        </article>
                    ))}
                </>
            )}
            {role !== 't' && <RateSection showcase={showcase} role={role}/>}
            {role !== 't' && <MyResultsSection showcase={showcase} students={readers}/>}
            {role === 't' && <EvaluateSection showcase={showcase}/>}
            <RankingSection showcase={showcase} mine={readers}/>
            {role === 't' && <ReviewResults showcase={showcase} role="t"/>}
            <TicketsSection showcase={showcase} role={role}/>
            <h2 className="section-title">{t('showcase.programme')}</h2>
            {role === 't' && slotsOf(showcase).some(slot => !slotStarted(slot)) && <p className="small">{t('showcase.teacherProgramme')}</p>}
            {slotDays(showcase).map(day => (
                <section key={day.date} className="stack">
                    <h3 className="label">{dayLong(day.date)}</h3>
                    <ul className="list">
                        {day.slots.map(item => {
                            // Students and guardians see the blocks, not who else performs in them.
                            const lineUp = role === 't' ? item.performers : [];
                            // A teacher's own: performers who came to their sessions, the ones they'll evaluate.
                            const own = role === 't' ? lineUp.filter(performer => evaluatorsOf(performer, item.date).includes(STAFF_ME.t)).length : 0;
                            const theirs = mine.some(performance => performance.slot.id === item.id);
                            // A teacher opens a bloque that hasn't started to add their own students.
                            const opens = role === 't' && !slotStarted(item);
                            const css = theirs ? 'list-row list-row-mine' : 'list-row';
                            const content = (
                                <>
                                    <span className="grow">
                                        <span className="list-row-title num">{timeRange(item.start, item.end)}</span>
                                        {item.theme && <span className="list-row-sub strong">{item.theme}</span>}
                                        <span className="list-row-sub">{item.place}</span>
                                        {(theirs || own > 0) && (
                                            <span className="wrap">
                                                {theirs && <Chip
                                                    tone="confirmed">{t(role === 'g' ? 'showcase.childPerforms' : 'showcase.youPerform')}</Chip>}
                                                {own > 0 && <Chip tone="confirmed">{t('showcase.yourStudents', {n: own})}</Chip>}
                                            </span>
                                        )}
                                    </span>
                                    {opens && <span className="chev"><Icon name="chevron" size={18}/></span>}
                                </>
                            );
                            return (
                                <li key={item.id}>
                                    {opens
                                        ? <button type="button" className={css} onClick={() => router.navigate(`/t/showcase/${id}/slots/${item.id}`)}>{content}</button>
                                        : <div className={css}>{content}</div>}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </Screen>
    );
}

/** A day's función on a calendar: a card opening its programme, with that day's bloques (a student's, at their school). */
export function ShowcaseDayCards({date, role, school}: { date: string; role: 's' | 'g' | 't'; school?: SchoolId }) {
    const router = useRouter();
    return <>{showcasesOn(date, school).map(({showcase, slots}) => (
        <ShowcaseCard key={showcase.id} label={t('showcase.chip')} name={showcase.name} sub={`${timeRange(slots[0].start, slots.at(-1)?.end ?? slots[0].end)} · ${t('showcase.slotsCount', {n: slots.length})}`}
                      onClick={() => router.navigate(`/${role}/showcase/${showcase.id}`)}/>
    ))}</>;
}

/**
 * On a student's (or guardian's) Home: their next performance in a función, until it's given, as a
 * card opening the función (the board's post says the same, but it scrolls away with other posts).
 */
/** Their (or their children's) next performance, until it's given. */
export const nextPerformance = (role: 's' | 'g') => performancesOf(BOARD_READERS[role] ?? []).filter(item => item.slot.date >= TODAY)
    .sort((a, b) => (a.slot.date + a.slot.start).localeCompare(b.slot.date + b.slot.start))[0];

export function NextPerformance({role}: { role: 's' | 'g' }) {
    const router = useRouter();
    const next = nextPerformance(role);
    if (!next) return null;
    const {showcase, slot, performer} = next;
    return (
        <ShowcaseCard label={role === 'g' ? t('showcase.nextFor', {name: personName(performerName(performer)).split(' ')[0]}) : t('showcase.nextYours')}
                      name={showcase.name} sub={[`${dayLong(slot.date)} · ${timeRange(slot.start, slot.end)}`, slot.theme].filter(Boolean).join(' · ')}
                      onClick={() => router.navigate(`/${role}/showcase/${showcase.id}`)}/>
    );
}
