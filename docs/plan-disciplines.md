# Plan: Lyra for any art school (disciplines)

**Status:** planned, not started (2026-12-03). Decisions marked **Open** are the owner's.

## Why

Lyra began with aerial dance studios, and the core no longer depends on what a school teaches:
classes and schedules, rooms, enrolments and packages, check-in and attendance, payments, cards and
guardians, teacher pay, funciones with tickets and the door, solo evaluations, teacher ratings,
notices and the export work the same for dance, music, theatre, visual arts or circus. What still
assumes aerial arts is a handful of defaults and words. This plan makes those follow the school's
**discipline**, so Lyra can be sold as art-school software, with aerial studios as its first market.

## What still assumes aerial arts

| Where | Today | Problem for other schools |
|---|---|---|
| Solo evaluation defaults (`private.default_criteria`, `eval.c.*`) | Técnica, Expresión artística, Musicalidad, Limpieza de los movimientos, Presencia escénica, Fuerza y control, Flexibilidad, Postura y alineación, Seguridad en el aparato, Memoria de la secuencia, Vestuario y caracterización | "Seguridad en el aparato", "Fuerza y control", "Flexibilidad" don't fit music or visual arts; "Musicalidad" doesn't fit painting |
| Teacher-rating question `reviews.h.safety` | "¿Calientan, usan colchonetas y te cuida en los aparatos?" | Assumes mats and apparatus |
| `app.tagline` | "Estudios de danza aérea y escuelas de arte" | Leads with aerial |
| `showcase.pieceHint` | "Por ejemplo: Telas, Aro, el nombre de la canción." | Aerial examples |
| `pack.namePlaceholder` | "3 clases de aéreo + 1 complementaria" | Aerial example |
| `terms.sample.*` (prototype's sample terms) | Apparatus rules | Prototype only |
| Prototype data (`src/mock/`) | Colibrí and Helios, aerial classes | Every demo looks aerial |
| `CLAUDE.md` intro | "starting with aerial dance studios" | Describes the product as aerial |

The data model, the screens and the rules don't change.

## The design

### 1. The school's discipline

- `school.discipline`: one of `aerial`, `dance`, `music`, `theatre`, `visual_arts`, `circus`, `other`
  (a key; the screens name it in each language, `discipline.*`). Existing schools: `aerial`.
- Set by the admin when creating a school (a dropdown in **Register a school**, `aerial` first), and
  changeable in **Edit details**. Changing it never touches criteria already set: it only decides what
  a new school starts with and which wording the app uses.
- **Open:** whether a school can mix disciplines (an arts centre with dance and music). Proposal: one
  discipline per school, `other` for mixed ones (it gets general wording and a general criteria list),
  and each school edits its criteria anyway.

### 2. Defaults that follow the discipline

**Solo evaluation criteria** (`evaluation_criterion.key`, named by the app). A new school starts with
its discipline's list; the director edits it as today. Proposed lists (**Open:** confirm or change):

| Discipline | Default criteria |
|---|---|
| aerial | technique, expression, musicality, precision, presence, strength, flexibility, posture, safety, memory, costume (today's eleven) |
| dance | technique, expression, musicality, precision, presence, flexibility, posture, memory, costume, coordination |
| circus | technique, expression, presence, strength, flexibility, safety, precision, memory, costume |
| music | intonation, rhythm, interpretation, technique, reading, memory, presence, dynamics |
| theatre | voice, diction, body expression, character, memory, presence, stage movement, costume |
| visual arts | technique, composition, colour, originality, use of materials, finish, concept |
| other | technique, expression, presence, memory, progress |

New keys need their names in `eval.c.*` (es and en) and in the database check on `key`.

**Teacher-rating questions.** The ten stay the same for every school (the averages compare across
time), but the wording that depends on the discipline follows it:

- `reviews.h.safety`: aerial and circus, "¿Calientan, usan colchonetas y te cuida en los aparatos?";
  dance, "¿Calientan y te cuida para no lastimarte?"; music, "¿Te cuida la postura y la voz?";
  theatre, "¿Calientan y te cuida la voz y el cuerpo?"; visual arts and other, "¿Te enseña a usar los
  materiales sin riesgos?".
- **Open:** whether a discipline can leave a question out (none today: the database asks for all ten).
  Proposal: keep all ten everywhere, with the reworded line; simpler and every school's results compare.

**Examples in forms:** `showcase.pieceHint` and `pack.namePlaceholder` get one example per discipline
("Por ejemplo: Telas, Aro" / "una canción, el instrumento" / "un monólogo, la escena" / "la obra").

### 3. Neutral wording elsewhere

- `app.tagline`: "Escuelas de arte: clases, asistencia, pagos y funciones" (sign-in screen).
  **Open:** final wording.
- Review every text for "aéreo", "aparato", "colchoneta", "telas", "aro", "trapecio" outside the
  discipline-dependent keys (the list above is all of them today).
- The words of the domain already fit: "función" and "bloque" work for a recital, a play or an
  exhibition opening. **Open:** whether visual-arts schools want "exposición" instead of "función"
  (proposal: no, "función" covers the yearly show; a visual-arts school can still name it "Exposición
  de fin de año").

### 4. The prototype

- Keep Helios and Colibrí (aerial: Helios is the real first school).
- **Open:** add a second sample school of another discipline (proposal: a music school, "Escuela de
  Música Allegro", with a few classes, students and a recital), so a demo shows Lyra isn't only aerial.
  It would come from `src/mock/`, with its own criteria and wording.

## The work, in order

1. **Database** (one migration, tested locally first, pushed with the owner's approval):
   - `school.discipline` (an enum or a checked text; existing schools `aerial`);
   - `private.default_criteria(school)` picks the list by the school's discipline;
   - the `evaluation_criterion.key` check gains the new keys;
   - `admin_create_school(…, discipline)` and the edit-details function take it.
   - Tests: a school of each discipline starts with its list; changing the discipline leaves its
     criteria alone; only the admin sets it.
2. **Texts:** `discipline.*`, the new `eval.c.*` keys, the per-discipline variants of
   `reviews.h.safety`, `showcase.pieceHint`, `pack.namePlaceholder`, and the new `app.tagline`, in
   Spanish and English.
3. **Screens:**
   - Admin › Register a school and Edit details: the discipline dropdown.
   - The teacher-rating form, the solo's act field and the package name field read the school's
     discipline for their wording.
   - The live app loads `school.discipline` with the school (`load.ts`), the prototype's schools get one.
4. **Prototype:** the second sample school, if approved.
5. **Docs:** `CLAUDE.md` (intro, data model, rule 28's defaults, the admin panel), the privacy notice
   only if wording about the schools changes (it doesn't name aerial today).
6. **Check:** Chrome at phone and desktop size, every role, a school of each discipline (criteria,
   wording, the rating form), stress data; database tests; build.

## Not in this plan

- Per-discipline features (a music school's instrument loans, a visual-arts school's materials
  fees): only if a school asks.
- Translating what people type: see `future-improvements.md`.
- Changing anything for existing schools beyond `discipline = aerial`.

## Open decisions (summary)

1. One discipline per school, `other` for mixed ones?
2. The default criteria lists per discipline (the table above).
3. All ten teacher-rating questions everywhere, with the reworded safety line?
4. The new tagline.
5. "Función" for every discipline?
6. A second sample school (music) in the prototype?
