import {useState} from 'react';
import {t} from '../../lib/texts';
import {dayLong, money, personName, time, timeRange} from '../../lib/format';
import {useEntryState, useRouter} from '../../lib/router';
import {methodsFor, studentById, TODAY, NOW} from '../../mock/data';
import {isOver, lastDay, SHOWCASES, showcaseById, slotsOf, type Showcase} from '../../mock/showcases';
import {LIVE} from '../../live/state';
import {signOut} from '../../live/session';
import {
    DOOR_PEOPLE,
    endDoor,
    inviteDoor,
    orderOf,
    priceToday,
    redeemOrder,
    redeemTicket,
    selling,
    sellTickets,
    setTicketPrices,
    slotSales,
    TICKETS,
    ticketCodeFromQr,
    type DoorResult,
} from '../../mock/tickets';
import {methodText} from '../shared/labels';
import {fullness, priceLine, slotLabel} from '../shared/Tickets';
import {QrCamera} from '../student/LiveStudent';
import {Screen} from '../../ui/Screen';
import {
    Check,
    DateField,
    EmailField,
    Empty,
    ListRow,
    MenuText,
    MoneyField,
    NumberField,
    SelectField,
    TextField
} from '../../ui/Fields';
import {Banner, Chip} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {Sheet, useConfirm, useSheetRoute, useToast} from '../../ui/Layers';

/**
 * Tickets, for directors (rule 26): the función's price and presale, each bloque's sales against its
 * seats, selling at reception, letting people in at the door (by QR or typed code), and the printed
 * code sheets, one per bloque sorted by code, for marking tickets by hand if the signal drops.
 */

/** On a función's screen: prices, each bloque's sales, and the ways in (sell, door, sheets). */
export function TicketsPanel({showcase}: { showcase: Showcase }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const prices = useSheetRoute('prices');
    const sell = useSheetRoute('sell');
    const [price, setPrice] = useEntryState('price', showcase.ticketPrice ? String(showcase.ticketPrice) : '');
    const [presale, setPresale] = useEntryState('presale', showcase.presalePrice !== undefined);
    const [presalePrice, setPresalePrice] = useEntryState('presalePrice', showcase.presalePrice ? String(showcase.presalePrice) : '');
    const [presaleUntil, setPresaleUntil] = useEntryState('presaleUntil', showcase.presaleUntil ?? '');
    const [slotId, setSlotId] = useEntryState('sellSlot', '');
    const [quantity, setQuantity] = useEntryState('sellQuantity', '1');
    const [method, setMethod] = useEntryState('sellMethod', '');
    const [buyer, setBuyer] = useEntryState('sellBuyer', '');
    const [problem, setProblem] = useEntryState('ticketProblem', '');
    const slots = slotsOf(showcase);
    const open = slots.filter(slot => selling(showcase, slot));
    const pricesReady = Number(price) > 0 && (!presale || (Number(presalePrice) > 0 && presaleUntil !== '' && presaleUntil <= lastDay(showcase)));
    const sellSlot = open.find(slot => slot.id === slotId) ?? open[0];
    const n = Number(quantity) || 0;
    const unit = priceToday(showcase) ?? 0;
    const sellReady = Boolean(sellSlot && n >= 1 && n <= 20 && method);
    return (
        <>
            <h2 className="section-title">{t('tickets.title')}</h2>
            {problem && <Banner tone="error" role="alert"><span
                className="strong">{t('showcase.saveFailed')}</span><span>{problem}</span></Banner>}
            <ul className="list">
                <ListRow left={<Icon name="pay"/>} title={priceLine(showcase) ?? t('tickets.noPrice')}
                         sub={t('tickets.priceSub')} onClick={() => prices.show()}/>
            </ul>
            {showcase.ticketPrice !== undefined && (
                <>
                    <ul className="list">
                        {slots.map(slot => {
                            const sales = slotSales(slot.id);
                            const full = fullness(slot);
                            return (
                                <ListRow key={slot.id}
                                         title={`${dayLong(slot.date)} · ${timeRange(slot.start, slot.end)}`}
                                         sub={t(slot.seats ? 'tickets.salesSeats' : 'tickets.sales', {
                                             sold: sales.sold,
                                             pending: sales.pending,
                                             seats: slot.seats ?? 0,
                                             used: sales.used
                                         })}
                                         chips={full ? <Chip tone="warning">{full}</Chip> : undefined}/>
                            );
                        })}
                    </ul>
                    <div className="btn-row">
                        {open.length > 0 &&
                            <button type="button" className="btn btn-secondary" onClick={() => sell.show()}><Icon
                                name="plus"/>{t('tickets.sell')}</button>}
                        <button type="button" className="btn btn-secondary"
                                onClick={() => router.navigate(`/d/showcases/${showcase.id}/door`)}><Icon
                            name="scan"/>{t('tickets.door')}</button>
                    </div>
                    <button type="button" className="btn btn-ghost self-start"
                            onClick={() => router.navigate(`/d/showcases/${showcase.id}/codes`)}><Icon
                        name="file"/>{t('tickets.sheets')}</button>
                    <DoorPeople showcase={showcase} onProblem={setProblem}/>
                </>
            )}
            <Sheet open={prices.open} onClose={prices.close} title={t('tickets.pricesTitle')} subtitle={showcase.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!pricesReady} onClick={async () => {
                       const body = presale
                           ? t('tickets.pricesConfirmPresale', {
                               price: money(Number(price)),
                               presale: money(Number(presalePrice)),
                               until: dayLong(presaleUntil)
                           })
                           : t('tickets.pricesConfirm', {price: money(Number(price))});
                       if (!await confirm({
                           title: t('tickets.pricesConfirmTitle'),
                           body,
                           confirm: t('form.saveChanges')
                       })) return;
                       const refused = await setTicketPrices(showcase, Number(price), presale ? {
                           price: Number(presalePrice),
                           until: presaleUntil
                       } : undefined);
                       if (refused) return setProblem(refused);
                       toast(t('form.saved'));
                       prices.close();
                   }}>{t('form.saveChanges')}</button>}>
                <MoneyField id="tk-price" label={t('tickets.priceField')} value={price}
                            onChange={event => setPrice(event.target.value.replace(/\D/g, ''))}/>
                <Check id="tk-presale" label={t('tickets.presaleOn')} checked={presale} onChange={setPresale}/>
                {presale && (
                    <div className="two">
                        <MoneyField id="tk-presale-price" label={t('tickets.presaleField')} value={presalePrice}
                                    onChange={event => setPresalePrice(event.target.value.replace(/\D/g, ''))}/>
                        <DateField id="tk-presale-until" label={t('tickets.presaleUntil')} value={presaleUntil}
                                   min={TODAY} max={lastDay(showcase)} onChange={setPresaleUntil}/>
                    </div>
                )}
                <p className="hint">{t('tickets.pricesHint')}</p>
            </Sheet>
            <Sheet open={sell.open} onClose={sell.close} title={t('tickets.sell')} subtitle={showcase.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!sellReady} onClick={async () => {
                       if (!sellSlot || !await confirm({
                           title: t('tickets.sellConfirmTitle', {n, total: money(unit * n)}),
                           body: t('tickets.sellConfirmBody', {
                               block: slotLabel(sellSlot),
                               n,
                               price: money(unit),
                               total: money(unit * n),
                               method: methodText(showcase.school, method)
                           }),
                           confirm: t('tickets.sellYes'),
                       })) return;
                       const answer = await sellTickets(showcase, sellSlot.id, n, method, buyer);
                       if (answer.problem) return setProblem(answer.problem);
                       setBuyer('');
                       setQuantity('1');
                       toast(t('tickets.sold', {n}));
                       sell.close();
                   }}>{t('tickets.sellFor', {total: money(unit * n)})}</button>}>
                <SelectField id="tk-sell-slot" label={t('tickets.whichBlock')} value={sellSlot?.id ?? ''}
                             options={open.map(slot => ({value: slot.id, label: slotLabel(slot)}))}
                             onChange={setSlotId}/>
                <div className="two">
                    <NumberField id="tk-sell-n" label={t('tickets.howMany')} value={quantity}
                                 onChange={event => setQuantity(event.target.value.replace(/\D/g, ''))}/>
                    <SelectField id="tk-sell-method" label={t('tickets.method')} placeholder={t('common.pick')}
                                 value={method}
                                 options={methodsFor(showcase.school, 'tickets').map(key => ({
                                     value: key,
                                     label: methodText(showcase.school, key)
                                 }))} onChange={setMethod}/>
                </div>
                <TextField id="tk-sell-buyer" label={t('tickets.buyerName')} autoComplete="off" value={buyer}
                           onChange={event => setBuyer(event.target.value)}/>
                <p className="small">{t('tickets.total', {n, price: money(unit), total: money(unit * n)})}</p>
            </Sheet>
        </>
    );
}

/**
 * At the door: the bloque being let in, its count, and each ticket checked by its QR (the camera) or
 * its code (typed). The answer says plainly whether the person goes in; a family arriving together
 * goes in at once with the rest of their purchase.
 */
export function DoorScreen({id, door}: { id: string; door?: boolean }) {
    const confirm = useConfirm();
    const toast = useToast();
    const sellSheet = useSheetRoute('doorSell');
    const [sellN, setSellN] = useEntryState('doorSellN', '1');
    const [sellMethod, setSellMethod] = useEntryState('doorSellMethod', '');
    const showcase = showcaseById(id);
    const slots = showcase ? slotsOf(showcase) : [];
    // The bloque on now, or the next one.
    const current = slots.find(slot => slot.date === TODAY && slot.end > NOW) ?? slots.find(slot => slot.date > TODAY) ?? slots[0];
    const [slotId, setSlotId] = useEntryState('doorSlot', current?.id ?? '');
    const [code, setCode] = useState('');
    const [camera, setCamera] = useState(false);
    const [noCamera, setNoCamera] = useState(false);
    // The answer survives the live app's reload after each check (it redraws the screen).
    const [answer, setAnswer] = useEntryState<(DoorResult & { code: string }) | null>('doorAnswer', null);
    const [problem, setProblem] = useEntryState('doorProblem', '');
    const [, redraw] = useState(0);
    if (!showcase || slots.length === 0) return <Screen title={t('tickets.door')} back="/d/showcases"
                                                        nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    const slot = slots.find(item => item.id === slotId) ?? slots[0];
    const sales = slotSales(slot.id);
    const check = async (value: string) => {
        setCamera(false);
        const clean = ticketCodeFromQr(value) || value.trim().toUpperCase();
        if (!clean) return;
        const outcome = await redeemTicket(showcase, slot.id, clean);
        if ('problem' in outcome) return setProblem(outcome.problem);
        setProblem('');
        setAnswer({...outcome, code: clean});
        setCode('');
    };
    const other = answer?.result === 'other_block' ? slots.find(item => item.id === answer.slotId) : undefined;
    const ticket = answer?.ticketId ? TICKETS.find(item => item.id === answer.ticketId) : undefined;
    // Directors see who bought it; the door, only the code (it reads no purchases).
    const order = ticket ? orderOf(ticket) : undefined;
    const n = Number(sellN) || 0;
    const unit = priceToday(showcase) ?? 0;
    const tone = answer?.result === 'ok' ? 'ok' : answer ? 'error' : undefined;
    return (
        <Screen title={door ? showcase.name : t('tickets.door')} subtitle={door ? t('tickets.door') : showcase.name} back={door ? undefined : `/d/showcases/${id}`} nav={false}
                titleLine={<span className="title-school"><MenuText id="door-slot" label={t('tickets.whichBlock')}
                                                                    value={slot.id}
                                                                    options={slots.map(item => ({
                                                                        value: item.id,
                                                                        label: slotLabel(item)
                                                                    }))}
                                                                    onChange={value => {
                                                                        setSlotId(value);
                                                                        setAnswer(null);
                                                                    }}/></span>}
                footer={<>
                    <p className="hint center">{t('tickets.doorCount', {used: sales.used, sold: sales.sold})}</p>
                    {selling(showcase, slot) && <button type="button" className="btn btn-secondary" onClick={() => sellSheet.show()}><Icon name="plus"/>{t('tickets.sellDoor')}</button>}
                    {door && <button type="button" className="btn btn-ghost" onClick={() => void signOut()}><Icon name="logout"/>{t('account.signOut')}</button>}
                </>}>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            {answer && (
                <Banner tone={tone} role="status">
                    <span className="strong big">{t(`tickets.door.${answer.result}`)}</span>
                    <span>{answer.code}{order ? ` · ${order.buyerName ?? (order.student ? personName(studentById(order.student).name) : t('tickets.reception'))}` : ''}</span>
                    {answer.result === 'used' && answer.usedAt &&
                        <span>{t('tickets.usedAt', {time: time(answer.usedAt.slice(11, 16))})}</span>}
                    {other && <span>{t('tickets.isFor', {block: slotLabel(other)})}</span>}
                    {answer.result === 'ok' && (answer.left ?? 0) > 0 && answer.orderId && (
                        <button type="button" className="btn btn-secondary btn-sm self-start" onClick={async () => {
                            const done = await redeemOrder(slot.id, answer.orderId ?? '');
                            if (typeof done !== 'number') return setProblem(done.problem);
                            setAnswer({...answer, left: 0});
                            redraw(n => n + 1);
                        }}>{t('tickets.letRestIn', {n: answer.left ?? 0})}</button>
                    )}
                </Banner>
            )}
            {camera && !noCamera ? (
                <QrCamera read={ticketCodeFromQr} aim={t('tickets.aim')} onCode={value => void check(value)}
                          onUnavailable={() => setNoCamera(true)}/>
            ) : (
                <button type="button" className="btn btn-lg" onClick={() => setCamera(true)} disabled={noCamera}><Icon
                    name="scan"/>{t('tickets.scan')}</button>
            )}
            {noCamera && <p className="hint">{t('tickets.noCamera')}</p>}
            <form className="row" onSubmit={event => {
                event.preventDefault();
                void check(code);
            }}>
                <TextField id="door-code" label={t('tickets.typeCode')} autoComplete="off" autoCapitalize="characters"
                           value={code}
                           onChange={event => setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}/>
                <button type="submit" className="btn btn-secondary"
                        disabled={code.length !== 6}>{t('tickets.check')}</button>
            </form>
            {/* Sold at the door: the buyers are there, so they go in with the sale. */}
            <Sheet open={sellSheet.open} onClose={sellSheet.close} title={t('tickets.sellDoor')} subtitle={slotLabel(slot)}
                   footer={<button type="button" className="btn btn-lg" disabled={n < 1 || n > 20 || !sellMethod} onClick={async () => {
                       if (!await confirm({
                           title: t('tickets.sellConfirmTitle', {n, total: money(unit * n)}),
                           body: t('tickets.sellDoorBody', {block: slotLabel(slot), n, price: money(unit), total: money(unit * n), method: methodText(showcase.school, sellMethod)}),
                           confirm: t('tickets.sellYes'),
                       })) return;
                       const sold = await sellTickets(showcase, slot.id, n, sellMethod, '');
                       if (sold.problem || !sold.id) return setProblem(sold.problem ?? '');
                       await redeemOrder(slot.id, sold.id);
                       setSellN('1');
                       toast(t('tickets.soldDoor', {n}));
                       sellSheet.close();
                   }}>{t('tickets.sellFor', {total: money(unit * n)})}</button>}>
                <div className="two">
                    <NumberField id="door-sell-n" label={t('tickets.howMany')} value={sellN} onChange={event => setSellN(event.target.value.replace(/\D/g, ''))}/>
                    <SelectField id="door-sell-method" label={t('tickets.method')} placeholder={t('common.pick')} value={sellMethod}
                                 options={methodsFor(showcase.school, 'tickets').map(key => ({value: key, label: methodText(showcase.school, key)}))} onChange={setSellMethod}/>
                </div>
                <p className="small">{t('tickets.total', {n, price: money(unit), total: money(unit * n)})}</p>
            </Sheet>
        </Screen>
    );
}

/**
 * The printed code sheets: one page per bloque, its tickets sorted by code, with a box to tick by hand
 * at the door if the signal drops (and mark in the app later).
 */
export function CodeSheets({id}: { id: string }) {
    const showcase = showcaseById(id);
    if (!showcase) return <Screen title={t('tickets.sheets')} back="/d/showcases"
                                  nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    const who = (orderId: string) => {
        const order = orderOf({id: '', orderId, slotId: '', code: '', number: 0});
        return order?.buyerName ?? (order?.student ? personName(studentById(order.student).name) : t('tickets.reception'));
    };
    return (
        <Screen title={t('tickets.sheets')} subtitle={showcase.name} back={`/d/showcases/${id}`} nav={false}
                footer={<button type="button" className="btn btn-lg" onClick={() => window.print()}><Icon
                    name="file"/>{t('tickets.print')}</button>}>
            <p className="hint no-print">{t('tickets.sheetsHint')}</p>
            {slotsOf(showcase).map(slot => {
                const tickets = TICKETS.filter(ticket => ticket.slotId === slot.id).sort((a, b) => a.code.localeCompare(b.code));
                return (
                    <section key={slot.id} className="code-sheet">
                        <h2 className="section-title">{showcase.name} · {slotLabel(slot)}</h2>
                        <p className="small">{slot.place} · {t('tickets.sheetCount', {n: tickets.length})}</p>
                        {tickets.length === 0 ? <p className="small muted">{t('tickets.noneSold')}</p> : (
                            <table className="code-table">
                                <thead>
                                <tr>
                                    <th>{t('tickets.code')}</th>
                                    <th>{t('tickets.ticket')}</th>
                                    <th>{t('tickets.buyer')}</th>
                                    <th>{t('tickets.inBox')}</th>
                                </tr>
                                </thead>
                                <tbody>
                                {tickets.map(ticket => {
                                    const order = orderOf(ticket);
                                    return (
                                        <tr key={ticket.id}>
                                            <td className="num strong">{ticket.code}</td>
                                            <td className="num">{t('tickets.nOfM', {
                                                n: ticket.number,
                                                m: order?.quantity ?? 1
                                            })}</td>
                                            <td>{who(ticket.orderId)}</td>
                                            <td>{ticket.usedAt ? '✓' : '☐'}</td>
                                        </tr>
                                    );
                                })}
                                </tbody>
                            </table>
                        )}
                    </section>
                );
            })}
        </Screen>
    );
}

/**
 * Who keeps the función's door: outside people a director invites by email, who can only check and
 * sell its tickets, and whose access ends by itself the day after its last bloque (or before, removed).
 */
function DoorPeople({showcase, onProblem}: { showcase: Showcase; onProblem: (problem: string) => void }) {
    const confirm = useConfirm();
    const toast = useToast();
    const invite = useSheetRoute('doorInvite');
    const [name, setName] = useEntryState('doorName', '');
    const [email, setEmail] = useEntryState('doorEmail', '');
    const [, redraw] = useState(0);
    const people = DOOR_PEOPLE.filter(person => person.showcaseId === showcase.id && person.status !== 'inactive');
    // Access ends by itself once the last bloque's day is over.
    const ends = dayLong(lastDay(showcase));
    const ready = name.trim().length > 0 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
    return (
        <>
            <h3 className="label">{t('tickets.doorPeople')}</h3>
            {people.length === 0 && <p className="hint">{t('tickets.doorNobody')}</p>}
            {people.length > 0 && (
                <ul className="list">
                    {people.map(person => (
                        <ListRow key={person.id} left={<Icon name="user"/>} title={person.name}
                                 sub={t(person.status === 'invited' ? 'tickets.doorInvited' : 'tickets.doorUntil', {when: ends})}
                                 right={<button type="button" className="btn btn-ghost-danger btn-sm" onClick={async () => {
                                     if (!await confirm({title: t('tickets.doorEndTitle', {name: person.name}), body: t('tickets.doorEndBody'), confirm: t('tickets.doorEnd'), danger: true})) return;
                                     const refused = await endDoor(person);
                                     if (refused) return onProblem(refused);
                                     toast(t('tickets.doorEnded'));
                                     redraw(n => n + 1);
                                 }}>{t('tickets.doorEnd')}</button>}/>
                    ))}
                </ul>
            )}
            <button type="button" className="btn btn-secondary self-start" onClick={() => invite.show()}><Icon name="mail"/>{t('tickets.doorInvite')}</button>
            <Sheet open={invite.open} onClose={invite.close} title={t('tickets.doorInvite')} subtitle={showcase.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!ready} onClick={async () => {
                       if (!await confirm({title: t('tickets.doorInviteTitle', {name: name.trim()}), body: t('tickets.doorInviteBody', {email: email.trim(), when: ends}), confirm: t('tickets.doorSend')})) return;
                       const refused = await inviteDoor(showcase, email, name);
                       if (refused) return onProblem(refused);
                       setName('');
                       setEmail('');
                       toast(t('tickets.doorSent'));
                       invite.close();
                   }}>{t('tickets.doorSend')}</button>}>
                <p className="small">{t('tickets.doorHint', {when: ends})}</p>
                <TextField id="door-name" label={t('form.name')} autoComplete="off" value={name} onChange={event => setName(event.target.value)}/>
                <EmailField id="door-email" label={t('signIn.email')} value={email} onChange={event => setEmail(event.target.value)}/>
            </Sheet>
        </>
    );
}

/** The door's own landing (`/x/door`): its función's door, or that its access has ended. */
export function DoorHome() {
    // The live app loads only the door's función (and nothing once its access has ended).
    const showcase = LIVE.on ? SHOWCASES.find(item => !isOver(item)) : showcaseById('sc-helios');
    if (!showcase) {
        return (
            <Screen title={t('tickets.door')} nav={false}
                    footer={<button type="button" className="btn btn-secondary" onClick={() => void signOut()}><Icon name="logout"/>{t('account.signOut')}</button>}>
                <Empty>{t('tickets.doorOver')}</Empty>
            </Screen>
        );
    }
    return <DoorScreen id={showcase.id} door/>;
}
