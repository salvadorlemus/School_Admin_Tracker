import {useEffect, useState} from 'react';
import {LIVE} from '../../live/state';
import {live} from '../../live/actions';
import {priceLine} from './Tickets';
import {t} from '../../lib/texts';
import {dayMonth, listOf, shortName} from '../../lib/format';
import {useRouter} from '../../lib/router';
import {BOARD_READERS, boardFor, classById, classesOf, PERSONAL, SCHOOLS, SOFIA_SCHOOLS, studentById, teacherName, type Notice, type SchoolId, GUARDIAN_SCHOOLS} from '../../mock/data';
import {Sheet} from '../../ui/Layers';
import {Icon} from '../../ui/Icon';
import {MenuText} from '../../ui/Fields';
import type {Role} from '../../ui/Screen';
import {useCurrentSchool} from '../../state/school';
import {noticeTitle, noticeVars, showcaseWhen} from './labels';
import {showcaseById} from '../../mock/showcases';
import {roleOf} from '../../ui/Screen';
import {classSlots, SchoolLogo, SchoolChip} from './pieces';
import {payReminders} from '../../mock/pay';
import {Chip} from '../../ui/Display';

/**
 * The notices popup, opened from the bell at the top of every screen: personal notices first
 * (unread marked), then the board: only the posts for the whole school and for the person's classes
 * (a guardian's children's, a teacher's own; directors see all). It says whose board it is: staff see the school they're working
 * in (and post there), a student in two schools sees each school's board under its name. The line
 * about what's posted by itself stays at the bottom, with the post button for staff.
 */
export function NoticesSheet({role, open, onClose, keepNav}: {
    role: Role;
    open: boolean;
    onClose: () => void;
    keepNav?: boolean
}) {
    const router = useRouter();
    const current = useCurrentSchool();
    // A student in many schools can keep to one school's board.
    const [only, setOnly] = useState('all');
    const [limit, setLimit] = useState(10);
    // Opened: its notices are read (they stay marked new while it shows, and the count clears on closing).
    useEffect(() => {
        if (!open || !LIVE.on || role === 'a') return;
        void live.markNoticesRead();
        return () => PERSONAL[role].forEach(item => {
            item.unread = false;
        });
    }, [open, role]);
    if (role === 'a') return null;
    const personal = [...(role === 'd' ? payReminders(current) : []), ...PERSONAL[role].filter(item => role === 's' || role === 'g' || item.school === current)].sort((a, b) => Number(Boolean(b.unread)) - Number(Boolean(a.unread)));
    // Students see all their schools' boards; guardians their children's school; staff the school they're working in.
    const schools: SchoolId[] = role === 's' ? SOFIA_SCHOOLS : role === 'g' ? GUARDIAN_SCHOOLS : [current];
    const canPost = role === 't' || role === 'd';
    const several = schools.length > 1;
    const readers = BOARD_READERS[role] ?? [];
    // A guardian's class posts say which children they're for (a student only sees their own, so needs no mark).
    const mineLabel = (notice: Notice) => {
        if (!notice.classId || role !== 'g') return undefined;
        const who = readers.filter(id => classesOf(id).includes(notice.classId ?? ''));
        if (who.length === 0) return undefined;
        const names = who.map(id => studentById(id).name.split(' ')[0]);
        return names.length > 3 ? t('notices.classOfMore', {names: listOf(names.slice(0, 2)), n: names.length - 2})
            : t('notices.classOf', {names: listOf(names)});
    };

    return (
        <Sheet open={open} onClose={onClose} title={t('notices.title')} tall keepNav={keepNav}
               subtitle={several ? t('notices.schools', {n: schools.length}) : SCHOOLS[schools[0]]?.name ?? ''}
               footer={<>
                   <p className="hint center">{t(canPost ? 'notices.lifeHint' : 'notices.boardHint')}</p>
                   {canPost && (
                       <button type="button" className="btn btn-lg"
                               onClick={() => router.navigate(`/${role}/notices/new`)}>
                           <Icon name="plus"/>{t('notices.postIn', {school: SCHOOLS[current].short})}
                       </button>
                   )}
               </>}>
            {personal.length > 0 && <h3 className="section-title">{t('notices.forYou')}</h3>}
            <ul className="list">
                {personal.map(item => {
                    const content = (
                        <>
                            <span className="grow">
                                <span className={item.unread ? 'strong' : undefined}>{t(item.text, noticeVars(item.vars))}</span>
                                <span className="list-row-sub">{dayMonth(item.date)}</span>
                            </span>
                            {(several || item.unread) && (
                                <span className="stack-sm notice-corner">
                                    {several && <SchoolChip school={item.school}/>}
                                    {item.unread && <Chip tone="outline">{t('notices.new')}</Chip>}
                                </span>
                            )}
                        </>
                    );
                    // A notice about a función opens it.
                    const showcaseId = 'showcaseId' in item ? item.showcaseId : undefined;
                    const to = showcaseId ? (role === 'd' ? `/d/showcases/${showcaseId}` : `/${role}/showcase/${showcaseId}`) : undefined;
                    return (
                        <li key={item.id}>
                            {to
                                ? <button type="button" className="list-row" onClick={() => router.navigate(to)}>{content}<span className="chev"><Icon name="chevron" size={18}/></span></button>
                                : <div className="list-row">{content}</div>}
                        </li>
                    );
                })}
            </ul>
            {schools.length > 2 && (
                <h3 className="section-title heading-pick">
                    {only !== 'all' && <SchoolLogo school={only}/>}
                    {t('notices.boardOfPick')}
                    <MenuText id="notices-school" label={t('notices.whichBoard')} value={only} onChange={setOnly}
                              options={[{value: 'all', label: t('notices.allBoards', {n: schools.length})}, ...schools.map(id => ({value: id, label: SCHOOLS[id].name}))]}/>
                </h3>
            )}
            {schools.filter(school => only === 'all' || school === only).map(school => (
                <section key={school} className="stack">
                    {!(schools.length > 2 && only !== 'all') && <h3 className="section-title heading-pick"><SchoolLogo school={school}/><span className="one-line">{t('notices.boardOf', {school: SCHOOLS[school].name})}</span></h3>}
                    {boardFor(role, school).slice(0, only === 'all' && schools.length > 2 ? 3 : limit).map(notice => (
                        <BoardPost key={notice.id} notice={notice} mine={mineLabel(notice)}/>
                    ))}
                    {!(only === 'all' && schools.length > 2) && boardFor(role, school).length > limit && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit(limit + 10)}>
                            {t('notices.more', {n: Math.min(10, boardFor(role, school).length - limit)})}
                        </button>
                    )}
                    {only === 'all' && schools.length > 2 && boardFor(role, school).length > 3 && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOnly(school)}>
                            {t('notices.seeBoard', {n: boardFor(role, school).length, school: SCHOOLS[school].short})}
                        </button>
                    )}
                </section>
            ))}
        </Sheet>
    );
}

/**
 * One post. A class post shows the class's teacher, days and times under its title, so two classes
 * with the same name can't be mistaken for each other; `mine` marks it as the reader's class.
 */
export function BoardPost({notice, showSchool, mine}: { notice: Notice; showSchool?: boolean; mine?: string }) {
    const router = useRouter();
    const css = notice.kind === 'price' || notice.kind === 'showcase' ? 'card card-important'
        : notice.kind === 'substitute' ? 'card card-substitute'
            : notice.kind === 'vacation' || notice.kind === 'vacation_removed' ? 'card card-vacation' : 'card';
    const chip = {
        price: <Chip tone="important"><Icon name="star" size={12}/>{t('notices.important')}</Chip>,
        substitute: <Chip tone="substitute">{t('chip.substitute')}</Chip>,
        cancelled: <Chip tone="cancelled">{t('chip.cancelled')}</Chip>,
        schedule: <Chip>{t('notices.scheduleChange')}</Chip>,
        ended: <Chip tone="cancelled">{t('notices.ended')}</Chip>,
        teacher: <Chip>{t('notices.teacherChange')}</Chip>,
        vacation: <Chip tone="vacation">{t('chip.vacation')}</Chip>,
        vacation_removed: <Chip tone="vacation">{t('chip.vacationRemoved')}</Chip>,
        showcase: <Chip tone="important"><Icon name="star" size={12}/>{t('showcase.chip')}</Chip>,
        note: <Chip tone="outline">{t('notices.noteBy', {name: notice.author ? shortName(notice.author) : SCHOOLS[notice.school ?? 'colibri']?.short ?? ''})}</Chip>,
    }[notice.kind];
    const item = notice.classId ? classById(notice.classId) : undefined;
    const everyone = !item && (notice.kind === 'note' || notice.kind === 'vacation' || notice.kind === 'vacation_removed' || notice.kind === 'showcase');
    // A pinned presentation: its days and slots as they are now, the director's text, and the way to its slots.
    const showcase = notice.kind === 'showcase' ? showcaseById(notice.vars?.showcaseId ?? '') : undefined;
    const role = roleOf(router.path);
    return (
        <article className={css}>
            <div className="row notice-head">
                <span className="small muted">{dayMonth(notice.date)}</span>
                <span className="wrap">
                    {notice.unread && <Chip tone="outline">{t('notices.new')}</Chip>}
                    {showSchool && <SchoolChip school={notice.school}/>}
                </span>
            </div>
            <span className="strong">{noticeTitle(notice)}</span>
            {item && <span
                className="small muted">{[teacherName(item.teacher), classSlots(item)].filter(Boolean).join(' · ')}</span>}
            {showcase && <span className="small">{showcaseWhen(showcase)}</span>}
            {showcase && priceLine(showcase) && <span className="small strong">{priceLine(showcase)}</span>}
            <p className="small">{notice.text ? t(notice.text, noticeVars(notice.vars)) : notice.body}</p>
            {showcase && (
                <button type="button" className="btn btn-secondary btn-sm self-start"
                        onClick={() => router.navigate(role === 'd' ? `/d/showcases/${showcase.id}` : `/${role}/showcase/${showcase.id}`)}>
                    {t('showcase.see')}
                </button>
            )}
            <span className="wrap">
                {mine && <Chip tone="confirmed">{mine}</Chip>}
                {everyone && <Chip>{t('post.everyone')}</Chip>}
                {chip}
            </span>
        </article>
    );
}
