import {useEffect, useState} from 'react';
import {ReviewResults} from '../shared/Reviews';
import {DirectorEvaluations} from '../shared/Evaluations';
import {criteriaOf} from '../../mock/evaluations';
import {TicketPrices, TicketsTab} from './ShowcaseTickets';
import {ShowcaseSummary} from './ShowcaseSummary';
import {DOOR_PEOPLE, selling} from '../../mock/tickets';
import {t} from '../../lib/texts';
import {dayLong, dayShort, listOf, personName, shortName, timeRange} from '../../lib/format';
import {useEntryState, useRouter} from '../../lib/router';
import {STAFF_ME, studentsHere, TEACHERS, teacherName, teacherSchools, TODAY} from '../../mock/data';
import {
    attendanceEvaluators,
    checkSlots,
    deleteShowcase,
    dropDraft,
    evaluatorsOf,
    isOver,
    keepDraft,
    lastDay,
    moveSolo,
    notifyTeachers,
    removeFromShowcase,
    performerName,
    pinnedPost,
    pinShowcase,
    readDraft,
    removeSlot,
    saveLineUp,
    saveShowcase,
    saveSlot,
    teacherStudents,
    showcaseById,
    showcasesHere,
    showcaseStarted,
    slotDays,
    slotsOf,
    slotStarted,
    spreadTooWide,
    type Performer,
    type Showcase,
    type ShowcaseSlot,
    type SlotCheck,
    type SlotDraft,
} from '../../mock/showcases';
import {currentSchool} from '../../state/school';
import {Screen} from '../../ui/Screen';
import {
    Avatar,
    Check,
    DateField,
    Empty,
    ListRow,
    NumberField,
    SelectField,
    TextArea,
    TextField,
    TimeField,
    Segmented,
} from '../../ui/Fields';
import {Banner, Chip, ConfirmFacts, Progress} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {Sheet, useConfirm, useSheetRoute, useToast} from '../../ui/Layers';
import {showcaseWhen} from '../shared/labels';

/**
 * Functions (the director's; showcases in code): the list; a new function in one form (its name and
 * blocks, each with its own theme), which is pinned on the board as it's created; each function's
 * screen; and each block with its line-up, where a solo can be changed, moved to another block, or
 * its student taken out of the block or the whole function. Nothing is lost when a save fails: the
 * form stays as typed (a new one's draft is also kept on the device), and wrong dates or hours are
 * caught before saving.
 */

const firstDay = (showcase: Showcase) => slotsOf(showcase)[0]?.date ?? '9999';
const minutes = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const clock = (total: number) => `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

/** Why save is off: something wrong (marked in red), or something still empty. */
const footNote = (checks: SlotCheck[]) => checks.some(check => check.errors.some(key => key !== 'showcase.slotNeed')) ? t('showcase.fixSlots')
    : checks.some(check => check.errors.length) ? t('showcase.slotNeed') : undefined;

/** A block starting where the last one ended, with its length and place (each has its own theme): a function's blocks are quick to add. */
function nextSlot(previous: SlotDraft | undefined, day: string | null): SlotDraft {
    if (!previous) return {id: crypto.randomUUID(), date: day ?? '', start: '', end: '', place: ''};
    const length = previous.start && previous.end ? minutes(previous.end) - minutes(previous.start) : 75;
    return {
        id: crypto.randomUUID(), date: previous.date, start: previous.end,
        end: previous.end ? clock(minutes(previous.end) + length) : '', place: previous.place, seats: previous.seats,
    };
}

export function Showcases() {
    const router = useRouter();
    const list = showcasesHere();
    const ahead = list.filter(item => !isOver(item)).sort((a, b) => firstDay(a).localeCompare(firstDay(b)));
    const past = list.filter(isOver).sort((a, b) => lastDay(b).localeCompare(lastDay(a)));
    const row = (showcase: Showcase) => (
        <ListRow key={showcase.id} title={showcase.name} sub={showcaseWhen(showcase)}
                 chips={pinnedPost(showcase) &&
                     <Chip tone="important"><Icon name="pin" size={12}/>{t('showcase.onBoard')}</Chip>}
                 onClick={() => router.navigate(`/d/showcases/${showcase.id}`)}/>
    );
    return (
        <Screen title={t('showcase.title')} back="/d/more" wide
                footer={<button type="button" className="btn btn-lg"
                                onClick={() => router.navigate('/d/showcases/new')}>
                    <Icon name="plus"/>{t('showcase.add')}
                </button>}>
            {list.length === 0 && <Empty>{t('showcase.none')}</Empty>}
            <ul className="list">
                <ListRow left={<Icon name="star"/>} title={t('eval.criteriaTitle')} sub={t('eval.criteriaSub')}
                         onClick={() => router.navigate('/d/showcases/criteria')}/>
            </ul>
            {ahead.length > 0 && <h2 className="section-title">{t('showcase.ahead')}</h2>}
            {ahead.length > 0 && <ul className="list">{ahead.map(row)}</ul>}
            {past.length > 0 && <h2 className="section-title">{t('showcase.past')}</h2>}
            {past.length > 0 && <ul className="list">{past.map(row)}</ul>}
        </Screen>
    );
}

/** A block's fields, its theme last, with what's wrong with it under them. */
function SlotFields({item, index, check, onChange, onRemove, locked}: {
    item: SlotDraft;
    index: number;
    check: SlotCheck;
    onChange: (item: SlotDraft) => void;
    onRemove?: () => void;
    locked?: boolean;
}) {
    const id = `sl-${index}`;
    return (
        <section className="card slot-fields" aria-label={t('showcase.slotN', {n: index + 1})}>
            <div className="row">
                <h3 className="strong">{t('showcase.slotN', {n: index + 1})}</h3>
                {onRemove && (
                    <button type="button" className="icon-btn" aria-label={t('showcase.removeSlotN', {n: index + 1})}
                            onClick={onRemove}>
                        <Icon name="trash"/>
                    </button>
                )}
            </div>
            <DateField id={`${id}-date`} label={t('showcase.day')} value={item.date} min={TODAY} disabled={locked}
                       onChange={date => onChange({...item, date})}/>
            <div className="two">
                <TimeField id={`${id}-start`} label={t('showcase.start')} value={item.start} disabled={locked}
                           onChange={start => onChange({...item, start})}/>
                <TimeField id={`${id}-end`} label={t('showcase.end')} value={item.end} disabled={locked}
                           onChange={end => onChange({...item, end})}/>
            </div>
            <TextField id={`${id}-place`} label={t('showcase.place')} autoComplete="off" value={item.place}
                       disabled={locked}
                       onChange={event => onChange({...item, place: event.target.value})}/>
            <NumberField id={`${id}-seats`} label={t('showcase.seats')} value={item.seats ? String(item.seats) : ''}
                         disabled={locked}
                         onChange={event => onChange({
                             ...item,
                             seats: Number(event.target.value.replace(/\D/g, '')) || undefined
                         })}/>
            <TextArea id={`${id}-theme`} label={t('showcase.blockTheme')} hint={t('showcase.blockThemeHint')} rows={2}
                      value={item.theme ?? ''} onChange={theme => locked || onChange({...item, theme})}/>
            {/* Fields still empty are said once, in the footer; red is for what's wrong. */}
            {check.errors.filter(key => key !== 'showcase.slotNeed').map(key => <p key={key} className="field-error" role="alert">{t(key)}</p>)}
            {check.warnings.map(key => <p key={key} className="hint warning-line">{t(key)}</p>)}
        </section>
    );
}

/**
 * A new function in one form: its name and blocks (each with its theme). Saving creates it and pins
 * it on the board; each block's line-up is added from its screen. Until it's saved, the
 * form is kept on the device, so a failed save or a closed tab never loses it.
 */
export function NewShowcase() {
    const router = useRouter();
    const toast = useToast();
    const day = router.query.get('day');
    const [restored] = useEntryState('restored', readDraft);
    const [name, setName] = useEntryState('name', restored?.name ?? '');
    const [slots, setSlots] = useEntryState<SlotDraft[]>('slots', () => restored?.slots?.length ? restored.slots : [nextSlot(undefined, day)]);
    const [saving, setSaving] = useEntryState('saving', false);
    const [problem, setProblem] = useEntryState('problem', '');
    useEffect(() => {
        if (name || slots.some(item => item.date || item.place || item.theme)) keepDraft({name, slots});
    }, [name, slots]);
    const checks = checkSlots(slots);
    const blocked = !name.trim() || checks.some(check => check.errors.length > 0);
    const update = (index: number, item: SlotDraft) => setSlots(list => list.map((old, i) => i === index ? item : old));
    return (
        <Screen title={t('showcase.add')} back="/d/showcases" nav={false}
                note={saving ? undefined : !name.trim() ? t('showcase.needName') : footNote(checks) ?? t('showcase.createNote')}
                footer={<button type="button" className="btn btn-lg" disabled={blocked || saving} onClick={async () => {
                    setSaving(true);
                    setProblem('');
                    const id = crypto.randomUUID();
                    const refused = await saveShowcase(id, {name: name.trim()},
                        slots.map(item => ({...item, place: item.place.trim(), theme: item.theme?.trim() || undefined})));
                    setSaving(false);
                    if (refused) {
                        setProblem(refused);
                        return;
                    }
                    dropDraft();
                    toast(t('showcase.created'));
                    // Its screen takes the form's place, so back never reopens a form already sent.
                    router.replace(`/d/showcases/${id}`);
                }}>{saving ? t('showcase.saving') : t('showcase.create')}</button>}>
            {problem && <Banner tone="error" role="alert"><span
                className="strong">{t('showcase.saveFailed')}</span><span>{problem}</span></Banner>}
            {restored && !problem && <Banner>{t('showcase.draftRestored')}</Banner>}
            <TextField id="sc-name" label={t('showcase.name')} hint={t('showcase.nameHint')} autoComplete="off"
                       value={name}
                       onChange={event => setName(event.target.value)}/>
            <h2 className="section-title">{t('showcase.slots')}</h2>
            {slots.map((item, index) => (
                <SlotFields key={item.id} item={item} index={index} check={checks[index]}
                            onChange={changed => update(index, changed)}
                            onRemove={slots.length > 1 ? () => setSlots(list => list.filter(old => old.id !== item.id)) : undefined}/>
            ))}
            {spreadTooWide(slots) && <p className="hint warning-line">{t('showcase.spread')}</p>}
            {slots.length < 20 && (
                <button type="button" className="btn btn-secondary self-start"
                        onClick={() => setSlots(list => [...list, nextSlot(list.at(-1), day)])}>
                    <Icon name="plus"/>{t('showcase.anotherSlot')}
                </button>
            )}
        </Screen>
    );
}

/** A function: its blocks by day (each with its theme), and its post on the board. */
export function ShowcaseScreen({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const more = useSheetRoute('pin');
    const rename = useSheetRoute('rename');
    const [body, setBody] = useEntryState('body', '');
    const [newName, setNewName] = useEntryState('name', '');
    const [problem, setProblem] = useEntryState('problem', '');
    const [, redraw] = useState(0);
    const showcase = showcaseById(id);
    if (!showcase) {
        return <Screen title={t('showcase.title')} back="/d/showcases"
                       nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    }
    const over = isOver(showcase);
    const started = showcaseStarted(showcase);
    const post = pinnedPost(showcase);
    // Tabs: the función itself (its post, blocks, price, ratings) and its tickets (what came in, each
    // block's sales, selling, the door); once it's over, its summary first, where it opens.
    const tab = showcase.slots.length === 0 ? 'show' : router.query.get('tab') ?? (over ? 'summary' : 'show');
    const tickets = tab === 'tickets';
    const summary = tab === 'summary' && over;
    const sellsNow = showcase.slots.some(slot => selling(showcase, slot));
    return (
        <Screen title={showcase.name} subtitle={showcaseWhen(showcase)} back="/d/showcases" nav={false} wide
                footer={summary ? undefined : tickets ? (showcase.ticketPrice !== undefined && !over && (
                    <>
                        {sellsNow && <button type="button" className="btn btn-lg" onClick={() => router.navigate(`${router.path}?${new URLSearchParams({tab: 'tickets', sheet: 'sell'})}`)}>
                            <Icon name="plus"/>{t('btn.sell')}</button>}
                        <button type="button" className={sellsNow ? 'btn btn-secondary' : 'btn btn-lg'} onClick={() => router.navigate(`/d/showcases/${id}/door`)}>
                            <Icon name="scan"/>{t('tickets.scan')}</button>
                    </>
                )) : <>
                    {!over && (
                        <button type="button" className="btn btn-lg"
                                onClick={() => router.navigate(`/d/showcases/${id}/slots/new`)}>
                            <Icon name="plus"/>{t('showcase.addSlot')}
                        </button>
                    )}
                    {!started && (
                        <button type="button" className="btn btn-danger-outline" onClick={async () => {
                            if (await confirm({
                                title: t('showcase.deleteTitle', {name: showcase.name}),
                                body: t('showcase.deleteBody'),
                                confirm: t('showcase.delete'),
                                danger: true
                            })) {
                                const refused = await deleteShowcase(id);
                                if (refused) return setProblem(refused);
                                toast(t('showcase.deleted'));
                                router.back('/d/showcases');
                            }
                        }}><Icon name="trash"/>{t('showcase.delete')}</button>
                    )}
                </>}>
            {problem && <Banner tone="error" role="alert"><span
                className="strong">{t('showcase.saveFailed')}</span><span>{problem}</span></Banner>}
            {showcase.slots.length > 0 && (
                <Segmented label={t('showcase.view')} value={summary ? 'summary' : tickets ? 'tickets' : 'show'}
                           onChange={value => router.replace(router.withQuery('tab', value === (over ? 'summary' : 'show') ? null : value))}
                           options={[...(over ? [{value: 'summary', label: t('sum.tab')}] : []), {value: 'show', label: t('showcase.tabShow')}, {value: 'tickets', label: t('tickets.title')}]}/>
            )}
            {summary ? <ShowcaseSummary showcase={showcase}/> : tickets ? <TicketsTab showcase={showcase}/> : <>
            {!over && post && (
                <Banner tone="important">
                    <span
                        className="strong">{t('showcase.pinnedUntil', {when: dayLong(post.vars?.until || lastDay(showcase))})}</span>
                    {post.body && <span className="small">{post.body}</span>}
                    <button type="button" className="btn btn-secondary btn-sm self-start"
                            onClick={() => more.show()}>{t('btn.editPost')}</button>
                </Banner>
            )}
            {!over && !post && <Banner>{t('showcase.pinNeedsSlots')}</Banner>}
            {!over && <StepsRow showcase={showcase}/>}
            {!over && showcase.slots.some(slot => !slotStarted(slot)) && (
                <ul className="list">
                    <ListRow left={<Icon name="bell"/>} title={t('showcase.notifyTeachers')} sub={t('showcase.notifySub')}
                             onClick={async () => {
                                 if (!await confirm({title: t('showcase.notifyTitle'), body: t('showcase.notifyBody'), confirm: t('showcase.notifySend')})) return;
                                 const refused = await notifyTeachers(showcase);
                                 if (refused) return setProblem(refused);
                                 toast(t('showcase.notified', {n: coaches().filter(teacher => teacher.id !== STAFF_ME.d && teacherSchools(teacher).includes(currentSchool())).length}));
                             }}/>
                </ul>
            )}
            {!started && (
                <ul className="list">
                    <ListRow left={<Icon name="edit"/>} title={t('showcase.editDetails')} sub={showcase.name}
                             onClick={() => {
                                 setNewName(showcase.name);
                                 rename.show();
                             }}/>
                </ul>
            )}
            {showcase.slots.length === 0 && <Empty>{t('showcase.noSlotsYet')}</Empty>}
            {slotDays(showcase).map(day => (
                <section key={day.date} className="stack">
                    <h2 className="section-title">{dayLong(day.date)}</h2>
                    <div className="card-grid">
                        {day.slots.map(item => <SlotCard key={item.id} item={item}
                                                         onClick={() => router.navigate(`/d/showcases/${id}/slots/${item.id}`)}/>)}
                    </div>
                </section>
            ))}
            {/* A past función without tickets has nothing left to price. */}
            {showcase.slots.length > 0 && !(over && showcase.ticketPrice === undefined) && <TicketPrices showcase={showcase}/>}
            <DirectorEvaluations showcase={showcase}/>
            <ReviewResults showcase={showcase} role="d"/>
            </>}
            {/* Its name, in a popup: one field doesn't need a screen. */}
            <Sheet open={rename.open} onClose={rename.close} title={t('showcase.editDetails')}
                   footer={<>
                       {!newName.trim() && <p className="hint center">{t('showcase.needName')}</p>}
                       <button type="button" className="btn btn-lg" disabled={!newName.trim()} onClick={async () => {
                           const refused = await saveShowcase(id, {name: newName.trim()});
                           if (refused) return setProblem(refused);
                           toast(t('form.saved'));
                           rename.close();
                       }}>{t('form.saveChanges')}</button>
                   </>}>
                <TextField id="sc-rename" label={t('showcase.name')} autoComplete="off" value={newName} onChange={event => setNewName(event.target.value)}/>
            </Sheet>
            <Sheet open={more.open} onClose={more.close} title={t('showcase.addInfo')} subtitle={showcase.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!body.trim()} onClick={async () => {
                       if (await confirm({
                           title: t('showcase.pinConfirm'),
                           body: t('showcase.pinConfirmBody', {when: dayLong(lastDay(showcase))}),
                           confirm: t('showcase.publish')
                       })) {
                           const refused = await pinShowcase(showcase, body);
                           if (refused) return setProblem(refused);
                           setBody('');
                           toast(t('showcase.pinned'));
                           more.close();
                           redraw(n => n + 1);
                       }
                   }}>{t('showcase.publish')}</button>}>
                <p className="small">{t('showcase.pinHint')}</p>
                <TextArea id="sc-pin" label={t('showcase.pinText')} rows={4}
                          value={body} onChange={setBody}/>
            </Sheet>
        </Screen>
    );
}

/** One block as a card: its time, theme, place and seats, and how many perform (a card that opens shows a chevron). */
function SlotCard({item, onClick}: { item: ShowcaseSlot; onClick: () => void }) {
    return (
        <button type="button" className="card slot-card" onClick={onClick}>
            <span className="row">
                <span className="strong num">{timeRange(item.start, item.end)}</span>
                {slotStarted(item) && <Chip>{t('showcase.given')}</Chip>}
            </span>
            {item.theme && <span className="small strong">{item.theme}</span>}
            <span className="small">{item.seats ? t('showcase.placeSeats', {
                place: item.place,
                n: item.seats
            }) : item.place}</span>
            <span
                className="small muted">{item.performers.length ? t('showcase.performersN', {n: item.performers.length}) : t('showcase.noPerformers')}</span>
        </button>
    );
}

/** Who evaluates a performer: "Evalúan: Cristina U. y Pablo O.". */
const evaluatedBy = (performer: Performer, date: string) => {
    const names = evaluatorsOf(performer, date).map(id => shortName(teacherName(id)));
    return names.length ? t('showcase.evaluatedBy', {names: listOf(names)}) : t('showcase.noEvaluators');
};

/** The school's teachers and directors, who can be picked to evaluate a new student. */
const coaches = () => TEACHERS.filter(teacher => teacher.status === 'active'
    && (teacherSchools(teacher).includes(currentSchool()) || (teacher.directs ?? []).includes(currentSchool())));

/**
 * A block: its day, times, place, seats and theme, and its line-up (in order; a student can perform
 * more than once). Each solo shows who evaluates it, from attendance, or the teachers picked for a
 * new student; from its popup a solo moves to another block, or its student leaves the block or the
 * whole function. A failed save keeps everything as typed. A teacher (`teacher`) opens a bloque from
 * the función's programme to set their own students' solos: its day, times and place are the
 * directors', and the other teachers' students show without opening.
 */
export function SlotForm({showcaseId, slotId, teacher}: { showcaseId: string; slotId?: string; teacher?: boolean }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const sheet = useSheetRoute('performer');
    const showcase = showcaseById(showcaseId);
    const existing = slotId ? showcase?.slots.find(item => item.id === slotId) : undefined;
    const [draft, setDraft] = useEntryState<SlotDraft>('slot', () => existing
        ? {
            id: existing.id,
            date: existing.date,
            start: existing.start,
            end: existing.end,
            place: existing.place,
            seats: existing.seats,
            theme: existing.theme,
        }
        : nextSlot(showcase ? slotsOf(showcase).at(-1) : undefined, router.query.get('day')));
    const [performers, setPerformers] = useEntryState<Performer[]>('performers', existing?.performers ?? []);
    const [saving, setSaving] = useEntryState('saving', false);
    const [problem, setProblem] = useEntryState('problem', '');
    const home = teacher ? `/t/showcase/${showcaseId}` : `/d/showcases/${showcaseId}`;
    if (!showcase || (slotId && !existing) || (teacher && !existing)) {
        return <Screen title={t('showcase.slot')} back={home}
                       nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    }
    const locked = existing ? slotStarted(existing) : false;
    // A teacher changes only their own students' solos.
    const mine = teacher ? teacherStudents(STAFF_ME.t, draft.date || TODAY) : undefined;
    const canOpen = (performer: Performer) => !mine || mine.has(performer.student);
    // Checked with the presentation's other performances, so two at the same place can't overlap.
    const others: SlotDraft[] = showcase.slots.filter(item => item.id !== draft.id);
    const check = checkSlots([...others, draft], id => id !== draft.id)[others.length];
    const needEvaluators = performers.some(performer => evaluatorsOf(performer, draft.date || TODAY).length === 0);
    // Save turns on once something changed (a new bloque has everything to save).
    const changed = !existing || JSON.stringify(performers) !== JSON.stringify(existing.performers)
        || (!teacher && JSON.stringify([draft.date, draft.start, draft.end, draft.place, draft.seats, draft.theme])
            !== JSON.stringify([existing.date, existing.start, existing.end, existing.place, existing.seats, existing.theme]));
    const blocked = (!teacher && check.errors.length > 0) || needEvaluators || !changed;
    const editing = sheet.item === 'new' ? null : sheet.item !== null ? performers[Number(sheet.item)] : undefined;
    return (
        <Screen title={existing ? timeRange(existing.start, existing.end) : t('showcase.addSlot')}
                subtitle={existing ? `${showcase.name} · ${dayLong(existing.date)}` : showcase.name}
                back={home} nav={false}
                note={locked || saving ? undefined : (teacher ? undefined : footNote([check])) ?? (needEvaluators ? t('showcase.needEvaluators') : undefined)}
                footer={locked ? undefined : <>
                    <button type="button" className="btn btn-lg" disabled={blocked || saving} onClick={async () => {
                        setSaving(true);
                        setProblem('');
                        const refused = teacher && existing ? await saveLineUp(showcaseId, existing.id, performers)
                            : await saveSlot(showcaseId, {...draft, place: draft.place.trim(), theme: draft.theme?.trim() || undefined, performers});
                        setSaving(false);
                        if (refused) return setProblem(refused);
                        toast(t('form.saved'));
                        router.back(home);
                    }}>{saving ? t('showcase.saving') : existing ? t('form.saveChanges') : t('showcase.addSlot')}</button>
                    {existing && !teacher && (
                        <button type="button" className="btn btn-danger-outline" disabled={saving}
                                onClick={async () => {
                                    if (await confirm({
                                        title: t('showcase.removeSlotTitle'),
                                        body: t('showcase.removeSlotBody'),
                                        confirm: t('showcase.removeSlot'),
                                        danger: true
                                    })) {
                                        const refused = await removeSlot(showcaseId, existing.id);
                                        if (refused) return setProblem(refused);
                                        toast(t('showcase.slotRemoved'));
                                        router.back(home);
                                    }
                                }}><Icon name="trash"/>{t('showcase.removeSlot')}</button>
                    )}
                </>}>
            {problem && <Banner tone="error" role="alert"><span
                className="strong">{t('showcase.saveFailed')}</span><span>{problem}</span></Banner>}
            {locked && <Banner>{t('showcase.slotLocked')}</Banner>}
            {teacher && !locked && <p className="small">{t('showcase.teacherLineUp')}</p>}
            {/* A teacher reads the bloque (its day, times and place are the directors'); a director edits it. */}
            {teacher && existing ? (
                <article className="card">
                    {existing.theme && <span className="strong">{existing.theme}</span>}
                    <span className="small">{existing.seats ? t('showcase.placeSeats', {place: existing.place, n: existing.seats}) : existing.place}</span>
                </article>
            ) : (
                <SlotFields item={draft}
                            index={existing ? slotsOf(showcase).findIndex(item => item.id === existing.id) : showcase.slots.length}
                            check={check} locked={locked} onChange={setDraft}/>
            )}
            <h2 className="section-title">{t('showcase.performers')}</h2>
            {/* Above the line-up, so adding never needs scrolling past a long list. */}
            {!locked && (
                <button type="button" className="btn btn-secondary" onClick={() => sheet.show('new')}>
                    <Icon name="userPlus"/>{t('showcase.addPerformer')}
                </button>
            )}
            {performers.length === 0 && <p className="hint">{t('showcase.performersHint')}</p>}
            {performers.length > 0 && (
                <ul className="list">
                    {performers.map((performer, index) => (
                        <ListRow key={performer.id} left={<Avatar name={performerName(performer)}/>}
                                 title={`${index + 1}. ${personName(performerName(performer))}`}
                                 sub={[performer.piece, evaluatedBy(performer, draft.date || TODAY)].filter(Boolean).join(' · ')}
                                 chips={evaluatorsOf(performer, draft.date || TODAY).length === 0 ?
                                     <Chip tone="warning">{t('showcase.pickEvaluatorsChip')}</Chip> : undefined}
                                 onClick={locked || !canOpen(performer) ? undefined : () => sheet.show(String(index))}/>
                    ))}
                </ul>
            )}
            {editing !== undefined && (
                <PerformerSheet key={sheet.item ?? ''} open={sheet.open} onClose={sheet.close} performer={editing}
                                date={draft.date || TODAY} inBlock={performers.filter(item => item !== editing).map(item => item.student)} allowed={mine}
                                saved={Boolean(editing && existing?.performers.some(item => item.id === editing.id))}
                                block={{...draft, performers}} otherBlocks={slotsOf(showcase).filter(item => item.id !== draft.id && !slotStarted(item))}
                                onSave={performer => {
                                    setPerformers(list => editing ? list.map(item => item === editing ? performer : item) : [...list, performer]);
                                    sheet.close();
                                }}
                                onRemove={editing ? () => {
                                    setPerformers(list => list.filter(item => item !== editing));
                                    sheet.close();
                                } : undefined}
                                onMove={editing ? async (edited, toSlot) => {
                                    const refused = await moveSolo(showcase, edited, toSlot);
                                    if (refused) return setProblem(refused);
                                    setPerformers(list => list.filter(item => item.id !== editing.id));
                                    toast(t('showcase.moved'));
                                    sheet.close();
                                } : undefined}
                                onLeaveShowcase={editing ? async () => {
                                    const refused = await removeFromShowcase(showcase, editing.student);
                                    if (refused) return setProblem(refused);
                                    setPerformers(list => list.filter(item => item.student !== editing.student));
                                    toast(t('showcase.leftShowcase'));
                                    sheet.close();
                                } : undefined}/>
            )}
        </Screen>
    );
}

/** A block as a choice: "Sáb 12 dic · 16:00 – 17:15 · Sol: dorado y amarillo". */
const blockLabel = (item: SlotDraft) => [dayShort(item.date), timeRange(item.start, item.end), item.theme].filter(Boolean).join(' · ');

/**
 * Adding or changing one solo: the student (searched by name, the list grows long), their act, and
 * the block it's in (another block of the función moves it there). A student already in the block
 * gets another solo. A student with no classes in the 90 days before (new at the school) has no
 * attendance to say who evaluates them: the director picks. "Guardar cambios" turns on once something
 * changed; a saved solo's student can also leave the block (with the block's save) or the whole
 * función (at once).
 */
function PerformerSheet({open, onClose, performer, date, inBlock, allowed, saved, block, otherBlocks, onSave, onRemove, onMove, onLeaveShowcase}: {
    open: boolean;
    /** A teacher's own students: the only ones they can add. */
    allowed?: Set<string>;
    onClose: () => void;
    performer: Performer | null;
    date: string;
    /** The students already in this block's line-up. */
    inBlock: string[];
    /** Already saved in this block: only then can it move, or its student leave the función. */
    saved: boolean;
    block: SlotDraft & { performers: Performer[] };
    otherBlocks: ShowcaseSlot[];
    onSave: (performer: Performer) => void;
    onRemove?: () => void;
    onMove?: (performer: Performer, toSlot: string) => void;
    onLeaveShowcase?: () => void;
}) {
    const confirm = useConfirm();
    const [student, setStudent] = useState(performer?.student ?? '');
    const [query, setQuery] = useState('');
    const [piece, setPiece] = useState(performer?.piece ?? '');
    const [picked, setPicked] = useState<string[]>(performer?.evaluators ?? []);
    const [blockId, setBlockId] = useState(block.id);
    const students = studentsHere().filter(item => item.status === 'active' && (!allowed || allowed.has(item.id))).sort((a, b) => a.name.localeCompare(b.name));
    const found = query.trim() ? students.filter(item => item.name.toLowerCase().includes(query.trim().toLowerCase())) : students;
    const target = otherBlocks.find(item => item.id === blockId);
    const fromAttendance = student ? attendanceEvaluators(student, target?.date ?? date) : [];
    const isNew = Boolean(student) && fromAttendance.length === 0;
    const ready = Boolean(student) && (!isNew || picked.length > 0);
    const same = (a: string[], b: string[]) => a.length === b.length && a.every(id => b.includes(id));
    const changed = !performer || student !== performer.student || piece.trim() !== (performer.piece ?? '')
        || !same(isNew ? picked : [], performer.evaluators ?? []) || blockId !== block.id;
    const name = performer ? personName(performerName(performer)) : '';
    const edited = (): Performer => ({id: performer?.id ?? crypto.randomUUID(), student, piece: piece.trim() || undefined, evaluators: isNew ? picked : []});
    return (
        <Sheet open={open} onClose={onClose} title={performer ? name : t('showcase.addPerformer')}
               footer={<>
                   {!ready && <p className="hint center">{student ? t('showcase.needEvaluators') : t('showcase.performerNeed')}</p>}
                   <button type="button" className="btn btn-lg" disabled={!ready || !changed} onClick={async () => {
                       if (target && onMove) {
                           // Another block: the solo moves there at once, with its act and evaluators as edited.
                           if (await confirm({
                               title: t('showcase.moveConfirm', {name}),
                               body: <ConfirmFacts rows={[[t('showcase.moveFrom'), blockLabel(block)], [t('showcase.moveTo'), blockLabel(target)]]}
                                                   notes={[t('showcase.moveConfirmBody')]}/>,
                               confirm: t('showcase.move')
                           })) {
                               onMove(edited(), target.id);
                           }
                           return;
                       }
                       onSave(edited());
                   }}>{performer ? t('form.saveChanges') : t('showcase.addPerformer')}</button>
                   {onRemove && (
                       <button type="button" className="btn btn-secondary" onClick={async () => {
                           if (await confirm({title: t('showcase.removeFromBlockTitle', {name}), body: t('showcase.removeFromBlockBody'), confirm: t('showcase.remove')})) onRemove();
                       }}>{t('showcase.removePerformer')}</button>
                   )}
                   {/* Out of the whole función: every solo of theirs, at once. It deletes, so it's drawn as a delete. */}
                   {saved && onLeaveShowcase && (
                       <button type="button" className="btn btn-danger-outline" onClick={async () => {
                           if (await confirm({title: t('showcase.leaveTitle', {name}), body: t('showcase.leaveBody'), confirm: t('showcase.remove'), danger: true})) onLeaveShowcase();
                       }}><Icon name="trash"/>{t('showcase.leave')}</button>
                   )}
               </>}>
            {!performer && (
                <div className="stack">
                    <TextField id="pf-search" label={t('showcase.student')} type="search" autoComplete="off" placeholder={t('showcase.searchStudent')}
                               value={query} onChange={event => setQuery(event.target.value)}/>
                    <ul className="list list-max-5" aria-label={t('showcase.student')}>
                        {found.map(item => (
                            <ListRow key={item.id} left={<Avatar name={item.name}/>} title={personName(item.name)} current={item.id === student}
                                     sub={inBlock.includes(item.id) ? t('showcase.againInBlock') : undefined}
                                     onClick={() => setStudent(item.id)}/>
                        ))}
                    </ul>
                    {found.length === 0 && <p className="hint">{t('students.none')}</p>}
                </div>
            )}
            <TextField id="pf-piece" label={t('showcase.piece')} hint={t('showcase.pieceHint')} autoComplete="off" value={piece}
                       onChange={event => setPiece(event.target.value)}/>
            {/* The block it's in; a saved solo can go to another block of the función. */}
            <SelectField id="pf-block" label={t('showcase.inBlock')} value={blockId} disabled={!saved || !onMove || otherBlocks.length === 0}
                         options={[{value: block.id, label: blockLabel(block)}, ...(saved ? otherBlocks : []).map(item => ({value: item.id, label: blockLabel(item)}))]}
                         onChange={setBlockId}/>
            {student && !isNew && (
                <p className="small">{t('showcase.evaluatedBy', {names: listOf(fromAttendance.map(id => shortName(teacherName(id))))})}</p>
            )}
            {isNew && (
                <fieldset className="stack">
                    <legend className="label">{t('showcase.pickEvaluators')}</legend>
                    <p className="hint">{t('showcase.pickEvaluatorsHint')}</p>
                    {coaches().map(teacher => (
                        <Check key={teacher.id} id={`pf-ev-${teacher.id}`} label={teacher.name} checked={picked.includes(teacher.id)}
                               onChange={on => setPicked(list => on ? [...list, teacher.id] : list.filter(id => id !== teacher.id))}/>
                    ))}
                </fieldset>
            )}
        </Sheet>
    );
}

/**
 * A función's steps, in the order each needs the one before: its bloques, the ticket price, the
 * evaluation criteria, telling the teachers (so they add their students), every bloque's line-up, and
 * who keeps the door (optional). Each row opens its place and shows whether it's done; the main
 * button goes to the next one. Reached from the función's screen until they're all done.
 */
export function ShowcaseSteps({id}: { id: string }) {
    const router = useRouter();
    const toast = useToast();
    const confirm = useConfirm();
    const [problem, setProblem] = useState('');
    const [, redraw] = useState(0);
    const showcase = showcaseById(id);
    if (!showcase) return <Screen title={t('steps.title')} back="/d/showcases" nav={false}><Empty>{t('showcase.gone')}</Empty></Screen>;
    const home = `/d/showcases/${id}`;
    const ahead = showcase.slots.filter(slot => !slotStarted(slot));
    const tell = async () => {
        if (!await confirm({title: t('showcase.notifyTitle'), body: t('showcase.notifyBody'), confirm: t('showcase.notifySend')})) return;
        const refused = await notifyTeachers(showcase);
        if (refused) return setProblem(refused);
        toast(t('showcase.notified', {n: coaches().filter(teacher => teacher.id !== STAFF_ME.d && teacherSchools(teacher).includes(currentSchool())).length}));
        redraw(n => n + 1);
    };
    const steps: { key: string; title: string; sub: string; done: boolean; optional?: boolean; go: () => void }[] = [
        {key: 'slots', title: t('steps.slots'), sub: t('steps.slotsSub'), done: showcase.slots.length > 0, go: () => router.navigate(`${home}/slots/new`)},
        {key: 'prices', title: t('steps.prices'), sub: t('steps.pricesSub'), done: showcase.ticketPrice !== undefined, go: () => router.navigate(`${home}?sheet=prices`)},
        {key: 'criteria', title: t('steps.criteria'), sub: t('steps.criteriaSub'), done: criteriaOf(showcase.school).length > 0, go: () => router.navigate('/d/showcases/criteria')},
        {key: 'teachers', title: t('steps.teachers'), sub: t('steps.teachersSub'), done: Boolean(showcase.teachersNotified), go: () => void tell()},
        {key: 'lineups', title: t('steps.lineups'), sub: t('steps.lineupsSub'), done: showcase.slots.length > 0 && showcase.slots.every(slot => slot.performers.length > 0),
            // The first bloque still without anyone, to fill it; with all filled, the first one ahead.
            go: () => {
                const target = slotsOf(showcase).find(slot => !slotStarted(slot) && slot.performers.length === 0) ?? slotsOf(showcase).find(slot => !slotStarted(slot));
                router.navigate(target ? `${home}/slots/${target.id}` : home);
            }},
        {key: 'door', title: t('steps.door'), sub: t('steps.doorSub'), optional: true, done: DOOR_PEOPLE.some(person => person.showcaseId === showcase.id && person.status !== 'inactive'), go: () => router.navigate(`${home}?tab=tickets`)},
    ];
    const required = steps.filter(step => !step.optional);
    const done = required.filter(step => step.done).length;
    const next = steps.find(step => !step.done && !step.optional) ?? steps.find(step => !step.done);
    return (
        <Screen title={t('steps.title')} subtitle={showcase.name} back={home} nav={false}
                footer={next && ahead.length > 0
                    ? <button type="button" className="btn btn-lg" onClick={next.go}>{t('setup.next', {step: next.title})}</button>
                    : <button type="button" className="btn btn-lg" onClick={() => router.back(home)}>{t('steps.toShowcase')}</button>}>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <div className="card">
                <span className="strong">{t('setup.progress', {done, of: required.length})}</span>
                <Progress value={done} max={required.length}/>
                <span className="small muted">{t('steps.body')}</span>
            </div>
            <ul className="list">
                {steps.map((step, index) => (
                    <ListRow key={step.key} title={step.title} sub={step.sub}
                             left={<span className={step.done ? 'avatar avatar-ok' : 'avatar'}>{step.done ? <Icon name="check" size={18}/> : index + 1}</span>}
                             right={step === next ? <Chip tone="outline">{t('setup.now')}</Chip> : step.optional ? <Chip>{t('steps.optional')}</Chip> : undefined}
                             onClick={step.go}/>
                ))}
            </ul>
        </Screen>
    );
}

/** On the función's screen until its steps are done: how far they are, opening them. */
export function StepsRow({showcase}: { showcase: Showcase }) {
    const router = useRouter();
    const checks = [showcase.slots.length > 0, showcase.ticketPrice !== undefined, criteriaOf(showcase.school).length > 0,
        Boolean(showcase.teachersNotified), showcase.slots.length > 0 && showcase.slots.every(slot => slot.performers.length > 0)];
    const done = checks.filter(Boolean).length;
    if (done === checks.length) return null;
    return (
        <ul className="list">
            <ListRow left={<Icon name="check"/>} title={t('steps.title')} sub={t('setup.progress', {done, of: checks.length})}
                     chips={<Progress value={done} max={checks.length} inline/>} onClick={() => router.navigate(`/d/showcases/${showcase.id}/steps`)}/>
        </ul>
    );
}
