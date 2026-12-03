// The invitation page's two calls, before the person has a session:
//   {token, peek: true}      → who invited them, to which school, as what (nothing is spent: a mail
//                              scanner opening the link doesn't use it up);
//   {token, password}        → creates their login (or checks the one they have) and spends the link.
// The answer looks the same whether the person was new or already had a login.
//
// And the guardian's consent page (rule 29), for a minor with their own account, with no login:
//   {consent, peek: true}               → the school, the minor, the guardian, and a 1-hour link to
//                                          read the school's terms (nothing is spent);
//   {consent, accept: true, leavesAlone} → gives the consent for the school's latest terms.
//   {deletion}                            → confirms a deletion the minor asked for (their guardian's link).

import {createClient} from 'npm:@supabase/supabase-js@2.119.2';

const env = (name: string) => {
    const value = Deno.env.get(name);
    if (!value) throw new Error(`Missing ${name}`);
    return value;
};

/** The sites allowed to call it (APP_ORIGINS, comma-separated): the app and the local dev server unless set. */
const ORIGINS = (Deno.env.get('APP_ORIGINS') ?? 'https://lyra.kokoasoft.com,http://localhost:5174,http://127.0.0.1:5174').split(',').map(origin => origin.trim());

function cors(request: Request): HeadersInit {
    const origin = request.headers.get('Origin') ?? '';
    return {
        'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
        'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        Vary: 'Origin',
    };
}

interface Peek {
    ok: boolean;
    expired: boolean;
    used: boolean;
    cancelled: boolean;
    email: string;
    inviter: string | null;
    school: string;
    role: string;
    name: string;
    has_login: boolean;
}

interface ConsentPeek {
    ok: boolean;
    used: boolean;
    expired: boolean;
    school: string;
    student: string;
    guardian: string;
    terms_path: string | null;
}

Deno.serve(async request => {
    const headers = cors(request);
    if (request.method === 'OPTIONS') return new Response(null, {headers});
    const reply = (body: unknown, status = 200) => Response.json(body, {status, headers});

    const {token, password, peek, consent, accept, leavesAlone, deletion} = await request.json().catch(() => ({})) as {
        token?: string;
        password?: string;
        peek?: boolean;
        consent?: string;
        accept?: boolean;
        leavesAlone?: boolean;
        deletion?: string;
    };
    const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {auth: {persistSession: false}});

    // No login here: each link and each caller (a hash of their address, never the address) get 20
    // calls a minute; a refused or failed count refuses the call. The address is the platform's own
    // client header when it sends one; otherwise the first X-Forwarded-For entry, which a client can
    // fake to dodge its own count (the link's count still holds, and links are 48 random hex
    // characters, beyond guessing), but which never lumps every caller into one shared count.
    const forwarded = (request.headers.get('x-forwarded-for') ?? '').split(',').map(part => part.trim()).filter(Boolean);
    const address = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? forwarded[0] ?? 'unknown';
    const link = String(token ?? consent ?? deletion ?? '');
    for (const key of [`caller:${address}`, ...(link ? [`link:${link}`] : [])]) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`accept-invite:${key}`)));
        const bucket = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        const {data: allowed, error: rateError} = await admin.rpc('rate_hit', {bucket, max_hits: 20});
        if (rateError || allowed !== true) return reply({error: 'busy'}, 429);
    }

    // ---- A minor's guardian (no login) confirming the deletion of the minor's data ----
    if (deletion !== undefined) {
        if (typeof deletion !== 'string' || deletion.length > 100) return reply({error: 'link'}, 400);
        const {error: deleteError} = await admin.rpc('guardian_confirm_deletion', {token: deletion});
        return deleteError ? reply({error: 'link'}, 409) : reply({ok: true});
    }

    // ---- The guardian's consent ----
    if (consent !== undefined) {
        if (typeof consent !== 'string' || consent.length > 100) return reply({error: 'link'}, 400);
        const {data: found, error: peekError} = await admin.rpc('consent_peek', {token: consent});
        const link = found as ConsentPeek | null;
        if (peekError || !link) return reply({error: 'link'}, 404);
        if (!link.ok) return reply({error: link.used ? 'used' : 'expired'}, 410);
        if (peek) {
            // Only the school's own terms file (the database gives its path).
            const {data: signed} = link.terms_path ? await admin.storage.from('lyra').createSignedUrl(link.terms_path, 3600) : {data: null};
            return reply({school: link.school, student: link.student, guardian: link.guardian, terms_url: signed?.signedUrl ?? null});
        }
        if (!accept) return reply({error: 'link'}, 400);
        const {error: giveError} = await admin.rpc('consent_give', {token: consent, leaves_alone: leavesAlone === true});
        return giveError ? reply({error: 'link'}, 409) : reply({ok: true});
    }

    if (!token || typeof token !== 'string' || token.length > 100) return reply({error: 'link'}, 400);
    const {data, error} = await admin.rpc('invitation_peek', {token});
    const invitation = data as Peek | null;
    if (error || !invitation) return reply({error: 'link'}, 404);
    if (!invitation.ok) return reply({error: invitation.used ? 'used' : invitation.expired ? 'expired' : 'cancelled'}, 410);

    // What the page shows: never whether they already had a login.
    if (peek) return reply({
        school: invitation.school,
        inviter: invitation.inviter,
        role: invitation.role,
        name: invitation.name,
        email: invitation.email
    });

    if (!password || password.length < 8 || password.length > 72) return reply({error: 'password_short'}, 400);

    let userId: string;
    if (invitation.has_login) {
        // Already has a login (another school): the password must be theirs.
        const anon = createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {auth: {persistSession: false}});
        const {data: signedIn, error: signInError} = await anon.auth.signInWithPassword({
            email: invitation.email,
            password
        });
        if (signInError || !signedIn.user) return reply({error: 'password_existing'}, 401);
        userId = signedIn.user.id;
    } else {
        const {data: created, error: createError} = await admin.auth.admin.createUser({
            email: invitation.email,
            password,
            email_confirm: true
        });
        if (createError || !created.user) return reply({error: 'create'}, 500);
        userId = created.user.id;
    }

    const {error: redeemError} = await admin.rpc('redeem_invitation', {token, login: userId});
    if (redeemError) return reply({error: 'link'}, 409);
    // The app signs in with the email and password right after.
    return reply({ok: true, email: invitation.email});
});
