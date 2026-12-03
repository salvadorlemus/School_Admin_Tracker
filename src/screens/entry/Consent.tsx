import {useEffect, useRef, useState} from 'react';
import {t, type TextKey} from '../../lib/texts';
import {drawPdf} from '../../lib/pdf';
import {supabase, supabaseReady} from '../../lib/supabase';
import {BareScreen} from '../../ui/Screen';
import {Check} from '../../ui/Fields';
import {Banner, Progress} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {DoneMessage} from '../shared/pieces';
import {LanguageSwitch} from './Entry';

/**
 * The guardian's consent for a minor with their own account (#/consent/{token}, rule 29), with no
 * login: the school's terms, read to the last page, whether the minor may leave the school alone,
 * and Accept. Opening the link spends nothing (a mail scanner opening it doesn't use it up).
 */
export function GuardianConsent({token}: { token: string }) {
    const [peek, setPeek] = useState<{ school: string; student: string; guardian: string; terms_url: string | null } | null>(null);
    const [problem, setProblem] = useState('');
    const [pages, setPages] = useState(0);
    const [progress, setProgress] = useState(0);
    const [reached, setReached] = useState(false);
    const [alone, setAlone] = useState(false);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    // The prototype's sample link: a sample school and terms, nothing sent.
    const sample = !supabaseReady || token === 'demo';
    const call = async (body: Record<string, unknown>) => {
        const {data, error} = await supabase.functions.invoke('accept-invite', {body: {consent: token, ...body}});
        if (!error) return data as Record<string, unknown>;
        const reply = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null;
        throw new Error(reply?.error ?? 'error');
    };

    useEffect(() => {
        let stopped = false;
        if (sample) {
            setPeek({school: 'Estudio Aéreo Colibrí', student: 'Iván Morales Ruiz', guardian: 'Jorge Morales', terms_url: null});
            setPages(3);
            return;
        }
        void call({peek: true}).then(async data => {
            const found = data as unknown as NonNullable<typeof peek>;
            setPeek(found);
            if (!found.terms_url) return;
            const file = await fetch(found.terms_url);
            const holder = box.current;
            if (!file.ok || !holder || stopped) return;
            const count = await drawPdf(new Uint8Array(await file.arrayBuffer()), holder, () => stopped);
            if (count) setPages(count);
        }).catch((reason: Error) => setProblem(reason.message));
        return () => {
            stopped = true;
        };
    }, [token]);

    const errorText = (key: string) => t(({expired: 'consent.expired', used: 'consent.used', link: 'join.badLink', busy: 'join.busy'} as Record<string, TextKey>)[key] ?? 'join.error');
    const head = (
        <div className="row">
            <span className="brand"><span className="brand-name">{t('app.name')}</span><span className="small muted">{t('app.tagline')}</span></span>
            <div className="lang-switch"><LanguageSwitch/></div>
        </div>
    );
    if (done) return <BareScreen>{head}<DoneMessage title={t('consent.doneTitle')} body={t('consent.doneBody', {name: peek?.student.split(' ')[0] ?? ''})}/></BareScreen>;
    if (!peek) return <BareScreen>{head}{problem ? <Banner tone="error">{errorText(problem)}</Banner> : <p className="muted">{t('join.loading')}</p>}</BareScreen>;
    return (
        <div className="screen screen-no-bottom">
            <header className="topbar">
                <div className="topbar-title">
                    <h1>{t('consent.title')}</h1>
                    <span>{peek.school}</span>
                </div>
            </header>
            <div className="stack-sm reader-head">
                <p className="small">{t('consent.body', {guardian: peek.guardian, student: peek.student, school: peek.school})}</p>
                <Progress value={progress} max={1} label={t('terms.progress')}/>
                <p className={reached ? 'small strong text-confirmed' : 'small muted'} aria-live="polite">
                    {reached ? <><Icon name="check" size={14}/> {t('terms.reached')}</> : pages ? t('terms.page', {at: Math.min(pages, Math.floor(progress * pages) + 1), of: pages}) : ''}
                </p>
            </div>
            <div ref={box} className="pdf" tabIndex={0} aria-label={t('terms.document')} onScroll={event => {
                const element = event.currentTarget;
                const max = element.scrollHeight - element.clientHeight;
                const value = max <= 0 ? 1 : element.scrollTop / max;
                setProgress(value);
                if (pages && value > 0.98) setReached(true);
            }}>
                {sample && Array.from({length: 3}, (_, index) => (
                    <section key={index} className="pdf-page">
                        <h3>{t('terms.sample.heading', {n: index + 1})}</h3>
                        <p>{t('terms.sample.p1')}</p>
                        <p>{t('terms.sample.p2')}</p>
                        {index === 1 && <p><strong>{t('terms.sample.health')}</strong></p>}
                        <p>{t('terms.sample.p3')}</p>
                    </section>
                ))}
            </div>
            <div className="footer">
                {problem && <Banner tone="error" small role="alert">{errorText(problem)}</Banner>}
                <Check id="consent-alone" label={t('consent.alone', {name: peek.student.split(' ')[0]})} checked={alone} onChange={setAlone}/>
                {!reached && <p className="hint center">{t('terms.readFirst')}</p>}
                <button type="button" className="btn btn-lg" disabled={!reached || busy} onClick={async () => {
                    setBusy(true);
                    setProblem('');
                    try {
                        if (!sample) await call({accept: true, leavesAlone: alone});
                        setDone(true);
                    } catch (reason) {
                        setProblem((reason as Error).message);
                    }
                    setBusy(false);
                }}>{t('consent.accept')}</button>
            </div>
        </div>
    );
}
