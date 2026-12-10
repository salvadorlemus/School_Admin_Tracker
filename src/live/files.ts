import {useEffect, useState} from 'react';
import {supabase} from '../lib/supabase';
import {LIVE} from './state';

// Files in the private bucket (docs/spec.md, Storage): photos are compressed on the phone and go up
// first, to a path that names their owner (the bucket's policy checks it); only then does a row point
// at them, so a failed upload never leaves a row with a missing file. Nobody replaces a file: a new
// photo is a new file, and the row points at it.

const BUCKET = 'lyra';

/** A photo made smaller on the phone: JPEG, at most 1600px on its longer side. */
export async function compressPhoto(file: File): Promise<Blob> {
    try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('photo')), 'image/jpeg', 0.8));
    } catch {
        return file;
    }
}

/** Uploads a file to its path (before the row that will point at it). Null when it worked, the reason otherwise. */
export async function uploadFile(path: string, body: Blob, contentType = 'image/jpeg'): Promise<string | null> {
    const {error} = await supabase.storage.from(BUCKET).upload(path, body, {contentType, upsert: false});
    return error ? error.message : null;
}

const newJpg = (folder: string) => `${folder}/${crypto.randomUUID()}.jpg`;

/** A new photo uploaded to a folder: its path, or the reason it failed. */
export async function uploadPhoto(folder: string, file: File): Promise<{ path: string } | { error: string }> {
    const path = newJpg(folder);
    const problem = await uploadFile(path, await compressPhoto(file));
    return problem ? {error: problem} : {path};
}

/** A student's card photo at a school (the student, or their guardian): uploaded, then the card points at it. */
export async function saveCardPhoto(school: string, student: string, file: File): Promise<string | null> {
    const photo = await uploadPhoto(`${school}/cards/${student}`, file);
    if ('error' in photo) return photo.error;
    const {error} = await supabase.from('student_card').update({photo_path: photo.path}).eq('school_id', school).eq('student_id', student);
    return error ? error.message : null;
}

/**
 * Writes the person's own staff card: updates it, or creates it the first time. (An upsert would also
 * rewrite person_id, which nobody may change.)
 */
export async function saveOwnStaffCard(fields: { photo_path?: string; health_notes?: string | null }): Promise<string | null> {
    const updated = await supabase.from('staff_card').update(fields).eq('person_id', LIVE.person).select('person_id');
    if (updated.error) return updated.error.message;
    if (updated.data?.length) return null;
    const {error} = await supabase.from('staff_card').insert({person_id: LIVE.person, ...fields});
    return error ? error.message : null;
}

/** A teacher's or director's own photo, one for all their schools: uploaded, then the card points at it. */
export async function saveStaffPhoto(file: File): Promise<string | null> {
    const photo = await uploadPhoto(`staff/${LIVE.person}`, file);
    return 'error' in photo ? photo.error : saveOwnStaffCard({photo_path: photo.path});
}

// Signed links last an hour; each path is asked for once while the page is open.
const links = new Map<string, Promise<string>>();

export function fileUrl(path: string): Promise<string> {
    let link = links.get(path);
    if (!link) {
        link = supabase.storage.from(BUCKET).createSignedUrl(path, 3600).then(({data}) => data?.signedUrl ?? '');
        links.set(path, link);
    }
    return link;
}

/** A private file's link for an <img>, once it's ready (empty until then, or without a path). */
export function useFileUrl(path: string | undefined): string {
    const [url, setUrl] = useState('');
    useEffect(() => {
        let alive = true;
        setUrl('');
        if (path && LIVE.on) void fileUrl(path).then(link => alive && setUrl(link));
        return () => {
            alive = false;
        };
    }, [path]);
    return url;
}
