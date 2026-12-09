import {Check} from '../../ui/Fields';
import {compressPhoto, familyPhotoPath, saveCardPhoto, uploadFile} from '../../live/files';
import {useEffect, useRef, useState} from 'react';
import {t} from '../../lib/texts';
import {useRouter} from '../../lib/router';
import {supabase} from '../../lib/supabase';
import {GUARDIAN_KIDS, ME, SCHOOLS} from '../../mock/data';
import {LIVE} from '../../live/state';
import {homePath, PENDING, refreshSession, signOut} from '../../live/session';
import {BareScreen} from '../../ui/Screen';
import {Icon} from '../../ui/Icon';
import {useToast} from '../../ui/Layers';
import {PeopleEditor, useCardForm, type CardValues, type Person} from '../shared/CardForm';
import {Progress} from '../../ui/Display';
import {listOf} from '../../lib/format';
import {drawPdf} from '../../lib/pdf';

/**
 * Registration on the real data (rule 14): an invited adult student fills in their card, then reads
 * and accepts the school's terms; a guardian enters their family's people once, each child's card,
 * then accepts once for all of them. The database turns the memberships active when it's done.
 */

interface Pending {
    school: string;
    /** The students this registration is for: the person themselves, or the guardian's children there. */
    students: { id: string; name: string }[];
    guardian: boolean;
    /** Already saved, when they come back to finish: the family list (guardians), and whose cards. */
    familyDone: boolean;
    cardsDone: string[];
    /** Only the school's new terms, for someone registered already. */
    renewal?: boolean;
    /** Done on their side: a minor with their own account waiting for their guardian's consent. */
    waiting?: { guardian: string; method: 'email' | 'paper' };
}

/** What's still to register: the first invited membership (a student's or a guardian's). */
async function pending(): Promise<Pending | null> {
    const {data} = await supabase.from('membership').select('school_id, role, status, person_id').eq('person_id', LIVE.person).eq('status', 'invited');
    const rows = (data ?? []) as { school_id: string; role: string }[];
    const own = rows.find(m => m.role === 'student');
    if (own) {
        const todo = await withProgress({school: own.school_id, students: [{id: LIVE.person, name: ME.fullName}], guardian: false, familyDone: true, cardsDone: []});
        // Their card and the terms are done: what's left is their guardian's consent.
        const waiting = PENDING.consent?.school === own.school_id ? PENDING.consent : null;
        return waiting && todo.cardsDone.includes(LIVE.person) && await acceptedLatest(own.school_id) ? {...todo, waiting} : todo;
    }
    const guardian = rows.find(m => m.role === 'guardian');
    // Registered already, with a school's new terms to accept: straight to the reader.
    if (!guardian) {
        if (PENDING.terms) return {...PENDING.terms, guardian: false, familyDone: true, cardsDone: PENDING.terms.students.map(s => s.id), renewal: true};
        // Accepted, and their guardian's consent for the new terms still to come.
        return PENDING.consent ? {school: PENDING.consent.school, students: [{id: LIVE.person, name: ME.fullName}], guardian: false, familyDone: true,
            cardsDone: [LIVE.person], renewal: true, waiting: PENDING.consent} : null;
    }
    const {data: links} = await supabase.from('guardian_link').select('student_id').eq('school_id', guardian.school_id).eq('guardian_id', LIVE.person);
    const ids = ((links ?? []) as { student_id: string }[]).map(l => l.student_id);
    const {data: people} = ids.length ? await supabase.from('person').select('id, full_name').in('id', ids) : {data: []};
    return withProgress({school: guardian.school_id, guardian: true, familyDone: false, cardsDone: [],
        students: ((people ?? []) as { id: string; full_name: string }[]).map(p => ({id: p.id, name: p.full_name}))});
}

/** Whether the person accepted their school's latest terms themselves. */
async function acceptedLatest(school: string): Promise<boolean> {
    const {data: terms} = await supabase.from('terms').select('id').eq('school_id', school).order('version', {ascending: false}).limit(1).maybeSingle();
    const latest = (terms as { id: string } | null)?.id;
    if (!latest) return true;
    const {count} = await supabase.from('terms_acceptance').select('id', {count: 'exact', head: true}).eq('terms_id', latest).eq('student_id', LIVE.person);
    return Boolean(count);
}

/** What's already saved from an earlier visit. */
async function withProgress(todo: Pending): Promise<Pending> {
    const ids = todo.students.map(s => s.id);
    const [{data: cards}, {data: family}] = await Promise.all([
        supabase.from('student_card').select('student_id').eq('school_id', todo.school).in('student_id', ids),
        todo.guardian ? supabase.from('family_person').select('id').eq('school_id', todo.school).eq('guardian_id', LIVE.person).limit(1) : Promise.resolve({data: []}),
    ]);
    return {...todo, cardsDone: ((cards ?? []) as { student_id: string }[]).map(c => c.student_id), familyDone: !todo.guardian || (family ?? []).length > 0};
}

/** The first step still to do. */
function firstStep(todo: Pending): Step {
    if (!todo.familyDone) return {kind: 'family'};
    const index = todo.students.findIndex(s => !todo.cardsDone.includes(s.id));
    return index >= 0 ? {kind: 'card', index} : {kind: 'terms'};
}

type Step = { kind: 'family' } | { kind: 'card'; index: number } | { kind: 'terms' };

export function LiveRegister() {
    const router = useRouter();
    const toast = useToast();
    const [todo, setTodo] = useState<Pending | null | undefined>(undefined);
    const [step, setStep] = useState<Step>({kind: 'card', index: 0});
    const [people, setPeople] = useState<Person[]>([]);
    const [busy, setBusy] = useState(false);
    const [consent, setConsent] = useState(false);

    useEffect(() => {
        void pending().then(found => {
            setTodo(found);
            if (found) setStep(firstStep(found));
        });
    }, []);

    const fail = (message: string) => {
        setBusy(false);
        toast(t('register.failed'));
        console.error('registration:', message);
    };

    /** A card: the student's own, with their emergency contacts (adults); the phone is the person's own. */
    const saveCard = async (student: string, values: CardValues): Promise<boolean> => {
        if (!todo) return false;
        setBusy(true);
        const {data, error} = await supabase.from('student_card').insert({
            school_id: todo.school,
            student_id: student,
            full_name: values.name.trim(),
            birth_date: values.birth || null,
            health_notes: values.health.trim() || null,
        }).select('id').single();
        if (error) {
            fail(error.message);
            return false;
        }
        if (!todo.guardian) {
            const contacts = people.filter(p => p.emergency && p.phone).map(p => ({
                card_id: (data as { id: string }).id,
                name: p.name,
                relation: p.relation,
                phone: p.phone
            }));
            if (contacts.length) {
                const {error: contactError} = await supabase.from('emergency_contact').insert(contacts);
                if (contactError) {
                    fail(contactError.message);
                    return false;
                }
            }
            if (values.phone.trim()) await supabase.from('person').update({phone: values.phone.trim()}).eq('id', LIVE.person);
        }
        // The photo is optional: a card saved without it can get one later from the card.
        if (values.photo) await saveCardPhoto(todo.school, student, values.photo);
        setBusy(false);
        return true;
    };

    /** The guardian's people, once for all their children there. Someone who picks up needs a photo: added later from the card. */
    const saveFamily = async (): Promise<boolean> => {
        if (!todo) return false;
        setBusy(true);
        for (const person of people) {
            // A pickup person needs their photo and the guardian's consent to share it (asked on the form).
            const photo = person.file ? familyPhotoPath(todo.school) : null;
            const {data, error} = await supabase.from('family_person').insert({
                school_id: todo.school,
                guardian_id: LIVE.person,
                name: person.name,
                relation: person.relation,
                phone: person.phone || null,
                photo_path: photo,
                is_emergency: person.emergency,
                can_pick_up: Boolean(photo) && person.pickup,
                consent_at: photo && person.pickup ? new Date().toISOString() : null,
            }).select('id').single();
            if (photo && person.file && !error) await uploadFile(photo, await compressPhoto(person.file));
            if (error) {
                fail(error.message);
                return false;
            }
            const kids = person.kids.length ? person.kids : todo.students.map(s => s.id);
            await supabase.from('family_person_child').insert(kids.map(kid => ({
                family_person_id: (data as {
                    id: string
                }).id, student_id: kid
            })));
        }
        setBusy(false);
        return true;
    };

    if (todo === undefined) return <BareScreen><p className="muted">{t('join.loading')}</p></BareScreen>;
    if (todo === null) {
        router.replace(homePath());
        return null;
    }
    const school = SCHOOLS[todo.school]?.name ?? '';
    if (todo.waiting) return <WaitingConsentScreen school={school} waiting={todo.waiting}/>;
    const total = todo.guardian ? todo.students.length + 2 : 2;
    const at = step.kind === 'family' ? 1 : step.kind === 'card' ? (todo.guardian ? step.index + 2 : 1) : total;

    if (step.kind === 'family') {
        // Pickup people need a photo, and the guardian's consent to share it (rule 18).
        const pickup = people.some(p => p.pickup);
        const ready = people.some(p => p.emergency && p.phone) && people.every(p => !p.pickup || p.file) && (!pickup || consent);
        return (
            <BareScreen footer={<>
                {!ready && <p className="hint center">{t(people.some(p => p.pickup && !p.file) ? 'register.needPhoto' : pickup && !consent ? 'register.needConsent' : 'register.needContact')}</p>}
                <button type="button" className="btn btn-lg" disabled={!ready || busy} onClick={async () => {
                    if (await saveFamily()) setStep({kind: 'card', index: 0});
                }}>{t('common.continue')}</button>
            </>}>
                <p className="small muted">{t('invite.step', {at, of: total})} · {school}</p>
                <h1 className="huge">{t('register.familyTitle')}</h1>
                <p className="muted">{t('register.familyBody')}</p>
                <PeopleEditor people={people} setPeople={setPeople} minor kids={todo.students} mode="register"/>
                {pickup && <Check id="family-consent" label={t('form.pickupConsent')} checked={consent} onChange={setConsent}/>}
            </BareScreen>
        );
    }

    if (step.kind === 'card') {
        const student = todo.students[step.index];
        return <CardStep key={student.id}
                         title={todo.guardian ? t('register.childCard', {name: student.name.split(' ')[0]}) : t('invite.cardTitle')}
                         step={t('invite.step', {at, of: total})} school={school} defaultName={student.name}
                         minor={todo.guardian}
                         people={people} setPeople={setPeople} busy={busy}
                         onSave={async values => {
                             if (!(await saveCard(student.id, values))) return;
                             const next = todo.students.findIndex((other, i) => i > step.index && !todo.cardsDone.includes(other.id));
                             setStep(next >= 0 ? {kind: 'card', index: next} : {kind: 'terms'});
                         }}/>;
    }

    return <TermsStep school={todo.school} schoolName={school} step={todo.renewal ? undefined : t('invite.step', {at, of: total})}
                      names={todo.guardian || todo.students.some(s => s.id !== LIVE.person) ? todo.students.map(s => s.name) : []}
                      renewal={todo.renewal}
                      declaration={todo.renewal ? undefined : t(todo.students.length > 1 || todo.guardian ? 'terms.declaresCards' : 'terms.declares')}
                      onAccept={async termsId => {
                          setBusy(true);
                          // Registering, accepting is also the card's declaration: the database stamps who and when.
                          if (!todo.renewal) {
                              const {error: declareError} = await supabase.from('student_card').update({declared_at: new Date().toISOString()})
                                  .eq('school_id', todo.school).in('student_id', todo.students.map(s => s.id)).is('declared_at', null);
                              if (declareError) return fail(declareError.message);
                          }
                          const {error} = await supabase.from('terms_acceptance').insert(todo.students.map(s => ({
                              school_id: todo.school,
                              terms_id: termsId,
                              student_id: s.id
                          })));
                          if (error) return fail(error.message);
                          await refreshSession();
                          setBusy(false);
                          // New terms accepted: on to the app (or the next school's new terms); a minor with their
                          // own account waits here for their guardian's consent first. A new registration goes
                          // straight to choosing classes at that school.
                          if (PENDING.consent) return setTodo(await pending());
                          if (todo.renewal) return router.replace(homePath());
                          toast(t('register.joined', {school}));
                          // Registered by another school too: that one's card and terms come next, before the app.
                          const next = await pending();
                          if (next && next.school !== todo.school && !next.renewal) {
                              setPeople([]);
                              setConsent(false);
                              setTodo(next);
                              return setStep(firstStep(next));
                          }
                          router.replace(`/${todo.guardian ? 'g' : 's'}/classes?school=${todo.school}`);
                      }}/>;
}

function CardStep({title, step, school, defaultName, minor, people, setPeople, onSave, busy}: {
    title: string;
    step: string;
    school: string;
    defaultName: string;
    minor: boolean;
    people: Person[];
    setPeople: (update: (list: Person[]) => Person[]) => void;
    onSave: (values: CardValues) => void;
    busy: boolean;
}) {
    const form = useCardForm({
        minor, mode: 'register', ownPhone: minor ? undefined : ME.phone, onSave, defaultName, people, setPeople, kids: [],
        showPeople: !minor,
    });
    return (
        <BareScreen footer={busy ?
            <button type="button" className="btn btn-lg" disabled>{t('upload.sending')}</button> : form.footer}>
            <p className="small muted">{step} · {school}</p>
            <h1 className="huge">{title}</h1>
            {form.body}
        </BareScreen>
    );
}

/**
 * The terms reader: the school's PDF, page by page; "Accept" turns on once the last page is reached.
 * A school whose PDF isn't uploaded yet shows that instead (nobody can accept terms they can't read).
 */
export function TermsStep({school, schoolName, step, names, onAccept, onClose, renewal, declaration}: {
    school: string;
    schoolName: string;
    step?: string;
    names: string[];
    onAccept?: (termsId: string) => void;
    /** Reading again terms already accepted (from Account): a back arrow, nothing to accept. */
    onClose?: () => void;
    /** A new version for someone registered: it says what changed. */
    renewal?: boolean;
    /** Registering: accepting also declares the card true, said beside the button. */
    declaration?: string;
}) {
    const [terms, setTerms] = useState<{
        id: string;
        version: number;
        file_path: string;
        changes: string | null
    } | null | undefined>(undefined);
    const [pages, setPages] = useState(0);
    const [missing, setMissing] = useState(false);
    const [reached, setReached] = useState(false);
    const [progress, setProgress] = useState(0);
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        // Drawn once: a second run (React's strict mode, or another school) stops the first.
        let stopped = false;
        void (async () => {
            const {data} = await supabase.from('terms').select('id, version, file_path, changes').eq('school_id', school).order('version', {ascending: false}).limit(1).maybeSingle();
            const row = data as { id: string; version: number; file_path: string; changes: string | null } | null;
            setTerms(row);
            if (!row) return;
            const {data: file} = await supabase.storage.from('lyra').download(row.file_path);
            if (!file) {
                setMissing(true);
                return;
            }
            const holder = box.current;
            if (stopped || !holder) return;
            // Once drawn, the progress counts its pages (and the last one turns Accept on).
            const count = await drawPdf(new Uint8Array(await file.arrayBuffer()), holder, () => stopped);
            if (count) setPages(count);
        })();
        return () => {
            stopped = true;
        };
    }, [school]);

    return (
        <div className="screen screen-no-bottom">
            <header className="topbar">
                {onClose && <button type="button" className="icon-btn" aria-label={t('common.back')} onClick={onClose}>
                    <Icon name="back"/>
                </button>}
                <div className="topbar-title">
                    <h1>{t('terms.title')}</h1>
                    <span>{step ? `${step} · ` : ''}{schoolName}{terms ? ` · ${t('terms.version', {n: terms.version})}` : ''}</span>
                </div>
            </header>
            <div className="stack-sm reader-head">
                {renewal && <p className="small">{terms?.changes ? t('terms.changes', {text: terms.changes}) : t('terms.newBody')}</p>}
                {onAccept && <p className="small muted">{t('legal.alsoRead')} <a href="#/legal">{t('legal.link')}</a></p>}
                {names.length > 1 &&
                    <p className="small">{t('terms.forKids', {names: listOf(names.map(n => n.split(' ')[0]))})}</p>}
                {onAccept && <Progress value={progress} max={1} label={t('terms.progress')}/>}
                {onAccept && reached && <p className="small strong text-confirmed" aria-live="polite"><Icon name="check" size={14}/> {t('terms.reached')}</p>}
            </div>
            {missing || terms === null ? <div className="pdf"><p className="empty">{t('register.noPdf')}</p></div> : (
                <div ref={box} className="pdf" tabIndex={0} aria-label={t('terms.document')} onScroll={event => {
                    const element = event.currentTarget;
                    const max = element.scrollHeight - element.clientHeight;
                    const value = max <= 0 ? 1 : element.scrollTop / max;
                    setProgress(value);
                    if (pages && value > 0.98) setReached(true);
                }}/>
            )}
            {onAccept && <div className="footer">
                {declaration && <p className="small center">{declaration}</p>}
                {!reached && <p className="hint center">{t('terms.readFirst')}</p>}
                <button type="button" className="btn btn-lg" disabled={!reached || !terms}
                        onClick={() => terms && onAccept(terms.id)}>{t('terms.accept')}</button>
            </div>}
        </div>
    );
}

export function LiveRegisterDone() {
    const router = useRouter();
    const guardian = GUARDIAN_KIDS.length > 0;
    return (
        <BareScreen footer={<button type="button" className="btn btn-lg"
                                    onClick={() => router.replace(homePath())}>{t('register.open')}</button>}>
            <div className="done">
                <span className="avatar avatar-lg avatar-ok"><Icon name="check" size={40}/></span>
                <p className="huge">{t('register.doneTitle')}</p>
                <p className="muted">{t(guardian ? 'register.doneBodyGuardian' : 'register.doneBody')}</p>
            </div>
        </BareScreen>
    );
}

/**
 * A minor with their own account, done on their side: their guardian's consent is still to come (by
 * the emailed link, or the paper form at the school). They can check again once it's given.
 */
function WaitingConsentScreen({school, waiting}: { school: string; waiting: { guardian: string; method: 'email' | 'paper' } }) {
    const router = useRouter();
    const toast = useToast();
    const [busy, setBusy] = useState(false);
    return (
        <BareScreen footer={<>
            <button type="button" className="btn btn-lg" disabled={busy} onClick={async () => {
                setBusy(true);
                await refreshSession();
                setBusy(false);
                if (PENDING.consent) return toast(t('consentWait.still'));
                router.replace('/register/done');
            }}>{t('consentWait.check')}</button>
            <button type="button" className="btn btn-secondary" onClick={() => void signOut()}><Icon name="logout"/>{t('account.signOut')}</button>
        </>}>
            <div className="done">
                <span className="avatar avatar-lg"><Icon name="clock" size={40}/></span>
                <p className="huge">{t('consentWait.title')}</p>
                <p className="muted">{t(waiting.method === 'email' ? 'consentWait.email' : 'consentWait.paper', {guardian: waiting.guardian, school})}</p>
            </div>
        </BareScreen>
    );
}
