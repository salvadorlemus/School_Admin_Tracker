// The prototype's sample scenes: the people and schools its flows show (an invitation, a new school,
// a registration form filled in), so screens hold no invented names. Names that already live in
// the sample data (data.ts, admin.ts) are looked up there instead of repeated.

/** The school a new director was invited to run: just created by the admin, still empty. */
export const NEW_SCHOOL = 'Estudio Aéreo del Sur';

/** Who each sample invitation is for: the name the school registered, so the card starts with it. */
export const INVITED = {
    adult: {name: 'Julia Paredes', email: 'julia.paredes@correo.mx'},
    minor: {name: 'Rosa Paz', email: 'rosa.paz@correo.mx'},
    teacher: {name: 'Sergio Luna', email: 'sergio.luna@correo.mx'},
    director: {name: 'Rosa Elena Garza', email: 'rosa.garza@aereodelsur.mx'},
};

/** The two children Rosa Paz registers in the sample: their shared people are entered once. */
export const SIBLINGS = [{id: 'lucas', name: 'Lucas Medina Paz'}, {id: 'emma', name: 'Emma Medina Paz'}];

/** The director's "Register a student" form, filled in for the prototype. */
export const REGISTER_SAMPLE = {kids: SIBLINGS.map(kid => kid.name), guardian: INVITED.minor.name, adult: 'Iván Cruz'};

/** The guardian's own details in the prototype (Account). */
export const GUARDIAN_SAMPLE = {name: 'Daniela Vega', email: 'daniela.vega@correo.mx', phone: '55 2222 3333'};

/** The prototype's sign-in shortcuts: who each role is. */
export const ROLE_PEOPLE = {
    student: 'Sofía Ramírez',
    guardian: GUARDIAN_SAMPLE.name,
    teacher: 'Mariana Alvarez',
    director: 'Ana Torres'
};

/** Sample ids the prototype's scenes point at, in data.ts and admin.ts. */
export const SAMPLE_IDS = {
    /** Colibrí's student who owes the registration fee. */
    feeOwed: 'hector',
    /** Over their monthly plan. */
    overPlan: 'regina',
    /** Changed their card. */
    cardChanged: 'sofia',
    /** Turns 18 soon. */
    turns18: 'emilio',
    /** A teacher attending another's class. */
    guestTeacher: 'diego',
    /** The teacher who recorded attendance by hand. */
    recordedBy: 'mariana',
    /** The disabled school. */
    disabledSchool: 'pigmento',
    /** The class whose room goes over capacity, and the one sharing it. */
    capacityRoom: 's1',
    capacityOther: 'retrato',
    /** The student's next class (check-in), a guardian child's class, and Ámbar's class with a payment due. */
    studentClass: 'figura',
    kidClass: 'infantil',
    dueClass: 'amb-ceramica',
    /** The free-hours class. */
    freeHours: 'libre',
};

/** The admin's log in the prototype: what happened, when. */
export const ADMIN_LOG_SAMPLE: {
    kind: 'payment' | 'invite' | 'disable' | 'create';
    school: string;
    name?: string;
    amount?: number;
    date: string;
    time: string
}[] = [
    {kind: 'payment', school: 'colibri', amount: 1500, date: '2026-11-02', time: '10:12'},
    {kind: 'invite', school: 'colibri', name: 'Pablo Méndez', date: '2026-10-20', time: '17:40'},
    {kind: 'disable', school: 'pigmento', date: '2026-10-14', time: '09:03'},
    {kind: 'create', school: 'ambar', date: '2026-08-28', time: '12:30'},
];
