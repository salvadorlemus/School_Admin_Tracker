import {useEffect, useRef, useState} from 'react';
import {t} from '../../lib/texts';
import {dayMonth, dayShort, money, personName, time} from '../../lib/format';
import {useRouter} from '../../lib/router';
import {supabase} from '../../lib/supabase';
import {
    classById,
    ENROLLMENTS,
    GUARDIAN_KIDS,
    HISTORY,
    ME,
    PACKAGES,
    PRICES,
    PROOFS,
    schoolOfClass,
    SESSIONS,
    studentById,
    studentsOf,
    TODAY,
    type SchoolId,
    type Session,
    hasClasses,
} from '../../mock/data';
import {LIVE, LIVE_FEES} from '../../live/state';
import {loadLive} from '../../live/load';
import {Carousel, Empty, TextField, useQueryIndex} from '../../ui/Fields';
import {Icon} from '../../ui/Icon';
import {useSheetRoute} from '../../ui/Layers';
import {Screen} from '../../ui/Screen';
import {SchoolChip, SessionBody, SessionCard} from '../shared/pieces';
import {ClassSheet} from './ClassSheet';
import type {Plan} from './Student';

/**
 * The student's and guardian's screens on the real data: what each one shows comes from the
 * person's records (their enrollments, package, attendance, payments), never from the sample people.
 */

// ---- Their classes and sessions ----

/**
 * The classes a student usually comes to: the ones they're enrolled in, and, with a package (which
 * covers many classes), the ones they came to in the last four weeks.
 */
export function usualClasses(student: string): string[] {
    const enrolled = ENROLLMENTS.filter(e => e.student === student && e.classId).map(e => e.classId ?? '');
    const since = addDays(TODAY, -28);
    const came = SESSIONS.filter(s => s.date >= since && s.date <= TODAY && (HISTORY.attended.get(s.id) ?? []).some(a => a.student === student))
        .map(s => s.classId);
    return [...new Set([...enrolled, ...came])];
}

function addDays(iso: string, days: number): string {
    const date = new Date(`${iso}T12:00:00`);
    date.setDate(date.getDate() + days);
    return date.toISOString().slice(0, 10);
}

const sessionsFor = (student: string) => {
    const classes = new Set(usualClasses(student));
    // An enrollment counts from the session they chose to start on, not the class's first.
    const starts = new Map<string, string>();
    for (const e of ENROLLMENTS) if (e.student === student && e.classId && (!starts.has(e.classId) || e.from < (starts.get(e.classId) ?? ''))) starts.set(e.classId, e.from);
    return SESSIONS.filter(s => classes.has(s.classId) && s.status === 'scheduled' && s.date >= TODAY && s.date >= (starts.get(s.classId) ?? '') && hasClasses(s));
};

const schoolOf = (session: Session): SchoolId => schoolOfClass(classById(session.classId));

/** A fee owed with no screenshot sent for it yet (one sent waits for the director, rejected asks again). */
export const sendFee = (plan: Plan) => Boolean(plan.owed) && (!plan.state || plan.state === 'rejected');

// ---- What they pay for ----

/** Each student the screens are for: the signed-in student, or the guardian's children. */
const scope = (guardian: boolean) => guardian ? GUARDIAN_KIDS.map(kid => kid.id) : [ME.student];

/** The day a month's plans are due: the 15th, or the 30th (February: its last day). */
function dueDay(month: string, paymentDay: number): string {
    if (paymentDay === 15) return `${month}-15`;
    const last = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    return `${month}-${String(Math.min(30, last)).padStart(2, '0')}`;
}

export function livePlans(guardian: boolean): Plan[] {
    const month = TODAY.slice(0, 7);
    const plans: Plan[] = [];
    for (const id of scope(guardian)) {
        const student = studentById(id);
        const who = guardian ? `${student.name.split(' ')[0]} · ` : '';
        // Each school has its own payment day, and its own screenshots (two schools can name a class the same).
        const payDayAt = (school: string) => (studentsOf(school).find(row => row.id === id) ?? student).paymentDay;
        const latest = (covers: string, school: string) => PROOFS.filter(p => p.student === id && p.covers === covers && p.school === school)
            .sort((a, b) => (b.sent + b.sentAt).localeCompare(a.sent + a.sentAt))[0]?.state;
        for (const enrollment of ENROLLMENTS.filter(e => e.student === id)) {
            if (enrollment.packageId) {
                const pack = PACKAGES.find(p => p.id === enrollment.packageId);
                const label = PRICES.find(p => p.id === enrollment.packageId)?.label ?? '';
                const covers = `${enrollment.packageId} · ${month}`;
                const week = SESSIONS.filter(s => s.date >= addDays(TODAY, -((new Date(`${TODAY}T12:00:00`).getDay() + 6) % 7)) && s.date <= TODAY
                    && (HISTORY.attended.get(s.id) ?? []).some(a => a.student === id)).length;
                plans.push({
                    key: `p:${enrollment.id}`,
                    kind: 'package',
                    title: `${who}${label}`,
                    school: pack?.school ?? student.school ?? '',
                    amount: pack?.price ?? 0,
                    due: t('payments.dueOn', {when: dayMonth(dueDay(month, payDayAt(pack?.school ?? student.school ?? '')))}),
                    used: pack ? t('payments.week', {used: week, of: pack.perWeek}) : undefined,
                    progress: pack ? Math.min(100, Math.round(week / pack.perWeek * 100)) : undefined,
                    state: latest(covers, pack?.school ?? student.school ?? ''),
                    proofs: proof => proof.student === id && proof.covers.startsWith(`${enrollment.packageId} ·`),
                    ref: {student: id, packageId: enrollment.id, month: `${month}-01`},
                });
            } else if (enrollment.how === 'monthly' && enrollment.classId) {
                const item = classById(enrollment.classId);
                const covers = `${item.name} · ${month}`;
                const used = SESSIONS.filter(s => s.classId === item.id && s.date.startsWith(month) && (HISTORY.attended.get(s.id) ?? []).some(a => a.student === id)).length;
                plans.push({
                    key: `m:${enrollment.id}`,
                    kind: 'monthly',
                    title: `${who}${item.name} · ${t('payments.monthlyPlan')}`,
                    school: schoolOfClass(item),
                    amount: item.monthly?.price ?? 0,
                    due: t('payments.dueOn', {when: dayMonth(dueDay(month, payDayAt(schoolOfClass(item))))}),
                    used: item.monthly ? t('payments.monthly', {used, of: item.monthly.sessions}) : undefined,
                    progress: item.monthly ? Math.min(100, Math.round(used / item.monthly.sessions * 100)) : undefined,
                    state: latest(covers, schoolOfClass(item)),
                    proofs: proof => proof.student === id && proof.school === schoolOfClass(item) && proof.covers.startsWith(`${item.name} ·`),
                    ref: {student: id, enrollmentId: enrollment.id, month: `${month}-01`},
                });
            }
        }
        // Classes paid per visit (cash, TotalPass, Wellhub): each one of the last two weeks still without a screenshot.
        for (const session of SESSIONS.filter(s => s.date >= addDays(TODAY, -14) && s.date <= TODAY && (HISTORY.attended.get(s.id) ?? [])
            .some(a => a.student === id && (a.as === 'visit' || a.as === 'pass' || a.as === 'trial')))) {
            const item = classById(session.classId);
            const covers = `${item.name} · ${session.date}`;
            const state = latest(covers, schoolOfClass(item));
            if (state && state !== 'rejected') continue;
            const trial = (HISTORY.attended.get(session.id) ?? []).find(a => a.student === id)?.as === 'trial';
            plans.push({
                key: `v:${session.id}:${id}`,
                kind: trial ? 'trial' : 'visit',
                title: `${who}${trial ? t('payments.trialOf', {name: item.name}) : item.name} · ${dayShort(session.date)}`,
                school: schoolOf(session),
                amount: PRICES.find(p => p.kind === (trial ? 'trial' : 'visit') && p.school === schoolOf(session))?.amount ?? 0,
                due: `${dayShort(session.date)} ${time(session.start)}`,
                state,
                proofs: proof => proof.student === id && proof.covers === covers,
                ref: {student: id, sessionId: session.id},
            });
        }
        for (const fee of LIVE_FEES.filter(f => f.student === id)) {
            plans.push({
                key: `f:${fee.id}`,
                kind: 'fee',
                title: `${who}${t('payments.fee')}`,
                school: fee.school,
                amount: fee.amount,
                due: t('payments.feeDue'),
                owed: true,
                // That fee's own screenshots: never another school's, nor an earlier fee's.
                state: PROOFS.filter(p => p.feeId === fee.id).sort((a, b) => (b.sent + b.sentAt).localeCompare(a.sent + a.sentAt))[0]?.state,
                proofs: proof => proof.feeId === fee.id,
                ref: {student: id, feeId: fee.id},
            });
        }
    }
    return plans;
}

// ---- Upload: the photo, compressed on the phone, then the screenshot's row and its file ----

/** A photo made smaller on the phone (JPEG, at most 1600 px on its longest side). */
async function compress(file: File): Promise<Blob> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('photo')), 'image/jpeg', 0.8));
}

/** Sends a screenshot: returns an error message, or null once it's saved and the data reloaded. */
export async function uploadProof(plan: Plan, method: string, file: File): Promise<string | null> {
    const ref = plan.ref;
    if (!ref) return 'plan';
    const id = crypto.randomUUID();
    const path = `${plan.school}/proofs/${ref.student}/${id}.jpg`;
    const covers = plan.kind === 'tickets' ? 'tickets' : plan.kind === 'fee' ? 'fee' : plan.kind === 'visit' || plan.kind === 'trial' ? 'visit' : 'month';
    // The image first, then the row (the database refuses a screenshot whose image isn't there).
    const photo = await compress(file).catch(() => file);
    const {error: fileError} = await supabase.storage.from('lyra').upload(path, photo, {
        contentType: 'image/jpeg',
        upsert: false
    });
    if (fileError) return fileError.message;
    const {error} = await supabase.from('payment_proof').insert({
        id, school_id: plan.school, student_id: ref.student, method, covers, amount: plan.amount, file_path: path,
        session_id: ref.sessionId ?? null, enrollment_id: ref.enrollmentId ?? null, package_id: ref.packageId ?? null,
        month: ref.month ?? null, fee_id: ref.feeId ?? null, ticket_order_id: ref.ticketOrderId ?? null,
    });
    await loadLive();
    return error ? error.message : null;
}

// ---- Home ----

export function LiveStudentHome() {
    const router = useRouter();
    const ahead = sessionsFor(ME.student);
    const today = ahead.filter(s => s.date === TODAY);
    const upcoming = ahead.filter(s => s.date > TODAY).slice(0, 8);
    const [picked, setPicked] = useQueryIndex('pick', upcoming.length);
    const classSheet = useSheetRoute('class');
    // Something to do about a payment: a fee owed, a rejected screenshot, or a plan due within five days with nothing sent.
    const due = livePlans(false).find(plan => sendFee(plan) || plan.state === 'rejected' || (plan.kind !== 'visit' && plan.kind !== 'trial' && !plan.state));
    return (
        <>
            {due && (
                <button type="button" className="card card-accent"
                        onClick={() => router.navigate(`/s/upload?plan=${encodeURIComponent(due.key)}`)}>
                    <span className="row"><span className="strong">{due.title}</span><SchoolChip school={due.school}/></span>
                    {/* A rejected screenshot says so, with the director's reason: the next one fixes it. */}
                    <span className="small">{due.state === 'rejected'
                        ? t('home.rejectedBody', {reason: PROOFS.filter(due.proofs).sort((x, y) => (y.sent + y.sentAt).localeCompare(x.sent + x.sentAt))[0]?.reason ?? ''})
                        : t('home.dueBody', {when: due.due, amount: money(due.amount)})}</span>
                </button>
            )}
            <h2 className="section-title">{t('home.today')}</h2>
            {today.length ? today.map(session => <SessionCard key={session.id} session={session}
                                                              school={schoolOf(session)}/>)
                : <Empty>{t('home.nothingToday')}</Empty>}
            {upcoming.length > 0 && (
                <div className="stack">
                    <h2 className="section-title">{t('home.upcoming')}</h2>
                    <Carousel label={t('home.upcoming')} items={upcoming} selected={picked} onSelect={setPicked}
                              keyOf={s => s.id}
                              render={session => <SessionBody session={session} showDate school={schoolOf(session)}/>}
                              onOpen={index => classSheet.show(upcoming[index].classId)}
                              openOnTap/>
                </div>
            )}
            <ClassSheet id={classSheet.item} student={ME.student} open={classSheet.open} onClose={classSheet.close}/>
        </>
    );
}

export function LiveGuardianHome() {
    const router = useRouter();
    const [picked, setPicked] = useQueryIndex('pick', GUARDIAN_KIDS.length);
    const kid = GUARDIAN_KIDS[picked];
    const classSheet = useSheetRoute('class');
    if (!kid) return <Empty>{t('home.noKids')}</Empty>;
    const first = kid.name.split(' ')[0];
    const ahead = sessionsFor(kid.id);
    const upcoming = ahead.filter(s => s.date > TODAY).slice(0, 6);
    const due = livePlans(true).find(plan => plan.ref?.student === kid.id && (sendFee(plan) || plan.state === 'rejected'));
    return (
        <>
            <h2 className="section-title">{t('home.yourKids')}</h2>
            <Carousel label={t('home.yourKids')} items={GUARDIAN_KIDS} selected={picked} onSelect={setPicked}
                      keyOf={item => item.id}
                      render={item => {
                          const student = studentById(item.id);
                          return (
                              <span className="row-start">
                                  <span
                                      className="avatar">{student.name.split(' ').slice(0, 2).map(p => p[0]).join('')}</span>
                                  <span className="grow">
                                      <span className="big">{personName(student.name)}</span>
                                      <span className="small muted">{t('card.age', {age: student.age})}</span>
                                  </span>
                              </span>
                          );
                      }}/>
            {due && (
                <button type="button" className="card card-accent"
                        onClick={() => router.navigate(`/g/upload?plan=${encodeURIComponent(due.key)}`)}>
                    <span className="row"><span className="strong">{due.title}</span></span>
                    <span
                        className="small">{t(due.owed ? 'home.kidOwes' : 'home.kidRejected', {amount: money(due.amount)})}</span>
                </button>
            )}
            <h2 className="section-title">{t('home.todayFor', {name: first})}</h2>
            {ahead.filter(s => s.date === TODAY).map(session => <SessionCard key={session.id} session={session}
                                                                             school={schoolOf(session)}/>)}
            {!ahead.some(s => s.date === TODAY) && <Empty>{t('home.nothingTodayKid', {name: first})}</Empty>}
            {upcoming.length > 0 && (
                <>
                    <h2 className="section-title">{t('home.upcomingFor', {name: first})}</h2>
                    {upcoming.map(session => <SessionCard key={session.id} session={session} showDate
                                                          school={schoolOf(session)}
                                                          onClick={() => classSheet.show(session.classId)}/>)}
                </>
            )}
            <ClassSheet id={classSheet.item} student={kid.id} open={classSheet.open} onClose={classSheet.close}/>
        </>
    );
}

// ---- Check in: scanning the teacher's QR in the app, the link it opens, or the code under it ----

type Outcome = { status: string; results?: { person_id: string; result: string }[]; session_id?: string };

/** The browser's own QR reader (BarcodeDetector: Chrome on Android; Safari doesn't have it). */
interface QrReader {
    detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

const QrReaderApi = (globalThis as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => QrReader }).BarcodeDetector;

/** The code in what a QR holds: Lyra's check-in link (`…#/checkin?code=…`), or the code alone. */
export function codeFromQr(text: string): string {
    const linked = /[?&]code=([0-9a-fA-F]{6,12})\b/.exec(text);
    if (linked) return linked[1];
    return /^[0-9a-fA-F]{6,12}$/.test(text.trim()) ? text.trim() : '';
}

/**
 * The back camera, read a few times a second until it sees a QR it knows (a check-in's, or with `read`
 * another kind, a ticket's); `onUnavailable` when it can't.
 */
export function QrCamera({onCode, onUnavailable, read = codeFromQr, aim}: {
    onCode: (code: string) => void;
    onUnavailable: () => void;
    read?: (text: string) => string;
    aim?: string;
}) {
    const video = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        if (!QrReaderApi || !navigator.mediaDevices?.getUserMedia) {
            onUnavailable();
            return;
        }
        const reader = new QrReaderApi({formats: ['qr_code']});
        let stream: MediaStream | null = null;
        let timer = 0;
        let stopped = false;
        const look = async () => {
            const view = video.current;
            if (stopped || !view) return;
            try {
                if (view.readyState >= 2) {
                    const found = (await reader.detect(view)).map(item => read(item.rawValue)).find(Boolean);
                    if (found) {
                        onCode(found);
                        return;
                    }
                }
            } catch {
                // A frame it couldn't read: the next one is tried.
            }
            timer = window.setTimeout(() => void look(), 250);
        };
        navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false}).then(media => {
            if (stopped) return media.getTracks().forEach(track => track.stop());
            stream = media;
            if (video.current) {
                video.current.srcObject = media;
                void video.current.play();
            }
            void look();
        }).catch(() => onUnavailable());
        return () => {
            stopped = true;
            window.clearTimeout(timer);
            stream?.getTracks().forEach(track => track.stop());
        };
    }, []);
    return (
        <div className="camera fill" aria-label={t('checkin.camera')} role="img">
            <video ref={video} className="camera-video" muted playsInline/>
            <div className="camera-frame"/>
            <p>{aim ?? t('checkin.aim')}</p>
        </div>
    );
}

export function LiveCheckIn() {
    const router = useRouter();
    const base = router.path.startsWith('/g') ? '/g' : '/s';
    const kids = router.query.get('kids');
    // Opened from the QR's link (the phone's own camera app): the code is already there.
    const linked = codeFromQr(`?code=${router.query.get('code') ?? ''}`);
    const [code, setCode] = useState('');
    const [typing, setTyping] = useState(false);
    const [noCamera, setNoCamera] = useState(false);
    const [busy, setBusy] = useState(false);
    const send = async (value: string, fromLink: boolean) => {
        setBusy(true);
        const {data, error} = await supabase.rpc('check_in', {
            code: value.trim().toUpperCase(),
            students: kids ? kids.split(',') : []
        });
        setBusy(false);
        const outcome = (error ? {status: 'error'} : data) as Outcome;
        await loadLive().catch(() => undefined);
        const result = `${base}/checkin/result?o=${encodeURIComponent(JSON.stringify(outcome))}`;
        // From the link, the result takes its place, so back never sends the same code again; from the camera, back scans again.
        if (fromLink) router.replace(result);
        else router.navigate(result);
    };
    useEffect(() => {
        if (linked) void send(linked, true);
    }, []);
    const camera = !typing && !noCamera;
    return (
        <Screen title={t('checkin.title')} back={`${base}/home`} nav={false}
                footer={busy || linked ? undefined : camera
                    ? <button type="button" className="btn btn-secondary btn-lg" onClick={() => setTyping(true)}>
                        <Icon name="edit"/>{t('checkin.typeCode')}</button>
                    : <>
                        <button type="button" className="btn btn-lg" disabled={code.trim().length < 6}
                                onClick={() => void send(code, false)}>
                            <Icon name="check"/>{t('checkin.send')}</button>
                        {!noCamera && <button type="button" className="btn btn-secondary"
                                              onClick={() => setTyping(false)}>{t('checkin.useCamera')}</button>}
                    </>}>
            {busy || linked ? <p className="big center">{t('checkin.sending')}</p>
                : camera ? <QrCamera onCode={found => void send(found, false)} onUnavailable={() => setNoCamera(true)}/>
                    : <>
                        <p>{t(noCamera ? 'checkin.noCamera' : 'checkin.codeBody')}</p>
                        <TextField id="checkin-code" label={t('checkin.codeLabel')} value={code} autoComplete="off"
                                   autoCapitalize="characters" spellCheck={false}
                                   inputMode="text" maxLength={12}
                                   onChange={event => setCode(event.target.value.replace(/[^0-9a-fA-F]/g, ''))}
                                   hint={t('checkin.codeHint')}/>
                    </>}
        </Screen>
    );
}

export function LiveCheckInResult() {
    const router = useRouter();
    const base = router.path.startsWith('/g') ? '/g' : '/s';
    let outcome: Outcome = {status: 'error'};
    try {
        outcome = JSON.parse(router.query.get('o') ?? '{}') as Outcome;
    } catch {
        // A broken link: shown as an error.
    }
    const session = SESSIONS.find(s => s.id === outcome.session_id);
    const name = session ? classById(session.classId).name : '';
    const results = outcome.results ?? [];
    const okCount = results.filter(r => r.result === 'ok' || r.result === 'already' || r.result === 'guest').length;
    const ok = outcome.status === 'ok' && okCount > 0;
    const reason = (key: string) => t(({
        code: 'checkin.expired',
        too_early: 'checkin.earlyLive',
        too_late: 'checkin.lateLive',
        no_classes: 'checkin.noClasses',
        error: 'join.error',
        not_enrolled: 'checkin.notEnrolled',
        terms_pending: 'checkin.termsLive',
        not_yours: 'checkin.notYours',
        already: 'checkin.already',
    } as Record<string, Parameters<typeof t>[0]>)[key] ?? 'join.error');
    return (
        <Screen title={ok ? t('checkin.okTitle') : t('checkin.failTitle')} nav={false} back={`${base}/home`}
                footer={<>
                    {(outcome.status === 'code' || outcome.status === 'too_early') &&
                        <button type="button" className="btn btn-lg"
                                onClick={() => router.back(`${base}/checkin`)}>{t('checkin.again')}</button>}
                    <button type="button" className={ok ? 'btn btn-lg' : 'btn btn-secondary btn-lg'}
                            onClick={() => router.navigate(`${base}/home`)}>{t('checkin.toHome')}</button>
                </>}>
            <div className="done">
                <span className={ok ? 'avatar avatar-lg avatar-ok' : 'avatar avatar-lg avatar-error'}><Icon
                    name={ok ? 'check' : 'alert'} size={40}/></span>
                {ok && <p className="huge">{t('checkin.ok')}</p>}
                {name && <p className="big">{name}</p>}
                {outcome.status !== 'ok' && <p className="big">{reason(outcome.status)}</p>}
                {results.map(r => (
                    <p key={r.person_id} className={r.result === 'ok' || r.result === 'guest' ? 'muted' : 'big'}>
                        {studentById(r.person_id).id === r.person_id ? `${personName(studentById(r.person_id).name)}: ` : ''}
                        {r.result === 'ok' || r.result === 'guest' ? t('checkin.okShort') : reason(r.result)}
                    </p>
                ))}
            </div>
        </Screen>
    );
}


// ---- Joining: a class, a package, free hours or a trial (the database checks places, clashes and prices) ----

export async function liveJoin(request: {
    student: string;
    classId?: string;
    packageId?: string;
    how?: string;
    sessionId?: string;
    kind: 'enroll' | 'package' | 'trial' | 'free';
}): Promise<string | null> {
    const session = SESSIONS.find(s => s.id === request.sessionId);
    const school = request.packageId ? PACKAGES.find(p => p.id === request.packageId)?.school ?? '' : schoolOfClass(classById(request.classId ?? session?.classId ?? ''));
    const result = request.kind === 'package'
        ? await supabase.from('student_package').insert({school_id: school, student_id: request.student, offer_id: request.packageId, starts_on: TODAY})
        : request.kind === 'enroll'
            ? await supabase.from('enrollment').insert({school_id: school, student_id: request.student, class_id: request.classId, how: request.how, starts_on: session?.date ?? TODAY})
            : await supabase.from('booking').insert({school_id: school, student_id: request.student, session_id: request.sessionId, kind: request.kind === 'trial' ? 'trial' : 'free'});
    await loadLive().catch(() => undefined);
    return result.error ? result.error.message : null;
}

/** Where the QR's link lands: a guardian picks which children are there; a student checks in with the code already filled. */
export function CheckInLink() {
    const router = useRouter();
    const code = router.query.get('code') ?? '';
    useEffect(() => {
        // Signed out: the sign-in comes first, then back here.
        if (!LIVE.on) router.replace(`/?next=${encodeURIComponent(`/checkin?code=${code}`)}`);
        else if (GUARDIAN_KIDS.length && !ME.student) router.replace(`/g/home?sheet=who&code=${encodeURIComponent(code)}`);
        else router.replace(`/s/checkin?code=${encodeURIComponent(code)}`);
    }, []);
    return null;
}

/** A child's class today, for the guardian's "who's here" popup (empty when none). */
export function todayLine(student: string): string {
    const classes = usualClasses(student);
    const session = SESSIONS.find(x => x.date === TODAY && x.status !== 'cancelled' && classes.includes(x.classId));
    return session ? `${classById(session.classId).name} · ${time(session.start)}` : '';
}
