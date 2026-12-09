import {t, type TextKey} from '../../lib/texts';
import {dayMonth, dayMonthYear, dayShort, listOf, monthInSentence, time} from '../../lib/format';
import {isKnownMethod, packageLabel, PRICES, RELATIONS, schoolMethods, TODAY, type Notice, type Price, type SchoolId, type Student} from '../../mock/data';
import {slotDays, type Showcase} from '../../mock/showcases';
import {orderById, ticketsLabel} from '../../mock/tickets';
import type {CardChange} from '../../live/state';

/**
 * What the app writes about the data, in the reader's language. The data keeps names (classes,
 * people, rooms) as the school typed them, and keys or ISO dates for everything else; these turn
 * those into words, so nothing Spanish leaks into the English app.
 */

/** A relationship from the list ("mother"), or the words typed under "Other…". */
export const relationText = (value: string) => (RELATIONS as readonly string[]).includes(value) ? t(`rel.${value}` as TextKey) : value;

/** A payment method: the known ones in the reader's language, a school's own by the name its director typed. */
export const methodText = (school: SchoolId, key: string) => isKnownMethod(key)
    ? t(`method.${key}` as TextKey)
    : schoolMethods(school).find(method => method.key === key)?.label || key;

/** How a student pays, short: "Aro aéreo · monthly", "3 a week package", "Per visit · cash", "TotalPass". */
export function planText(student: Pick<Student, 'plan' | 'planLabel'> & Partial<Pick<Student, 'packageId' | 'passExtra'>>): string {
    if (student.plan === 'monthly') return `${student.planLabel} · ${t('plan.monthlyShort')}`;
    if (student.plan === 'package') return packageLabel(student.packageId ?? '');
    if (student.plan === 'totalpass' || student.plan === 'wellhub') {
        const pass = student.plan === 'wellhub' ? 'Wellhub' : 'TotalPass';
        return student.passExtra ? t('plan.passExtra', {pass}) : pass;
    }
    return t(`plan.${student.plan}Short` as TextKey);
}

/** A price's name: the ones the app defines in the reader's language, a class's monthly plan by its name. */
export function priceLabel(price: Price): string {
    if (price.kind === 'free') return t('prices.freeRow', {n: price.label});
    if (price.kind === 'monthly') return price.label;
    // Colibrí's two sample packages are written in the reader's language until the director renames them.
    if (price.kind === 'package') return price.id === 'pk2' && price.label === 'Paquete 2 clases por semana' ? t('payments.package2')
        : price.id === 'pk3' && price.label === 'Paquete 3 clases por semana' ? t('payments.package3') : price.label;
    return t(price.kind === 'fee' ? 'prices.feeRow' : price.kind === 'visit' ? 'prices.visitRow' : 'prices.trialRow');
}

/** A date or month kept as ISO, written for a sentence: "30 nov", "1 ene 2027", "mar 1 dic 10:00", "noviembre". */
export function dateText(value: string): string {
    const at = value.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/);
    if (at) return `${dayShort(at[1])} ${time(at[2])}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(0, 4) === TODAY.slice(0, 4) ? dayMonth(value) : dayMonthYear(value);
    if (/^\d{4}-\d{2}$/.test(value)) return monthInSentence(`${value}-01`);
    return value;
}

/** What a payment screenshot covers: "Aéreo infantil · noviembre", "3 a week package · November", a session's date. */
export function coversText(covers: string): string {
    if (covers.startsWith('tickets:')) {
        const order = orderById(covers.slice('tickets:'.length));
        return order ? t('tickets.covers', ticketsLabel(order)) : t('tickets.title');
    }
    const [what, period] = covers.split(' · ');
    const pack = PRICES.find(price => price.kind === 'package' && price.id === what);
    // The registration fee's screenshots are kept as 'Inscripción' (and the database's own word, 'fee').
    const name = pack ? priceLabel(pack) : what === 'Inscripción' || what === 'fee' ? t('payments.fee') : what;
    return period ? `${name} · ${dateText(period)}` : name;
}

/** A notice's variables with their dates (and what a screenshot covers) written in the reader's language. */
export function noticeVars(vars?: Record<string, string>): Record<string, string> | undefined {
    if (!vars) return vars;
    return Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, key === 'what' ? coversText(value)
        : key === 'dates' ? listOf(value.split(',').filter(Boolean).map(dateText))
            : dateText(value)]));
}

/** A post's title: a price change by the price's name, a schedule change with its session's date. */
export function noticeTitle(notice: Notice): string {
    if (notice.kind === 'vacation') return t('notice.vacationTitle');
    if (notice.kind === 'vacation_removed') return t('notice.vacationRemovedTitle');
    const price = notice.priceId ? PRICES.find(item => item.id === notice.priceId) : undefined;
    const title = price ? priceLabel(price) : notice.title;
    return notice.at ? `${title} · ${dateText(notice.at)}` : title;
}

/** A presentation's days and how many slots: "Vie 11 dic y Sáb 12 dic · 8 funciones". */
export function showcaseWhen(showcase: Showcase): string {
    const days = slotDays(showcase).map(day => dayShort(day.date));
    return days.length ? `${listOf(days)} · ${t('showcase.slotsCount', {n: showcase.slots.length})}` : t('showcase.noSlots');
}

/** How each kind of card change reads in a student's history (and the director's to-do about it). */
export const LOG_TEXT: Record<CardChange['change'], TextKey> = {
    created: 'dstu.logCreated', card: 'dstu.logCard', health: 'dstu.logHealth', photo: 'dstu.logPhoto', name: 'dstu.logName',
    birth: 'dstu.logBirth', contactAdded: 'dstu.logContact', contactChanged: 'dstu.logContactChanged', contactRemoved: 'dstu.logContactRemoved',
    familyAdded: 'dstu.logFamilyAdded', familyChanged: 'dstu.logFamilyChanged', familyRemoved: 'dstu.logFamilyRemoved',
};
