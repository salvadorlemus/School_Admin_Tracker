import {Fragment, useState} from 'react';
import {t} from '../../lib/texts';
import {Icon} from '../../ui/Icon';
import {dayMonth, dayShort, money, timeRange} from '../../lib/format';
import {useRouter} from '../../lib/router';
import {classById, PRICES, TODAY, type SchoolId} from '../../mock/data';
import {
    answerTeacherPayment,
    nextPayday,
    paymentsFor,
    payRule,
    type PayRule,
    periodsOf,
    ruleFor,
    teacherPay
} from '../../mock/pay';
import {ListRow, MenuText, TextArea} from '../../ui/Fields';
import {Sheet, useSheetRoute, useToast} from '../../ui/Layers';
import {Chip} from '../../ui/Display';
import {useFileUrl} from '../../live/files';

/** One line saying how this school pays, so the amounts can be checked by hand. */
export function schemeLine(rule: PayRule, teacher?: string): string {
    if (rule.scheme === 'perSession') return t('pay.lineSession', {amount: money(teacher ? rule.perSession[teacher] ?? rule.defaultPerSession : rule.defaultPerSession)});
    if (rule.scheme === 'percent') {
        return t('pay.linePercent', {
            percent: rule.percent,
            visit: money(PRICES.find(price => price.kind === 'visit')?.amount ?? 0),
            totalpass: money(rule.totalpassValue),
        });
    }
    return t(rule.emptyPay ? 'pay.lineTiersEmpty' : 'pay.lineTiers', {
        empty: money(rule.emptyPay),
        tiers: rule.tiers.map(tier => `${tierRange(tier)}: ${money(tier.amount)}`).join(' · '),
    });
}

/** What counts toward a teacher's pay (rule 24), one short line each. */
export function PayRules() {
    return <ul className="hint">{t('pay.rules').split('\n').map(line => <li key={line}>{line}</li>)}</ul>;
}

const tierRange = (tier: PayRule['tiers'][number]) => tier.to === undefined ? t('pay.orMore', {n: tier.from}) : tier.to === tier.from ? String(tier.from) : `${tier.from}–${tier.to}`;

/** How this school pays, under a teacher's pay: the ranges one under another, so their numbers don't run together. */
function SchemeHint({rule, teacher}: { rule: PayRule; teacher: string }) {
    const trial = rule.trialPay ? <span>{t('pay.trialLine', {amount: money(rule.trialPay)})}</span> : null;
    if (rule.scheme !== 'tiers') return <div className="hint stack-sm"><span>{schemeLine(rule, teacher)}</span>{trial}</div>;
    return (
        <div className="hint stack-sm">
            <span>{t('pay.tiersIntro')}</span>
            <dl className="dl pay-tiers">
                {rule.tiers.map(tier => (
                    <Fragment key={tier.from}>
                        <dt className="num">{tierRange(tier)}</dt>
                        <dd className="num">{money(tier.amount)}</dd>
                    </Fragment>
                ))}
            </dl>
            <span>{rule.emptyPay ? t('pay.tiersEmptyPays', {empty: money(rule.emptyPay)}) : t('pay.tiersEmptyNone')}</span>
            {trial}
        </div>
    );
}

/** A closed period's payment: what the school recorded and whether the teacher confirmed it. */
function PaymentStatus({teacher, school, period, payday, due, viewer}: {
    teacher: string;
    school: SchoolId;
    period: string;
    payday: string;
    due: number;
    viewer: 'teacher' | 'director';
}) {
    const router = useRouter();
    const toast = useToast();
    const flag = useSheetRoute('flag');
    const receiptSheet = useSheetRoute('receipt');
    const [note, setNote] = useState('');
    const [, redraw] = useState(0);
    const entries = paymentsFor(teacher, school, period);
    const last = entries[entries.length - 1];
    const shownReceipt = entries.find(item => item.id === receiptSheet.item);
    // The live app's receipt comes from the private bucket; the prototype's is the photo in memory.
    const receiptLink = useFileUrl(shownReceipt?.receiptPath);
    const receiptSrc = shownReceipt?.receiptUrl ?? receiptLink;
    const paid = entries.reduce((sum, item) => sum + item.amount, 0);
    const record = () => router.navigate(`/d/teachers/${teacher}/pay/record?period=${period}`);
    if (!last) {
        return viewer === 'director' ? (
            <div className="card">
                <div className="row"><span className="strong">{t('tpayRec.toPay', {amount: money(due)})}</span><Chip
                    tone="warning">{t('tpayRec.stateUnpaid')}</Chip></div>
                <span className="small muted">{t('tpayRec.payday', {when: dayMonth(payday)})}</span>
                <button type="button" className="btn" onClick={record}><Icon name="pay" size={18}/>{t('tpayRec.record')}
                </button>
            </div>
        ) : <p className="small muted">{t('tpayRec.notYetTeacher', {when: dayMonth(payday)})}</p>;
    }
    const chip = {
        paid: <Chip tone="uploaded">{t('tpayRec.statePaid')}</Chip>,
        confirmed: <Chip tone="confirmed">{t('tpayRec.stateConfirmed')}</Chip>,
        flagged: <Chip tone="rejected">{t('tpayRec.stateFlagged')}</Chip>,
    }[last.state];
    return (
        <div className="card">
            <div className="row"><span className="strong">{t('tpayRec.paidTotal', {amount: money(paid)})}</span>{chip}
            </div>
            {entries.map(item => (
                <span key={item.id} className="small">{t('tpayRec.entry', {
                    amount: money(item.amount),
                    when: dayMonth(item.date),
                    method: t(`method.${item.method}` as const)
                })}
                    {item.note ? ` · “${item.note}”` : ''}
                    {item.receipt && <> · <button type="button" className="link-btn"
                                                  onClick={() => receiptSheet.show(item.id)}>{t('tpayRec.seeReceipt')}</button></>}</span>
            ))}
            {paid !== due && <span className="small muted">{t('tpayRec.calculated', {amount: money(due)})}</span>}
            {last.state === 'flagged' && <span className="small text-rejected">“{last.flagNote}”</span>}
            {viewer === 'teacher' && last.state === 'paid' && (
                <div className="btn-row">
                    <button type="button" className="btn btn-secondary"
                            onClick={() => flag.show()}>{t('tpayRec.notMatching')}</button>
                    <button type="button" className="btn" onClick={() => {
                        answerTeacherPayment(last.id, true);
                        redraw(n => n + 1);
                        toast(t('tpayRec.confirmedToast'));
                    }}>{t('tpayRec.received')}</button>
                </div>
            )}
            {viewer === 'director' && last.state === 'flagged' && (
                <button type="button" className="btn btn-secondary" onClick={record}>{t('tpayRec.recordMore')}</button>
            )}
            <Sheet open={receiptSheet.open} onClose={receiptSheet.close} title={t('tpayRec.receiptTitle')}
                   subtitle={shownReceipt ? t('tpayRec.entry', {
                       amount: money(shownReceipt.amount),
                       when: dayMonth(shownReceipt.date),
                       method: t(`method.${shownReceipt.method}` as const)
                   }) : undefined}>
                {receiptSrc ?
                    <img className="receipt-full" src={receiptSrc} alt={t('tpayRec.receiptAlt')}/>
                    : <div className="proof-image">{t('review.imagePlaceholder')}</div>}
            </Sheet>
            <Sheet open={flag.open} onClose={flag.close} title={t('tpayRec.flagTitle')}
                   footer={<>
                       {note.trim().length < 3 && <p className="hint center">{t('tpayRec.flagNeed')}</p>}
                       <button type="button" className="btn btn-lg" disabled={note.trim().length < 3} onClick={() => {
                           answerTeacherPayment(last.id, false, note.trim());
                           setNote('');
                           flag.close();
                           toast(t('tpayRec.flaggedToast'));
                       }}>{t('tpayRec.flagSend')}</button>
                   </>}>
                <p className="small">{t('tpayRec.flagBody', {amount: money(paid), due: money(due)})}</p>
                <TextArea id="flag-note" label={t('tpayRec.flagNote')} value={note} onChange={setNote}/>
            </Sheet>
        </div>
    );
}

/**
 * A teacher's pay by period (the school's pay days): the students that count and the amount side
 * by side, per class, each class opening its sessions. The teacher sees their own; a director, any
 * teacher's from their file.
 */
export function PayView({teacher, school, viewer = 'teacher'}: {
    teacher: string;
    school: SchoolId;
    viewer?: 'teacher' | 'director'
}) {
    const router = useRouter();
    const sheet = useSheetRoute('pay');
    const periods = periodsOf(payRule(school));
    const picked = periods.find(period => period.from === router.query.get('period')) ?? periods[0];
    const rule = ruleFor(school, picked);
    const pay = teacherPay(teacher, school, picked);
    const open = pay.classes.find(item => item.classId === sheet.item);
    return (
        <>
            <div className="heading-pick">{t('pay.periodPick')}<MenuText id="pay-period" label={t('pay.period')}
                                                                         value={picked.from}
                                                                         onChange={value => router.replace(router.withQuery('period', value === periods[0].from ? null : value))}
                                                                         options={periods.map(period => ({
                                                                             value: period.from,
                                                                             label: t(period.current ? 'pay.periodNow' : 'pay.periodPaid', {
                                                                                 from: Number(period.from.slice(8)),
                                                                                 to: dayMonth(period.to),
                                                                                 payday: dayMonth(period.payday),
                                                                             }),
                                                                         }))}/></div>
            <>
                <div className="card">
                    <div className="two">
                        <div className="stack-sm">
                            <span className="small muted">{t('pay.counted')}</span>
                            <span className="huge num">{pay.counted}</span>
                        </div>
                        <div className="stack-sm">
                            <span className="small muted">{t(picked.current ? 'pay.soFar' : 'pay.paid')}</span>
                            <span className="huge num">{money(pay.amount)}</span>
                        </div>
                    </div>
                    <span
                        className="small">{t('pay.sessionsLine', {n: pay.sessions})}{pay.covered ? ` · ${t('pay.coveredLine', {n: pay.covered})}` : ''}</span>
                    {pay.pending > 0 &&
                        <span className="small">{nextPayday(picked, rule) >= TODAY
                            ? t('pay.pendingLine', {
                                amount: money(pay.pending),
                                n: pay.unpaid,
                                payday: dayMonth(nextPayday(picked, rule))
                            })
                            : t('pay.pendingPaid', {
                                amount: money(pay.pending),
                                payday: dayMonth(nextPayday(picked, rule))
                            })}</span>}
                    {picked.current &&
                        <span className="small muted">{t('pay.inProgress', {payday: dayMonth(picked.payday)})}</span>}
                </div>
                {!picked.current &&
                    <PaymentStatus teacher={teacher} school={school} period={picked.from} payday={picked.payday}
                                   due={pay.amount} viewer={viewer}/>}
                {pay.classes.length === 0 ? <p className="muted">{t('pay.none')}</p> : (
                    <ul className="list">
                        {pay.classes.map(item => (
                            <ListRow key={item.classId} title={classById(item.classId).name}
                                     sub={[t('pay.classLine', {sessions: item.sessions.length, n: item.counted}),
                                         item.trial ? t('pay.trialLine', {n: item.trial}) : '',
                                         item.guests ? t('pay.guestLine', {n: item.guests}) : '',
                                         item.unpaid ? t('pay.unpaidLine', {n: item.unpaid}) : ''].filter(Boolean).join(' · ')}
                                     right={<span className="big num">{money(item.amount)}</span>}
                                     onClick={() => sheet.show(item.classId)}/>
                        ))}
                    </ul>
                )}
            </>
            <SchemeHint rule={rule} teacher={teacher}/>
            <PayRules/>
            <Sheet open={sheet.open} onClose={sheet.close} title={open ? classById(open.classId).name : ''}
                   subtitle={open ? t('pay.classLine', {sessions: open.sessions.length, n: open.counted}) : undefined}>
                {open && (
                    <ul className="list">
                        {open.sessions.map(({session, turnout, counted, amount}) => (
                            <ListRow key={session.id}
                                     title={`${dayShort(session.date)} · ${timeRange(session.start, session.end)}`}
                                     sub={[t('pay.turnout', {
                                         n: counted,
                                         totalpass: turnout.totalpass,
                                         cash: turnout.cash
                                     }),
                                         turnout.trial ? t('pay.trialLine', {n: turnout.trial}) : '',
                                         turnout.unpaid ? t('pay.unpaidLine', {n: turnout.unpaid}) : '',
                                         session.substitute === teacher ? t('pay.youCovered') : ''].filter(Boolean).join(' · ')}
                                     right={<span className="num strong">{money(amount)}</span>}/>
                        ))}
                    </ul>
                )}
            </Sheet>
        </>
    );
}
