# CLAUDE.md: Lyra (art school management)

## Context

**Lyra** (`lyra.kokoasoft.com`) is an app for art schools, starting with aerial dance studios: register
students and teachers, define classes and their schedules, link students to the classes they take, and
track attendance and payments. Several schools share one app; each sees only its own people and records.
**Status (v2.4.0)**: every role runs on the live Supabase database (`src/live/`), with Helios as the first
school; any other address runs the same screens as a clickable prototype with invented data
(`src/mock/`), which the real site never shows.

- **The spec is `docs/spec.md`**: vocabulary (code uses its English column), data model, roles, the
  numbered rules the database enforces, every screen, storage, the admin panel, copy and interface
  conventions. Read the parts that touch a change before making it, and update it in the same change.
- **Stack**: Vite + React + TypeScript (strict) + `@supabase/supabase-js`; Supabase (Postgres with RLS,
  Auth, a private Storage bucket, Edge Functions `accept-invite` and `worker`, `pg_cron`); email through
  Resend from `mail.kokoasoft.com`; hosted on Render as one static site with two addresses (the app and
  `lyra.admin.kokoasoft.com`, told apart by `VITE_APP_HOST` / `VITE_ADMIN_HOST`, `src/lib/hosts.ts`).
  Approved packages beyond those: `pdfjs-dist` (terms reader), `qrcode` (check-in QR). Details:
  `docs/spec.md`, Stack.
- **Commands**: `npm run dev`, `npm run build` (type check and build), `npm run db:start`
  (local Supabase, Docker running), `npm run db:reset` (rebuild from `supabase/migrations/`),
  `npm run test:db` (pgTAP tests in `supabase/tests/database/`). Production pushes:
  `npx supabase db push --remote` (dry run first, owner's approval).
- **Layout**: screens in `src/screens/` (by role; shared pieces in `src/screens/shared/`), UI components
  in `src/ui/`, tokens and styles in `src/styles/app.css`, texts in `src/data/texts.es.json` and
  `texts.en.json` through `t()`, data-key labels in `src/screens/shared/labels.ts`, live data and writes in
  `src/live/` (`load.ts`, `actions.ts`, `files.ts`), migrations in `supabase/migrations/` with a tested
  rollback each in `supabase/rollbacks/`, operations (settings, releasing, going back) in
  `docs/operations.md`.
- **Test accounts**: `docs/test-accounts.md`; passwords in `.env.test.local` (never in git).

## Objective (current)

Helios starts using Lyra for real: every rule enforced and tested in the database, every screen
reading live data, nothing half-saved. Ideas for later: `docs/future-improvements.md`; a ready, not
scheduled plan to move files to Cloudflare R2: `docs/r2-migration-plan.md`.

## Constraints specific to this project

- Law and privacy: Mexico's LFPDPPP; each school is responsible for its people's data and Kokoasoft
  processes it. Retention: rule 21 (3 months after a student leaves); minors with their own account from
  14 unless a school changes it (rule 29); providers: Supabase, Render, Cloudflare (DNS, email routing),
  Resend. Legal details in `src/lib/legal.ts`.
- Smallest supported width: 320px (phones are designed at 390px first).
- Never put the secret / service_role key in the app.
- Exceptions to the shared guidelines: a refused change shows the database's own message as it is, by
  the owner's choice, not a translated one (UI-UX section 10).

## Process and escalation

- A new migration changes production: the owner approves each push, after a dry run; push it before
  the app that needs it deploys, and keep it working with the live app. Never edit a migration that has
  run; unpushed ones can still change. Each new migration gets a rollback in `supabase/rollbacks/`,
  tested by comparing the schema before and after (`supabase/rollbacks/README.md`).
- Every rule that lives in the database gets a pgTAP test, run as each role it applies to, inside a
  transaction that's rolled back.
- New tables and functions start from no privileges, then grant exactly what's needed.

## Validation

- `npm run build` and `npm run test:db` pass.
- UI changes are checked in Chrome with the test accounts on the local copy (`.env.development.local`
  points dev at it), at the sizes in UI-UX section 13; data changes are walked with a brand-new school.
- The app's own error log (admin panel, Usage) shows what failed in production.

## Working conventions

- **The live app** (`src/live/`): signing in with a real login loads what that person may see
  from Supabase into the same shapes the prototype uses (`load.ts`), so the screens read it unchanged;
  signing in (or opening the page signed in) goes straight to the first screen, which shows a
  skeleton (`LoadingScreen`) until that first load is in (`LIVE.loading`);
  the screens' changes are sent to the database (`actions.ts`) and everything reloads after each one
  (two rounds to the server: every table at once, then the database's computed answers at once; changes
  close together share one reload). An open app also reloads when it comes back into view after a
  minute or more away, and every ten minutes while in view (`src/live/refresh.ts`), so others' changes
  reach it; hidden, it asks nothing,
  so a refused change comes back as it was (shown at the bottom; the database's own message, as it
  is, by the owner's choice). Every role is wired: the director's and teacher's screens and changes,
  the student's and guardian's (classes, enrolling, check-in, uploads, card, tickets, ratings), the
  registration (card and terms, and an own-account minor waiting for consent), the invitation link
  (`#/invite/{token}`), the guardian's consent (`#/consent/{token}`), the door, the admin panel, and
  the export. The links without a login go through the `accept-invite` Edge Function. Helios's data is `supabase/seed.sql`; on a Helios that already has its setup,
  `supabase/scripts/helios_sample.sql` adds the students and two months of history (`docs/test-accounts.md`).
- **The prototype** runs in this app with invented data from `src/mock/` (an aerial dance studio,
  Estudio Aéreo Colibrí, and its sister schools, plus Helios in `src/mock/helios.ts`: a real
  studio's schedule, prices and teacher pay, with invented students whose two months of attendance and
  payments are generated from their plans; the prototype's teacher (Mariana Alvarez) and director (Ana
  Torres) work there; remove it as screens read Supabase); its sessions cover November and December, the months the calendars show. The director's changes (the calendar's, reassigning and deactivating teachers, adding and
  archiving rooms, ending enrollments, deactivating students, new prices and terms, confirming or
  rejecting screenshots, the teacher pay rule and teacher payments), a teacher confirming or
  disputing a payment, a student leaving a class and the admin enabling, disabling or deleting a school
  apply to that data until the page reloads, and post on the
  board as the database would (`src/mock/changes.ts`). On the real site the prototype's shortcuts, sample flows and invented screens are off (`onProductionHost`). Opening it as `/?stress#/...` (never on the real site) adds stress data (7 schools, a teacher and a student in
  all of them, a guardian with 7 children (one in four schools, another in three), 50 more students, very long names and texts) to test that
  screens hold: long text ends in … or wraps inside its card, never past it. Long lists grow
  tools as they grow: a search (behind a magnifier button, beside the tabs or dropdown of that list, since
  searching is occasional) above more than about ten teachers, rooms or classes (Plan also gets
  a row of day initials), a class picker (text with ▾) for a teacher with more than three classes (each
  class shows a few students and a button for the rest), the dashboard's first six to-dos with the rest
  in a popup (opened from the list's last row, as "see N more" rows are everywhere), boards ten posts at a time (three per school while all of a student's schools show),
  and long change histories in a box that shows five at a time. The Claude Design canvas in the
  brief is from before and no longer updated; the app is the reference for the screens.
- IDE: JetBrains Rider; keep the project openable as a plain folder, and don't commit editor files.

## Shared guidelines

Kokoasoft's shared guidelines apply here; this file wins where they differ. Roles and handoffs:
CODE-GUIDELINES.md A7 (role files in `../ClaudeCommonFiles/roles/`); the `/plan`, `/review`, `/debug` and
`/ship-check` commands are in `.claude/commands/`.

@../ClaudeCommonFiles/CODE-GUIDELINES.md
@../ClaudeCommonFiles/UI-UX-GUIDELINES.md
@../ClaudeCommonFiles/PRIVACY-GUIDELINES.md
@../ClaudeCommonFiles/kokoasoft-emails.md
