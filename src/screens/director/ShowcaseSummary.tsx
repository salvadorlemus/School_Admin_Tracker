import type {ReactNode} from 'react';
import {t} from '../../lib/texts';
import {dayLong, dayShort, money, personName, timeRange} from '../../lib/format';
import {studentById, studentsHere} from '../../mock/data';
import {isOver, lastDay, SHOWCASES, slotsOf, type Showcase} from '../../mock/showcases';
import {showcaseMoney, slotSales, TICKET_ORDERS} from '../../mock/tickets';
import {EVALUATIONS, evaluationProgress, evaluationsClose, evaluationsClosed, ranking} from '../../mock/evaluations';
import {overall, resultsOf, resultsShow, reviewDates} from '../../mock/reviews';
import {Parts} from '../../ui/Display';

type Tone = 'good' | 'watch' | 'bad';

/** The numbers of one función, to show and to compare with the one before. */
function numbers(showcase: Showcase) {
    const slots = slotsOf(showcase);
    const sales = slots.map(slot => ({slot, ...slotSales(slot.id)}));
    const sold = sales.reduce((n, row) => n + row.sold, 0);
    const came = sales.reduce((n, row) => n + row.used, 0);
    const seats = slots.reduce((n, slot) => n + (slot.seats ?? 0), 0);
    const totals = showcaseMoney(showcase.id);
    const presale = showcase.presalePrice !== undefined && showcase.presalePrice !== showcase.ticketPrice
        ? TICKET_ORDERS.filter(order => order.showcaseId === showcase.id && order.state === 'confirmed' && order.unitPrice === showcase.presalePrice)
            .reduce((n, order) => n + order.quantity, 0) : 0;
    const solos = slots.flatMap(slot => slot.performers);
    const performers = new Set(solos.map(solo => solo.student));
    const active = studentsHere().filter(student => student.status === 'active').length;
    return {
        sales,
        sold,
        came,
        seats,
        occupancy: seats ? sold / seats : 0,
        totals,
        presale,
        solos: solos.length,
        performers: performers.size,
        repeated: [...performers].filter(student => solos.filter(solo => solo.student === student).length > 1).length,
        share: active ? performers.size / active : 0,
    };
}

const pct = (value: number) => `${Math.round(value * 100)}%`;
/** Seats: 80% or more full is good, half or more is worth watching, less needs attention. */
const occupancyTone = (value: number): Tone => value >= 0.8 ? 'good' : value >= 0.5 ? 'watch' : 'bad';
/** Students taking part: 30% of the active ones or more is good, 15% worth watching. */
const shareTone = (value: number): Tone => value >= 0.3 ? 'good' : value >= 0.15 ? 'watch' : 'bad';

/** Up or down against the función before, in its colour. */
function Trend({now, last, kind, name}: {
    now: number;
    last: number;
    kind: 'count' | 'money' | 'share';
    name: string
}) {
    const diff = kind === 'share' ? Math.round(now * 100) - Math.round(last * 100) : now - last;
    const tone: Tone = diff === 0 ? 'watch' : diff > 0 ? 'good' : 'bad';
    const amount = kind === 'money' ? money(Math.abs(diff)) : kind === 'share' ? t('ins.points', {n: Math.abs(diff)}) : String(Math.abs(diff));
    return <span className="trend" data-tone={tone}>{diff > 0 ? '▲' : diff < 0 ? '▼' : '='} {t('sum.vs', {
        amount,
        name
    })}</span>;
}

/** One part of the summary: a big number in its colour, said in words too, and what's under it. */
function Part({title, value, tone, trend, children}: {
    title: string;
    value: string;
    tone?: Tone;
    trend?: ReactNode;
    children?: ReactNode
}) {
    return (
        <section className="metric metric-wide" data-tone={tone}>
            <span className="small">{title}</span>
            <span className="metric-value num">{value}</span>
            {tone && <span className="metric-tone">{t(`ins.tone.${tone}` as const)}</span>}
            {trend}
            {children}
        </section>
    );
}

/**
 * A función's summary, once its last bloque is over (the tab it opens on then): the audience, the
 * money, who took part, and the evaluations, each compared with the school's función before. Teacher
 * ratings show only while they exist (they're deleted two weeks after).
 */
export function ShowcaseSummary({showcase}: { showcase: Showcase }) {
    const now = numbers(showcase);
    const previous = SHOWCASES.filter(other => other.school === showcase.school && other.id !== showcase.id && isOver(other) && lastDay(other) < lastDay(showcase))
        .sort((a, b) => lastDay(b).localeCompare(lastDay(a)))[0];
    const before = previous ? numbers(previous) : undefined;
    const priced = showcase.ticketPrice !== undefined;
    const places = ranking(showcase, student => personName(studentById(student).name));
    const progress = evaluationProgress(showcase);
    const performerIds = new Set(showcase.slots.flatMap(slot => slot.performers.map(performer => performer.id)));
    const hidden = EVALUATIONS.filter(item => performerIds.has(item.performerId) && item.hidden).length;
    const scores = EVALUATIONS.filter(item => performerIds.has(item.performerId)).flatMap(item => Object.values(item.scores));
    const ratings = resultsShow(showcase) ? resultsOf(showcase.id) : [];
    const dates = reviewDates(showcase);
    return (
        <>
            {previous && <p className="small muted">{t('sum.comparing', {name: previous.name})}</p>}
            <div className="card-grid">
                {priced && (
                    <Part title={t('sum.audience')} value={now.seats ? pct(now.occupancy) : String(now.sold)}
                          tone={now.seats ? occupancyTone(now.occupancy) : undefined}
                          trend={before && (now.seats ? <Trend now={now.occupancy} last={before.occupancy} kind="share"
                                                               name={previous?.name ?? ''}/>
                              : <Trend now={now.sold} last={before.sold} kind="count" name={previous?.name ?? ''}/>)}>
                        <Parts className="small"
                               items={[t('sum.sold', {n: now.sold}), t('sum.came', {n: now.came}), t('sum.noShow', {n: Math.max(0, now.sold - now.came)})]}/>
                        <ul className="list">
                            {now.sales.map(row => (
                                <li key={row.slot.id} className="list-row">
                                    <span className="grow">
                                        <span className="list-row-title"><Parts
                                            items={[dayShort(row.slot.date), timeRange(row.slot.start, row.slot.end)]}/></span>
                                        <Parts className="list-row-sub" items={[row.slot.seats ? t('tickets.soldOf', {
                                            sold: row.sold,
                                            seats: row.slot.seats
                                        }) : t('tickets.soldN', {n: row.sold}), t('tickets.usedN', {n: row.used})]}/>
                                    </span>
                                    {row.slot.seats ?
                                        <span className="strong num">{pct(row.sold / row.slot.seats)}</span> : null}
                                </li>
                            ))}
                        </ul>
                        <span className="small muted">{t('sum.audienceRule')}</span>
                    </Part>
                )}
                {priced && (
                    <Part title={t('tickets.income')} value={money(now.totals.income)}
                          trend={before && <Trend now={now.totals.income} last={before.totals.income} kind="money"
                                                  name={previous?.name ?? ''}/>}>
                        <Parts className="small" items={[
                            t('sum.perTicket', {amount: money(now.totals.tickets ? Math.round(now.totals.income / now.totals.tickets) : 0)}),
                            ...(now.presale ? [t('sum.presale', {n: now.presale})] : []),
                            ...(now.totals.pendingTickets ? [t('tickets.nPending', {
                                n: now.totals.pendingTickets,
                                total: money(now.totals.pendingMoney)
                            })] : []),
                        ]}/>
                        <ul className="list">
                            {now.totals.byChannel.filter(row => row.tickets > 0).map(row => (
                                <li key={row.channel} className="list-row">
                                    <span className="grow">{t(`tickets.channel.${row.channel}`)}</span>
                                    <Parts className="small num"
                                           items={[t('tickets.nTickets', {n: row.tickets}), money(row.income)]}/>
                                </li>
                            ))}
                        </ul>
                    </Part>
                )}
                <Part title={t('sum.participation')} value={pct(now.share)} tone={shareTone(now.share)}
                      trend={before &&
                          <Trend now={now.share} last={before.share} kind="share" name={previous?.name ?? ''}/>}>
                    <Parts className="small"
                           items={[t('sum.performers', {n: now.performers}), t('sum.solos', {n: now.solos}),
                               ...(now.repeated ? [t('sum.repeated', {n: now.repeated})] : [])]}/>
                    <span className="small muted">{t('sum.participationRule')}</span>
                </Part>
                {evaluationsClosed(showcase) ? (
                    <Part title={t('sum.evaluations')}
                          value={scores.length ? (scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(1) : '—'}>
                        <Parts className="small" items={[t('sum.evaluated', {
                            done: progress.done,
                            of: progress.of
                        }), ...(hidden ? [t('sum.hidden', {n: hidden})] : [])]}/>
                        {places.length > 0 && (
                            <ol className="list">
                                {places.slice(0, 3).map(row => (
                                    <li key={row.student} className="list-row">
                                        <span className="rank num">{row.place}</span>
                                        <span className="grow list-row-title">{personName(row.name)}</span>
                                        <span className="strong num">{row.average.toFixed(1)}</span>
                                    </li>
                                ))}
                            </ol>
                        )}
                        <span className="small muted">{t('sum.averageHow')}</span>
                    </Part>
                ) : (
                    <Part title={t('sum.evaluations')} value={`${progress.done} / ${progress.of}`}>
                        <span
                            className="small">{t('sum.evaluationsLater', {when: dayLong(evaluationsClose(showcase))})}</span>
                    </Part>
                )}
                {ratings.length > 0 && dates && (
                    <Part title={t('sum.ratings')}
                          value={(ratings.reduce((sum, row) => sum + overall(row.scores), 0) / ratings.length).toFixed(1)}>
                        <Parts className="small"
                               items={[t('sum.teachersRated', {n: ratings.length}), t('sum.answers', {n: ratings.reduce((n, row) => n + row.answers, 0)})]}/>
                        <span className="small muted">{t('sum.ratingsGone', {when: dayLong(dates.gone)})}</span>
                    </Part>
                )}
            </div>
        </>
    );
}
