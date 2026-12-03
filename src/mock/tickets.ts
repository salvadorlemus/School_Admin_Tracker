import {PROOFS, TODAY, NOW, type Proof, type SchoolId} from './data';
import {showcaseById, slotsOf, type Showcase, type ShowcaseSlot} from './showcases';
import {setup} from '../live/actions';
import {LIVE} from '../live/state';

/**
 * Tickets for a función (rule 26): one price per función, and optionally a presale price until a day
 * the director sets. Each ticket is one person in one bloque, with its own six-character code (and a
 * QR of it). A purchase in the app is pending until the director confirms its payment screenshot;
 * a sale at reception is confirmed at once. The prototype's: Sofía's three tickets for Colibrí's
 * función, a guardian's purchase still to pay, and Helios's first sales.
 */

export interface TicketOrder {
    id: string;
    school: SchoolId;
    showcaseId: string;
    slotId: string;
    /** The student it was bought under, in the app (a guardian buys under a child). */
    student?: string;
    buyerName?: string;
    quantity: number;
    unitPrice: number;
    channel: 'app' | 'reception' | 'door';
    method?: string;
    state: 'pending' | 'confirmed' | 'cancelled';
    createdAt: string;
    /** A late-entry fee (someone whose bloque was over came in to this one): no ticket of its own. */
    lateTicketId?: string;
}

export interface Ticket {
    id: string;
    orderId: string;
    slotId: string;
    code: string;
    number: number;
    usedAt?: string;
}

export const TICKET_ORDERS: TicketOrder[] = [
    {
        id: 'to-sofia',
        school: 'colibri',
        showcaseId: 'sc-colibri',
        slotId: 'cs-2',
        student: 'sofia',
        quantity: 3,
        unitPrice: 120,
        channel: 'app',
        state: 'confirmed',
        createdAt: '2026-11-24'
    },
    {
        id: 'to-mateo',
        school: 'colibri',
        showcaseId: 'sc-colibri',
        slotId: 'cs-1',
        student: 'mateo',
        quantity: 2,
        unitPrice: 120,
        channel: 'app',
        state: 'pending',
        createdAt: '2026-11-26'
    },
    {
        id: 'to-h1',
        school: 'helios',
        showcaseId: 'sc-helios',
        slotId: 'hs-1',
        buyerName: 'Familia Gutiérrez',
        quantity: 4,
        unitPrice: 200,
        channel: 'reception',
        method: 'cash',
        state: 'confirmed',
        createdAt: '2026-11-25'
    },
    {
        id: 'to-h2',
        school: 'helios',
        showcaseId: 'sc-helios',
        slotId: 'hs-1',
        quantity: 2,
        unitPrice: 200,
        channel: 'reception',
        method: 'transfer',
        state: 'confirmed',
        createdAt: '2026-11-25'
    },
    {
        id: 'to-h3',
        school: 'helios',
        showcaseId: 'sc-helios',
        slotId: 'hs-2',
        student: 'h-itzel',
        quantity: 3,
        unitPrice: 200,
        channel: 'app',
        state: 'pending',
        createdAt: '2026-11-26'
    },
    // Two waiting on their screenshot: Sofía's sent (the director hasn't decided), Valentina's rejected.
    {id: 'to-sofia-2', school: 'colibri', showcaseId: 'sc-colibri', slotId: 'cs-1', student: 'sofia', quantity: 2, unitPrice: 120, channel: 'app', state: 'pending', createdAt: '2026-11-25'},
    {id: 'to-valentina', school: 'colibri', showcaseId: 'sc-colibri', slotId: 'cs-1', student: 'valentina', quantity: 1, unitPrice: 120, channel: 'app', state: 'pending', createdAt: '2026-11-24'},
];

PROOFS.push(
    {id: 'pt-sofia-2', student: 'sofia', school: 'colibri', covers: 'tickets:to-sofia-2', method: 'transfer', amount: 240, sent: '2026-11-25', sentAt: '20:14', state: 'uploaded'},
    {id: 'pt-valentina', student: 'valentina', school: 'colibri', covers: 'tickets:to-valentina', method: 'transfer', amount: 100, sent: '2026-11-24', sentAt: '18:03', state: 'rejected',
        reason: 'El monto no coincide con el total de la compra.'},
);

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = (showcaseId: string): string => {
    for (; ;) {
        const code = Array.from({length: 6}, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');
        if (!TICKETS.some(ticket => ticket.code === code && orderOf(ticket)?.showcaseId === showcaseId)) return code;
    }
};

export const TICKETS: Ticket[] = [
    ...['K7QM4P', 'R2XW9D', 'H8TN3F'].map((code, index) => ({
        id: `tk-sofia-${index + 1}`,
        orderId: 'to-sofia',
        slotId: 'cs-2',
        code,
        number: index + 1
    })),
    ...['B4MZ7K', 'Q9RT2W', 'E3PH8N', 'Y6LC5V'].map((code, index) => ({
        id: `tk-h1-${index + 1}`,
        orderId: 'to-h1',
        slotId: 'hs-1',
        code,
        number: index + 1
    })),
    ...['T5GS8M', 'W2KD7R'].map((code, index) => ({
        id: `tk-h2-${index + 1}`,
        orderId: 'to-h2',
        slotId: 'hs-1',
        code,
        number: index + 1
    })),
];

// Helios's two past funciones, for their summaries: November's (presale, the app and reception) and
// the advanced students' (fewer, all at the door).
const pastOrder = (id: string, showcaseId: string, slotId: string, quantity: number, unitPrice: number, channel: TicketOrder['channel'], createdAt: string): TicketOrder =>
    ({id, school: 'helios', showcaseId, slotId, quantity, unitPrice, channel, state: 'confirmed', createdAt, ...(channel === 'app' ? {} : {method: 'cash'})});
TICKET_ORDERS.push(
    pastOrder('to-hm1', 'sc-helios-medio', 'hm-1', 12, 120, 'reception', '2026-11-05'),
    pastOrder('to-hm2', 'sc-helios-medio', 'hm-1', 18, 120, 'app', '2026-11-08'),
    pastOrder('to-hm3', 'sc-helios-medio', 'hm-1', 9, 150, 'reception', '2026-11-12'),
    pastOrder('to-hm4', 'sc-helios-medio', 'hm-1', 6, 150, 'door', '2026-11-14'),
    pastOrder('to-ha1', 'sc-helios-avanzados', 'ha-1', 14, 150, 'reception', '2026-11-20'),
    pastOrder('to-ha2', 'sc-helios-avanzados', 'ha-1', 10, 150, 'door', '2026-11-24'),
);
// One ticket per person; most of them came (November's 45 sold, 41 in; the advanced 24 sold, 22 in).
for (const [orderId, slotId, n, cameIn] of [['to-hm1', 'hm-1', 12, 11], ['to-hm2', 'hm-1', 18, 16], ['to-hm3', 'hm-1', 9, 8], ['to-hm4', 'hm-1', 6, 6],
    ['to-ha1', 'ha-1', 14, 12], ['to-ha2', 'ha-1', 10, 10]] as [string, string, number, number][]) {
    for (let i = 0; i < n; i++) {
        TICKETS.push({id: `tk-${orderId}-${i + 1}`, orderId, slotId, code: `${orderId.slice(3).toUpperCase().padEnd(4, 'X')}${String(i + 1).padStart(2, '0')}`.slice(0, 6),
            number: i + 1, usedAt: i < cameIn ? `${slotId === 'hm-1' ? '2026-11-14' : '2026-11-24'}T18:${String(40 + (i % 19)).padStart(2, '0')}` : undefined});
    }
}

/** People a director invited to keep a función's door: their access ends by itself the day after its last bloque. */
export interface DoorPerson {
    id: string;
    showcaseId: string;
    name: string;
    status: 'invited' | 'active' | 'inactive';
    until: string;
}

export const DOOR_PEOPLE: DoorPerson[] = [
    {id: 'door-helios', showcaseId: 'sc-helios', name: 'Rodrigo Salinas', status: 'active', until: '2026-12-13'},
];

export async function inviteDoor(showcase: Showcase, email: string, name: string): Promise<string | null> {
    const problem = await setup.inviteDoor(showcase.id, email, name);
    if (problem || LIVE.on) return problem;
    DOOR_PEOPLE.push({id: `door-${Date.now().toString(36)}`, showcaseId: showcase.id, name: name.trim(), status: 'invited', until: ''});
    return null;
}

export async function endDoor(person: DoorPerson): Promise<string | null> {
    const problem = await setup.endDoor(person.id);
    if (problem || LIVE.on) return problem;
    person.status = 'inactive';
    return null;
}

export const orderOf = (ticket: Ticket) => TICKET_ORDERS.find(order => order.id === ticket.orderId);
export const ticketsOf = (orderId: string) => TICKETS.filter(ticket => ticket.orderId === orderId).sort((a, b) => a.number - b.number);
export const orderById = (id: string) => TICKET_ORDERS.find(order => order.id === id);
export const orderTotal = (order: TicketOrder) => order.unitPrice * order.quantity;

/** Today's price for the función: the presale price up to its last day, then the full one (none: not on sale). */
export function priceToday(showcase: Showcase): number | undefined {
    if (showcase.ticketPrice === undefined) return undefined;
    return showcase.presalePrice !== undefined && showcase.presaleUntil && TODAY <= showcase.presaleUntil ? showcase.presalePrice : showcase.ticketPrice;
}

/** A bloque's tickets: issued (confirmed purchases), still to pay, and let in. */
export function slotSales(slotId: string): { sold: number; pending: number; used: number } {
    return {
        sold: TICKETS.filter(ticket => ticket.slotId === slotId).length,
        pending: TICKET_ORDERS.filter(order => order.slotId === slotId && order.state === 'pending' && !order.lateTicketId).reduce((n, order) => n + order.quantity, 0),
        used: TICKETS.filter(ticket => ticket.slotId === slotId && ticket.usedAt).length,
    };
}

/** A función's money: confirmed income and tickets, what's still to confirm, and the confirmed by where it was sold. */
export function showcaseMoney(showcaseId: string) {
    const orders = TICKET_ORDERS.filter(order => order.showcaseId === showcaseId && order.state !== 'cancelled');
    const confirmed = orders.filter(order => order.state === 'confirmed');
    const pending = orders.filter(order => order.state === 'pending');
    const sum = (list: TicketOrder[]) => list.reduce((total, order) => total + orderTotal(order), 0);
    const count = (list: TicketOrder[]) => list.filter(order => !order.lateTicketId).reduce((total, order) => total + order.quantity, 0);
    return {
        income: sum(confirmed), tickets: count(confirmed), pendingMoney: sum(pending), pendingTickets: count(pending),
        byChannel: (['app', 'reception', 'door'] as const).map(channel => {
            const here = confirmed.filter(order => order.channel === channel);
            return {channel, tickets: count(here), income: sum(here)};
        }),
    };
}

/** A bloque that still sells: its función has a price and the bloque isn't over. */
export const selling = (showcase: Showcase, slot: ShowcaseSlot) => showcase.ticketPrice !== undefined && (slot.date > TODAY || (slot.date === TODAY && runningUntil(slot) > NOW));

/** Blocks often start late (half an hour to an hour and a half): one counts as going on until 2 hours after its scheduled end. */
export const runningUntil = (slot: ShowcaseSlot) => {
    const [h, m] = slot.end.split(':').map(Number);
    const minutes = Math.min(h * 60 + m + 120, 23 * 60 + 59);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** The purchases of these students (a student's own, a guardian's children's), newest first. */
export const ordersOf = (students: string[], showcaseId?: string) => TICKET_ORDERS
    .filter(order => order.student && students.includes(order.student) && order.state !== 'cancelled' && (!showcaseId || order.showcaseId === showcaseId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** A screenshot for a purchase: its latest one, if any. */
export const orderProof = (order: TicketOrder): Proof | undefined => PROOFS.filter(proof => proof.covers === `tickets:${order.id}`)
    .sort((a, b) => (b.sent + b.sentAt).localeCompare(a.sent + a.sentAt))[0];

/** What a ticket screenshot covers, in words: "Boletos × 3 · Función de invierno". */
export function ticketsLabel(order: TicketOrder): { n: number; name: string } {
    return {n: order.quantity, name: showcaseById(order.showcaseId)?.name ?? ''};
}

/** The bloque a purchase is for. */
export const orderSlot = (order: TicketOrder) => {
    const showcase = showcaseById(order.showcaseId);
    return showcase ? slotsOf(showcase).find(item => item.id === order.slotId) : undefined;
};

// ---- Changes (the database does the same and checks each rule again) ----

export async function setTicketPrices(showcase: Showcase, price: number, presale?: {
    price: number;
    until: string
}): Promise<string | null> {
    const problem = await setup.setTicketPrices(showcase.id, price, presale);
    if (problem || LIVE.on) return problem;
    showcase.ticketPrice = price;
    showcase.presalePrice = presale?.price;
    showcase.presaleUntil = presale?.until;
    return null;
}

/** A purchase in the app: pending until its screenshot is confirmed. Answers its id, or the refusal. */
export async function buyTickets(showcase: Showcase, slotId: string, student: string, quantity: number): Promise<{
    id?: string;
    problem?: string
}> {
    const answer = await setup.buyTickets(slotId, student, quantity);
    if (answer.problem || LIVE.on) return answer;
    const id = `to-${Date.now().toString(36)}`;
    TICKET_ORDERS.push({
        id,
        school: showcase.school,
        showcaseId: showcase.id,
        slotId,
        student,
        quantity,
        unitPrice: priceToday(showcase) ?? 0,
        channel: 'app',
        state: 'pending',
        createdAt: TODAY
    });
    return {id};
}

function issue(order: TicketOrder) {
    if (ticketsOf(order.id).length) return;
    for (let number = 1; number <= order.quantity; number++) {
        TICKETS.push({
            id: `tk-${order.id}-${number}`,
            orderId: order.id,
            slotId: order.slotId,
            code: newCode(order.showcaseId),
            number
        });
    }
    order.state = 'confirmed';
}

/** A sale at reception, paid there: its tickets are issued at once. */
export async function sellTickets(showcase: Showcase, slotId: string, quantity: number, method: string, buyerName: string): Promise<{
    id?: string;
    problem?: string
}> {
    const answer = await setup.sellTickets(slotId, quantity, method, buyerName);
    if (answer.problem || LIVE.on) return answer;
    const order: TicketOrder = {
        id: `to-${Date.now().toString(36)}`,
        school: showcase.school,
        showcaseId: showcase.id,
        slotId,
        buyerName: buyerName.trim() || undefined,
        quantity,
        unitPrice: priceToday(showcase) ?? 0,
        channel: 'reception',
        method,
        state: 'pending',
        createdAt: TODAY,
    };
    TICKET_ORDERS.push(order);
    issue(order);
    return {id: order.id};
}

/** The prototype's side of a confirmed ticket screenshot: its purchase's tickets are issued. */
export function ticketProofConfirmed(covers: string) {
    const order = covers.startsWith('tickets:') ? orderById(covers.slice('tickets:'.length)) : undefined;
    if (order) issue(order);
}

export type DoorResult = {
    result: 'ok' | 'used' | 'other_block' | 'unknown';
    ticketId?: string;
    orderId?: string;
    left?: number;
    usedAt?: string;
    slotId?: string;
    /** A ticket of another bloque that's already over: it may come in to this one, paying `fee`. */
    late?: boolean;
    fee?: number;
};

/** Lets one person in by their ticket's code, for the bloque at the door. */
export async function redeemTicket(showcase: Showcase, slotId: string, code: string): Promise<DoorResult | {
    problem: string
}> {
    if (LIVE.on) return setup.redeemTicket(slotId, code);
    const ticket = TICKETS.find(item => item.code === code.trim().toUpperCase() && orderOf(item)?.showcaseId === showcase.id);
    if (!ticket) return {result: 'unknown'};
    if (ticket.slotId !== slotId) {
        const own = showcase.slots.find(item => item.id === ticket.slotId);
        const over = Boolean(own && (own.date < TODAY || (own.date === TODAY && own.end <= NOW)));
        return {result: 'other_block', ticketId: ticket.id, slotId: ticket.slotId, late: over && !ticket.usedAt && showcase.lateFee !== undefined, fee: showcase.lateFee};
    }
    if (ticket.usedAt) return {result: 'used', ticketId: ticket.id, usedAt: ticket.usedAt};
    ticket.usedAt = `${TODAY}T${NOW}`;
    return {
        result: 'ok',
        ticketId: ticket.id,
        orderId: ticket.orderId,
        left: ticketsOf(ticket.orderId).filter(item => !item.usedAt).length
    };
}

/** Lets in, to this bloque, someone whose own bloque is over: the late fee is a door sale, their ticket used. */
export async function lateEntry(showcase: Showcase, slotId: string, ticketId: string, method: string): Promise<string | null> {
    const problem = await setup.lateEntry(slotId, ticketId, method);
    if (problem || LIVE.on) return problem;
    const ticket = TICKETS.find(item => item.id === ticketId);
    if (!ticket) return null;
    TICKET_ORDERS.push({id: `to-late-${Date.now().toString(36)}`, school: showcase.school, showcaseId: showcase.id, slotId, quantity: 1, unitPrice: showcase.lateFee ?? 0,
        channel: 'door', method, state: 'confirmed', createdAt: TODAY, lateTicketId: ticketId});
    ticket.usedAt = `${TODAY}T${NOW}`;
    return null;
}

/** The fee for coming in to a later bloque once one's own is over (none: nobody comes in late). */
export async function setLateFee(showcase: Showcase, fee: number | undefined): Promise<string | null> {
    const problem = await setup.setLateFee(showcase.id, fee);
    if (problem || LIVE.on) return problem;
    showcase.lateFee = fee;
    return null;
}

/** Lets the rest of a purchase in at once (a family arriving together). */
export async function redeemOrder(slotId: string, orderId: string): Promise<number | { problem: string }> {
    if (LIVE.on) return setup.redeemOrder(slotId, orderId);
    const left = ticketsOf(orderId).filter(item => item.slotId === slotId && !item.usedAt);
    left.forEach(item => {
        item.usedAt = `${TODAY}T${NOW}`;
    });
    return left.length;
}

/** The code in what a ticket's QR holds: `LYRA-T:CODE`, or the code alone (typed from the printed sheet). */
export function ticketCodeFromQr(text: string): string {
    const found = /(?:LYRA-T:)?([A-HJ-NP-Z2-9]{6})/i.exec(text.trim());
    return found ? found[1].toUpperCase() : '';
}
