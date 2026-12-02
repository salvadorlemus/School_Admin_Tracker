import {useState} from 'react';
import {t} from '../../lib/texts';
import {dayLong, dayMonth, money, personName, timeRange} from '../../lib/format';
import {useEntryState, useRouter} from '../../lib/router';
import {BOARD_READERS, studentById} from '../../mock/data';
import {showcaseById, slotsOf, type Showcase, type ShowcaseSlot} from '../../mock/showcases';
import {
    buyTickets,
    cancelOrder,
    orderProof,
    orderSlot,
    ordersOf,
    orderTotal,
    priceToday,
    selling,
    slotSales,
    ticketsOf,
    type TicketOrder,
} from '../../mock/tickets';
import {Screen} from '../../ui/Screen';
import {Empty, ListRow, SelectField} from '../../ui/Fields';
import {Banner, Chip} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {Qr} from '../../ui/Qr';
import {useConfirm, useToast} from '../../ui/Layers';

/**
 * Tickets, for students and guardians (rule 26): the función's price (and its presale), buying in the
 * app (paid afterwards with a screenshot, like any other payment), and their tickets: one per person,
 * each with its QR and code, so each one can be sent to whoever uses it.
 */

/** "Boleto: $250 · preventa $200 hasta el 5 dic", or nothing before there's a price. */
export function priceLine(showcase: Showcase): string | undefined {
    if (showcase.ticketPrice === undefined) return undefined;
    const presale = showcase.presalePrice !== undefined && showcase.presaleUntil && priceToday(showcase) === showcase.presalePrice;
    return presale
        ? t('tickets.pricePresale', {
            price: money(showcase.ticketPrice),
            presale: money(showcase.presalePrice ?? 0),
            until: dayMonth(showcase.presaleUntil ?? '')
        })
        : t('tickets.price', {price: money(showcase.ticketPrice)});
}

/** A bloque as a choice: its day, time and theme. */
export const slotLabel = (slot: ShowcaseSlot) => [dayLong(slot.date), timeRange(slot.start, slot.end), slot.theme].filter(Boolean).join(' · ');

/** How full a bloque is, said only when it matters (it still sells: people can stand). */
export function fullness(slot: ShowcaseSlot): string | undefined {
    if (!slot.seats) return undefined;
    const {sold, pending} = slotSales(slot.id);
    const taken = sold + pending;
    if (taken >= slot.seats) return t('tickets.full');
    return taken >= slot.seats * 0.9 ? t('tickets.almostFull', {n: slot.seats - taken}) : undefined;
}

/** On a función's page: what tickets cost, the button to buy, and the reader's purchases with their tickets. */
export function TicketsSection({showcase, role}: { showcase: Showcase; role: 's' | 'g' }) {
    const router = useRouter();
    const orders = ordersOf(BOARD_READERS[role] ?? [], showcase.id);
    const line = priceLine(showcase);
    if (!line && orders.length === 0) return null;
    const canBuy = slotsOf(showcase).some(slot => selling(showcase, slot));
    return (
        <>
            <h2 className="section-title">{t('tickets.title')}</h2>
            {line && <p className="small">{line}</p>}
            {canBuy && (
                <button type="button" className="btn btn-secondary"
                        onClick={() => router.navigate(`/${role}/showcase/${showcase.id}/buy`)}>
                    <Icon name="plus"/>{t('tickets.buy')}
                </button>
            )}
            {orders.map(order => <OrderCard key={order.id} order={order} role={role}/>)}
        </>
    );
}

/** One purchase: still to pay (send the screenshot, or drop it), in review, or its tickets. */
function OrderCard({order, role}: { order: TicketOrder; role: 's' | 'g' }) {
    const router = useRouter();
    const confirm = useConfirm();
    const toast = useToast();
    const [, redraw] = useState(0);
    const slot = orderSlot(order);
    const proof = orderProof(order);
    const showcase = showcaseById(order.showcaseId);
    const whose = role === 'g' && order.student ? personName(studentById(order.student).name) : undefined;
    if (order.state === 'confirmed') {
        const tickets = ticketsOf(order.id);
        return (
            <section className="stack" aria-label={t('tickets.orderN', {n: order.quantity})}>
                {tickets.map(ticket => (
                    <article key={ticket.id} className={ticket.usedAt ? 'card ticket ticket-used' : 'card ticket'}>
                        <Qr value={`LYRA-T:${ticket.code}`} size={150} label={t('tickets.qr', {code: ticket.code})}/>
                        <span className="ticket-code num">{ticket.code}</span>
                        <span className="strong">{showcase?.name}</span>
                        {slot && <span className="small">{slotLabel(slot)}</span>}
                        {slot && <span className="small">{slot.place}</span>}
                        <span className="small muted">{t('tickets.nOfM', {
                            n: ticket.number,
                            m: order.quantity
                        })}{whose ? ` · ${whose}` : ''}</span>
                        {ticket.usedAt && <Chip>{t('tickets.used')}</Chip>}
                    </article>
                ))}
                <p className="hint">{t('tickets.shareHint')}</p>
            </section>
        );
    }
    const waiting = proof && proof.state === 'uploaded';
    return (
        <article className="card">
            <span className="strong">{t('tickets.orderN', {n: order.quantity})}{whose ? ` · ${whose}` : ''}</span>
            {slot && <span className="small">{slotLabel(slot)}</span>}
            <span className="small">{t('tickets.total', {
                n: order.quantity,
                price: money(order.unitPrice),
                total: money(orderTotal(order))
            })}</span>
            {proof?.state === 'rejected' &&
                <Banner tone="error" small>{t('tickets.proofRejected', {reason: proof.reason ?? ''})}</Banner>}
            <span className="small muted">{t(waiting ? 'tickets.inReview' : 'tickets.toPay')}</span>
            {!waiting && (
                <div className="btn-row">
                    <button type="button" className="btn btn-sm"
                            onClick={() => router.navigate(`/${role}/upload?plan=${encodeURIComponent(`t:${order.id}`)}`)}>
                        <Icon name="upload"/>{t('tickets.sendProof')}
                    </button>
                    {!proof && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={async () => {
                            if (await confirm({
                                title: t('tickets.dropTitle'),
                                body: t('tickets.dropBody'),
                                confirm: t('tickets.drop')
                            })) {
                                const refused = await cancelOrder(order);
                                toast(refused ?? t('tickets.dropped'));
                                redraw(n => n + 1);
                            }
                        }}>{t('tickets.drop')}</button>
                    )}
                </div>
            )}
        </article>
    );
}

/**
 * Buying tickets: the bloque, how many, and (a guardian) under which child. Before anything is
 * bought, a confirmation says exactly what will be paid, and that there are no refunds; then the
 * purchase waits for its payment screenshot (Upload opens in this screen's place).
 */
export function BuyTickets({id, role}: { id: string; role: 's' | 'g' }) {
    const router = useRouter();
    const confirm = useConfirm();
    const showcase = showcaseById(id);
    const readers = BOARD_READERS[role] ?? [];
    const slots = showcase ? slotsOf(showcase).filter(slot => selling(showcase, slot)) : [];
    const [slotId, setSlotId] = useEntryState('slot', slots[0]?.id ?? '');
    const [quantity, setQuantity] = useEntryState('quantity', 1);
    const [student, setStudent] = useEntryState('student', readers[0] ?? '');
    const [busy, setBusy] = useEntryState('busy', false);
    const [problem, setProblem] = useEntryState('problem', '');
    if (!showcase || slots.length === 0) {
        return <Screen title={t('tickets.buy')} back={`/${role}/showcase/${id}`}
                       nav={false}><Empty>{t('tickets.notSelling')}</Empty></Screen>;
    }
    const price = priceToday(showcase) ?? 0;
    const slot = slots.find(item => item.id === slotId) ?? slots[0];
    const total = price * quantity;
    return (
        <Screen title={t('tickets.buy')} subtitle={showcase.name} back={`/${role}/showcase/${id}`} nav={false}
                note={t('tickets.buyNote')}
                footer={<button type="button" className="btn btn-lg" disabled={busy || !student} onClick={async () => {
                    if (!await confirm({
                        title: t('tickets.confirmTitle', {n: quantity, total: money(total)}),
                        body: t('tickets.confirmBody', {
                            name: showcase.name,
                            block: slotLabel(slot),
                            n: quantity,
                            price: money(price),
                            total: money(total)
                        }),
                        confirm: t('tickets.confirmYes'),
                    })) return;
                    setBusy(true);
                    setProblem('');
                    const answer = await buyTickets(showcase, slot.id, student, quantity);
                    setBusy(false);
                    if (answer.problem || !answer.id) return setProblem(answer.problem ?? '');
                    // Paying is next: the screenshot for this purchase, in this screen's place.
                    router.replace(`/${role}/upload?plan=${encodeURIComponent(`t:${answer.id}`)}`);
                }}>{t('tickets.buyFor', {total: money(total)})}</button>}>
            {problem && <Banner tone="error" role="alert"><span
                className="strong">{t('showcase.saveFailed')}</span><span>{problem}</span></Banner>}
            <p className="small">{priceLine(showcase)}</p>
            <h2 className="section-title">{t('tickets.whichBlock')}</h2>
            <ul className="list">
                {slots.map(item => (
                    <ListRow key={item.id} title={`${dayLong(item.date)} · ${timeRange(item.start, item.end)}`}
                             sub={[item.theme, item.place].filter(Boolean).join(' · ')}
                             chips={fullness(item) ? <Chip tone="warning">{fullness(item)}</Chip> : undefined}
                             current={item.id === slot.id} onClick={() => setSlotId(item.id)}/>
                ))}
            </ul>
            <h2 className="section-title">{t('tickets.howMany')}</h2>
            <div className="stepper" role="group" aria-label={t('tickets.howMany')}>
                <button type="button" className="icon-btn" aria-label={t('tickets.less')} disabled={quantity <= 1}
                        onClick={() => setQuantity(quantity - 1)}>−
                </button>
                <span className="big num" aria-live="polite">{quantity}</span>
                <button type="button" className="icon-btn" aria-label={t('tickets.more')} disabled={quantity >= 20}
                        onClick={() => setQuantity(quantity + 1)}><Icon name="plus"/></button>
                <span className="small muted">{t('tickets.onePerPerson')}</span>
            </div>
            {role === 'g' && readers.length > 1 && (
                <SelectField id="tk-child" label={t('tickets.underWho')} value={student}
                             options={readers.map(kid => ({value: kid, label: studentById(kid).name}))}
                             onChange={setStudent}/>
            )}
            <div className="card">
                <span className="small">{t('tickets.total', {
                    n: quantity,
                    price: money(price),
                    total: money(total)
                })}</span>
                <span className="small muted">{t('tickets.noRefunds')}</span>
            </div>
        </Screen>
    );
}
