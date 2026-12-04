import {useState} from 'react';
import {t} from '../../lib/texts';
import {addDays, dayLong, dayMonth, listOf, monthYear, weekdayOf, weekdayShort} from '../../lib/format';
import {useRouter} from '../../lib/router';
import {monthRange, shiftMonth} from '../../lib/months';
import {isVacationDate, sessionsOn, TODAY, VACATION_DAYS} from '../../mock/data';
import {markVacation} from '../../mock/changes';
import {currentSchool} from '../../state/school';
import {Screen} from '../../ui/Screen';
import {Banner, ConfirmFacts} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {useConfirm, useToast} from '../../ui/Layers';

/**
 * The school's vacations (from More): days it closes. Classes stay on the schedule but show as
 * cancelled for vacation to everyone, and a post goes on the board. The director picks days on the
 * month (or a whole week), sees what marking them does, and confirms; marked days can be picked
 * again to remove them, which posts a correction.
 */
export function Vacations() {
    const router = useRouter();
    const confirm = useConfirm();
    const toast = useToast();
    const school = currentSchool();
    const [picked, setPicked] = useState<string[]>([]);
    const [, redraw] = useState(0);
    const first = router.query.get('month') ?? `${TODAY.slice(0, 7)}-01`;
    const lead = weekdayOf(first) - 1;
    const cells = Array.from({length: 42}, (_, i) => addDays(first, i - lead)).filter((date, i) => i < 35 || date.startsWith(first.slice(0, 7)));
    const ahead = VACATION_DAYS.filter(item => item.school === school && item.date >= TODAY).map(item => item.date).sort();
    // Picking only marked days removes them; otherwise the new ones are marked.
    const removing = picked.length > 0 && picked.every(date => isVacationDate(school, date));
    const changes = removing ? picked : picked.filter(date => !isVacationDate(school, date));
    const sessions = changes.reduce((n, date) => n + sessionsOn(date).filter(session => session.status !== 'cancelled').length, 0);
    const toggle = (date: string) => setPicked(list => list.includes(date) ? list.filter(item => item !== date) : [...list, date].sort());
    const last = picked.at(-1) ?? TODAY;
    const week = () => {
        const monday = addDays(last, 1 - weekdayOf(last));
        const days = Array.from({length: 7}, (_, i) => addDays(monday, i)).filter(date => date >= TODAY && !isVacationDate(school, date));
        setPicked(list => [...new Set([...list.filter(date => !isVacationDate(school, date)), ...days])].sort());
    };
    return (
        <Screen title={t('vacation.title')} back="/d/more" nav={false}
                note={changes.length ? t(removing ? 'vacation.removeNote' : 'vacation.markNote') : t('vacation.pickNote')}
                footer={<button type="button" className={removing ? 'btn btn-secondary btn-lg' : 'btn btn-lg'}
                                disabled={changes.length === 0} onClick={async () => {
                    if (await confirm({
                        title: t(removing ? 'vacation.confirmRemoveTitle' : 'vacation.confirmTitle'),
                        body: <ConfirmFacts rows={[
                            [t('facts.dates'), listOf(changes.map(dayMonth))],
                            ...(removing ? [] : [[t('facts.classes'),
                                <span className="num">{sessions}</span>] as [string, JSX.Element]]),
                        ]} notes={[t(removing ? 'vacation.confirmRemoveBody' : 'vacation.confirmBody')]}/>,
                        confirm: t(removing ? 'vacation.remove' : 'vacation.publish'),
                    })) {
                        if (!await markVacation(changes, !removing)) return;
                        toast(t(removing ? 'vacation.removed' : 'vacation.published', {n: changes.length}));
                        setPicked([]);
                        redraw(n => n + 1);
                    }
                }}>{changes.length ? t(removing ? 'vacation.removeN' : 'vacation.markN', {n: changes.length}) : t('vacation.publish')}</button>}>
            {ahead.length > 0 && <Banner tone="vacation"><span
                className="strong">{t('vacation.ahead')}</span><span>{listOf(ahead.map(dayMonth))}</span></Banner>}
            <div className="row">
                <span className="month-nav">
                    <button type="button" className="icon-btn" aria-label={t('schedule.prevMonth')}
                            disabled={first <= monthRange().min}
                            onClick={() => router.replace(router.withQuery('month', shiftMonth(first, -1)))}><Icon
                        name="back"/></button>
                    <span className="big">{monthYear(first)}</span>
                    <button type="button" className="icon-btn" aria-label={t('schedule.nextMonth')}
                            disabled={first >= monthRange().max}
                            onClick={() => router.replace(router.withQuery('month', shiftMonth(first, 1)))}><Icon
                        name="chevron"/></button>
                </span>
            </div>
            <div className="month" role="group" aria-label={monthYear(first)}>
                {[1, 2, 3, 4, 5, 6, 7].map(w => <span key={w} className="month-head"
                                                      aria-hidden="true">{weekdayShort(w).slice(0, 2)}</span>)}
                {cells.map(date => {
                    const vacation = isVacationDate(school, date);
                    const selected = picked.includes(date);
                    return (
                        <button key={date} type="button" aria-pressed={selected}
                                data-out={!date.startsWith(first.slice(0, 7))} data-today={date === TODAY}
                                data-vacation={vacation || undefined} data-selected={selected || undefined}
                                disabled={date < TODAY}
                                aria-label={`${dayLong(date)}${vacation ? `, ${t('legend.vacation')}` : ''}`}
                                onClick={() => toggle(date)}>
                            {Number(date.slice(8))}
                            <span className="dots">{vacation && <i data-kind="vacation"/>}</span>
                        </button>
                    );
                })}
            </div>
            <p className="legend small muted"><span><i data-kind="vacation"/>{t('legend.vacation')}</span></p>
            {/* A whole week: the one of the last day picked (this week, before any). */}
            <div className="row wrap">
                <button type="button" className="btn btn-secondary btn-sm"
                        onClick={week}>{t('vacation.selectWeek')}</button>
                {picked.length > 0 && <button type="button" className="btn btn-secondary btn-sm"
                                              onClick={() => setPicked([])}>{t('vacation.clear')}</button>}
                {picked.length > 0 && <span className="small muted">{t('vacation.selected', {n: picked.length})}</span>}
            </div>
        </Screen>
    );
}
