import {useRef, useState} from 'react';
import {t} from '../../lib/texts';
import {dayLong} from '../../lib/format';
import {useEntryState} from '../../lib/router';
import {ownAccountAge, SCHOOLS, TODAY, type Student} from '../../mock/data';
import {setup} from '../../live/actions';
import {LIVE} from '../../live/state';
import {compressPhoto} from '../../live/files';
import {currentSchool} from '../../state/school';
import {Check, EmailField, ListRow, NumberField, TextField} from '../../ui/Fields';
import {Banner, Chip} from '../../ui/Display';
import {Icon} from '../../ui/Icon';
import {Sheet, useConfirm, useSheetRoute, useToast} from '../../ui/Layers';

/**
 * Minors with their own account (rule 29), in a student's file: their guardian's consent (pending
 * by email or on paper, or given), sending the link again, recording a paper form; and, for a minor
 * registered with their guardian, giving them their own account.
 */
export function OwnAccountPanel({student, onChange}: { student: Student; onChange: () => void }) {
    const confirm = useConfirm();
    const toast = useToast();
    const resend = useSheetRoute('consentEmail');
    const paper = useSheetRoute('consentPaper');
    const give = useSheetRoute('ownAccount');
    const consent = student.consent;
    const [name, setName] = useEntryState('consentName', consent?.guardianName ?? '');
    const [email, setEmail] = useEntryState('consentEmail', consent?.guardianEmail ?? '');
    const [alone, setAlone] = useEntryState('consentAlone', false);
    const [photo, setPhoto] = useState<File | null>(null);
    const [ownEmail, setOwnEmail] = useEntryState('ownEmail', '');
    const [problem, setProblem] = useState('');
    const pick = useRef<HTMLInputElement>(null);
    const school = currentSchool();
    const validEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());
    if (!student.minor) return null;

    // A minor registered with their guardian: the director can give them their own account.
    if (!student.ownAccount) {
        return (
            <>
                <ul className="list">
                    <ListRow left={<Icon name="user"/>} title={t('own.giveTitle')} sub={t('own.giveSub', {age: ownAccountAge(school)})} onClick={() => give.show()}/>
                </ul>
                <Sheet open={give.open} onClose={give.close} title={t('own.giveTitle')} subtitle={student.name}
                       footer={<button type="button" className="btn btn-lg" disabled={!validEmail(ownEmail)} onClick={async () => {
                           if (!await confirm({title: t('own.giveConfirm', {name: student.name.split(' ')[0]}), body: t('own.giveConfirmBody', {email: ownEmail.trim()}), confirm: t('btn.invite')})) return;
                           const refused = await setup.giveOwnAccount(school, student.id, ownEmail);
                           if (refused) return setProblem(refused);
                           if (!LIVE.on) student.ownAccount = true;
                           toast(t('own.given'));
                           give.close();
                           onChange();
                       }}>{t('btn.invite')}</button>}>
                    {problem && <Banner tone="error" role="alert">{problem}</Banner>}
                    <p className="small">{t('own.giveHow', {age: ownAccountAge(school)})}</p>
                    <EmailField id="own-email" label={t('own.minorEmail')} value={ownEmail} onChange={event => setOwnEmail(event.target.value)}/>
                </Sheet>
            </>
        );
    }

    // 18 by their card: the directors confirm it (the birth date is the minor's own word).
    const grown = student.age >= 18;
    return (
        <>
            {grown && (
                <Banner>
                    <span className="strong">{t('own.adultTitle')}</span>
                    <span className="small">{t('own.adultBody')}</span>
                    <button type="button" className="btn btn-secondary btn-sm self-start" onClick={async () => {
                        if (!await confirm({title: t('own.adultConfirm', {name: student.name.split(' ')[0]}), body: t('own.adultConfirmBody'), confirm: t('own.adultYes')})) return;
                        const refused = await setup.confirmAdult(school, student.id);
                        if (refused) return setProblem(refused);
                        if (!LIVE.on) {
                            student.minor = false;
                            student.ownAccount = false;
                            student.leavesAlone = false;
                        }
                        toast(t('own.adultDone'));
                        onChange();
                    }}>{t('own.adultYes')}</button>
                </Banner>
            )}
            <h3 className="label">{t('own.consentTitle')}</h3>
            {problem && <Banner tone="error" role="alert">{problem}</Banner>}
            <article className="card">
                <span className="strong">{consent?.guardianName ?? t('own.noGuardian')}</span>
                {consent?.givenAt
                    ? <Chip tone="confirmed">{t(consent.method === 'paper' ? 'own.givenPaper' : 'own.givenEmail', {when: dayLong(consent.givenAt)})}</Chip>
                    : <Chip tone="uploaded">{t(consent?.method === 'email' ? 'own.pendingEmail' : 'own.pendingPaper')}</Chip>}
                {consent?.guardianEmail && <span className="small">{consent.guardianEmail}</span>}
                {!consent?.givenAt && <span className="small muted">{t('own.blocked')}</span>}
                <div className="btn-row">
                    <button type="button" className="btn btn-secondary" onClick={() => resend.show()}><Icon name="mail"/>{t('own.sendLink')}</button>
                    <button type="button" className="btn btn-secondary" onClick={() => paper.show()}><Icon name="file"/>{t('own.paper')}</button>
                </div>
            </article>
            <Sheet open={resend.open} onClose={resend.close} title={t('own.sendLink')} subtitle={student.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!name.trim() || !validEmail(email)} onClick={async () => {
                       const refused = await setup.resendConsent(school, student.id, name, email);
                       if (refused) return setProblem(refused);
                       if (!LIVE.on) student.consent = {method: 'email', guardianName: name.trim(), guardianEmail: email.trim()};
                       toast(t('own.linkSent'));
                       resend.close();
                       onChange();
                   }}>{t('own.send')}</button>}>
                <p className="small">{t('own.linkHow')}</p>
                <TextField id="consent-name" label={t('own.guardianName')} autoComplete="off" value={name} onChange={event => setName(event.target.value)}/>
                <EmailField id="consent-email" label={t('own.guardianEmail')} value={email} onChange={event => setEmail(event.target.value)}/>
            </Sheet>
            <Sheet open={paper.open} onClose={paper.close} title={t('own.paper')} subtitle={student.name}
                   footer={<button type="button" className="btn btn-lg" disabled={!name.trim()} onClick={async () => {
                       if (!await confirm({title: t('own.paperConfirm'), body: t('own.paperConfirmBody', {name: name.trim()}), confirm: t('form.saveChanges')})) return;
                       const refused = await setup.recordPaperConsent(school, student.id, name, alone, photo ? await compressPhoto(photo) : null);
                       if (refused) return setProblem(refused);
                       if (!LIVE.on) {
                           student.consent = {method: 'paper', guardianName: name.trim(), givenAt: TODAY};
                           student.leavesAlone = alone;
                       }
                       toast(t('own.paperSaved'));
                       paper.close();
                       onChange();
                   }}>{t('form.saveChanges')}</button>}>
                <p className="small">{t('own.paperHow')}</p>
                <TextField id="paper-name" label={t('own.guardianName')} autoComplete="off" value={name} onChange={event => setName(event.target.value)}/>
                <Check id="paper-alone" label={t('own.leavesAloneCheck')} checked={alone} onChange={setAlone}/>
                <button type="button" className="btn btn-secondary" onClick={() => pick.current?.click()}>
                    <Icon name="camera"/>{t(photo ? 'own.photoChange' : 'own.photoAdd')}</button>
                {photo && <span className="small">{t('own.photoReady')}</span>}
                <input ref={pick} type="file" accept="image/*" capture="environment" hidden onChange={event => setPhoto(event.target.files?.[0] ?? null)}/>
            </Sheet>
        </>
    );
}

/** In More: from what age the school's minors can have their own account. */
export function OwnAccountAgeRow() {
    const toast = useToast();
    const sheet = useSheetRoute('ownAge');
    const school = currentSchool();
    const [age, setAge] = useEntryState('ownAge', String(ownAccountAge(school)));
    const [problem, setProblem] = useState('');
    const n = Number(age);
    return (
        <>
            <ListRow left={<Icon name="user"/>} title={t('own.ageTitle')} sub={t('own.ageSub', {age: ownAccountAge(school)})} onClick={() => sheet.show()}/>
            <Sheet open={sheet.open} onClose={sheet.close} title={t('own.ageTitle')}
                   footer={<button type="button" className="btn btn-lg" disabled={!(n >= 10 && n <= 17) || n === ownAccountAge(school)} onClick={async () => {
                       const refused = await setup.setOwnAccountAge(school, n);
                       if (refused) return setProblem(refused);
                       if (!LIVE.on) SCHOOLS[school] = {...SCHOOLS[school], ownAccountAge: n};
                       toast(t('form.saved'));
                       sheet.close();
                   }}>{t('form.saveChanges')}</button>}>
                {problem && <Banner tone="error" role="alert">{problem}</Banner>}
                <p className="small">{t('own.ageHow')}</p>
                <NumberField id="own-age" label={t('own.ageField')} value={age} onChange={event => setAge(event.target.value.replace(/\D/g, '').slice(0, 2))}
                             hint={t('own.ageHint')}/>
            </Sheet>
        </>
    );
}
