import {supabase} from '../lib/supabase';
import type {FamilyPerson} from '../mock/data';
import {uploadPhoto} from './files';
import {loadLive} from './load';
import {LIVE} from './state';

// Editing a card on the real data (rule 18): the database logs each change and notifies the
// school's directors. The person's own phone is theirs at every school; a new email is the sign-in,
// and changes only once they open the confirmation link sent to it.

export interface CardEdit {
    name: string;
    birth: string;
    health: string;
    /** An adult's own phone and email (undefined for a minor's card). */
    phone?: string;
    email?: string;
    photo?: File;
}

/**
 * Saves a student's card at a school in one call (`save_card_edit`): its details, a new photo (uploaded
 * first), an adult's emergency contacts as listed and their own phone. A new email is the sign-in, so it
 * changes apart, once the card is saved. Null when it worked.
 */
export async function saveCardEdit(school: string, student: string, values: CardEdit, contacts: FamilyPerson[] | null): Promise<string | null> {
    const photo = values.photo ? await uploadPhoto(`${school}/cards/${student}`, values.photo) : null;
    if (photo && 'error' in photo) return photo.error;
    const {error} = await supabase.rpc('save_card_edit', {
        school,
        student,
        card: {name: values.name.trim(), birth: values.birth || null, health: values.health.trim(), photo_path: photo?.path ?? null},
        contacts: contacts ? contacts.filter(p => p.emergency && p.phone).map(p => ({name: p.name, relation: p.relation, phone: p.phone})) : null,
        own_phone: values.phone ?? null,
    });
    if (error) return error.message;
    if (values.email && values.email.trim().toLowerCase() !== LIVE.email.toLowerCase()) {
        const changed = await supabase.auth.updateUser({email: values.email.trim()});
        if (changed.error) return changed.error.message;
    }
    await loadLive().catch(() => undefined);
    return null;
}

/** Emails a link to choose a new password (the password is never changed inside the app's screens). */
export async function sendPasswordLink(email: string): Promise<string | null> {
    const {error} = await supabase.auth.resetPasswordForEmail(email.trim(), {redirectTo: `${window.location.origin}/`});
    return error ? error.message : null;
}

/**
 * A teacher's or director's own card, one for all their schools, in one call (`save_staff_card`): their
 * name and phone, health notes, a new photo (uploaded first) and contacts. A new email changes apart.
 */
export async function saveStaffCard(values: { name: string; phone: string; health: string; people: FamilyPerson[]; photo?: File }, email?: string): Promise<string | null> {
    const photo = values.photo ? await uploadPhoto(`staff/${LIVE.person}`, values.photo) : null;
    if (photo && 'error' in photo) return photo.error;
    const {error} = await supabase.rpc('save_staff_card', {
        card: {name: values.name, phone: values.phone, health: values.health, photo_path: photo?.path ?? null},
        contacts: values.people.filter(p => p.emergency && p.phone).map(p => ({name: p.name, relation: p.relation, phone: p.phone})),
    });
    if (error) return error.message;
    if (email && email.toLowerCase() !== LIVE.email.toLowerCase()) {
        const changed = await supabase.auth.updateUser({email});
        if (changed.error) return changed.error.message;
    }
    await loadLive().catch(() => undefined);
    return null;
}

/** A guardian's own name, phone and email (a student's are in their card). */
export async function saveOwnDetails(name: string, phone: string, email: string): Promise<string | null> {
    const person = await supabase.from('person').update({full_name: name.trim(), phone: phone.trim() || null}).eq('id', LIVE.person);
    if (person.error) return person.error.message;
    if (email.trim() && email.trim().toLowerCase() !== LIVE.email.toLowerCase()) {
        const changed = await supabase.auth.updateUser({email: email.trim()});
        if (changed.error) return changed.error.message;
    }
    await loadLive().catch(() => undefined);
    return null;
}
