# Moving Lyra's files to Cloudflare R2: plan

**Status: not scheduled.** Lyra keeps its files in Supabase Storage as it is today. This plan is ready
for the day there's a reason to move (see *When to do it*). Written 2026-12-09, against V2.2.1 and
migrations up to `20261209150000`; re-check the file list below before starting, since later work may
have touched storage.

## Decision this plan supports

Move Lyra's private files (card, family and staff photos, payment screenshots, terms PDFs, paper
consent forms, teacher payment receipts, school logos) from Supabase Storage to a Cloudflare R2 bucket,
without changing who may upload or open each file, and without losing any file.

## When to do it

Any one of these is a reason; none applies today (production holds 8 files, about 2 MB):

- Supabase Storage costs or limits start to matter (the plan's storage, or download bandwidth from
  screenshots and photos).
- Kokoasoft wants every app's files in one place (the vet clinic and NutriAlex already on R2).
- A feature needs something R2 offers and Supabase Storage doesn't.

## How R2 will be set up for Kokoasoft (also for the other apps)

- One Cloudflare account; **one bucket per app and environment**: `lyra-prod`, `lyra-dev` (and
  `vetclinic-prod`, `nutrialex-site`…). Billing and the free allowance are shared by the account.
- **One API token per bucket**, scoped to that bucket only, held by that app's server (Supabase Edge
  Function secrets). A leaked Lyra key never reaches another app's customers.
- Lyra's bucket is **private**: no public access, no public custom domain. Every read is a short-lived
  signed link.
- Check R2's current prices, free allowance and data-location options before creating the buckets
  (not verified in this plan).

## What Lyra relies on today (the parts that change)

Supabase Storage lets the **database** decide everything about files. R2 can't run database rules, so
each of these needs a new home:

| Today (Supabase Storage) | Where it lives now | In R2 |
|---|---|---|
| Who may upload to a path (the path's owner) | `private.file_uploadable` policy on `storage.objects` (`20261209150000_upload_paths_and_cleanup.sql`) | An Edge Function checks the same rule, then returns a short-lived signed upload URL for that exact path |
| Who may open a file (whoever may read its row) | `private.file_readable` policy (`20261125050000_payments_storage.sql`, `20261204100000_own_account_minors.sql`) | An Edge Function checks the row the same way, then returns a short-lived signed download URL |
| "Uploaded before its row" checks (screenshots, terms, consent forms, receipts) | `private.file_present` reads `storage.objects` (`20261209120000`, `20261209150000`); `private.terms_saved` reads it directly (`20261209110000`, line 78) | An `uploaded_file` table the upload function writes once R2 confirms the object (HEAD), which `file_present` reads instead |
| No file is ever replaced | No update policy on `storage.objects` | Upload URLs only for new random names; the function refuses a path that already exists |
| Deleting a student's files, and the daily sweep of files nobody points at | `private.delete_student_data` and `private.sweep_unused_files` list `storage.objects` (`20261209150000`) | They list `uploaded_file` instead; the worker deletes from R2 |
| Deleting the queued files | `worker` Edge Function, `db.storage.from('lyra').remove` (`supabase/functions/worker/index.ts:83-88`) | The worker calls R2's delete with its token |
| A school's files on deleting the school | Prefix delete (`20261125100000_invitations.sql`) | The worker lists and deletes the school's prefix in R2 |
| The terms PDF attached to invitation emails | `accept-invite` downloads it (`supabase/functions/accept-invite/index.ts:58`) | Downloads from R2 with the token |
| Uploads from the app | `src/live/files.ts:29` (`uploadFile`), `src/live/actions.ts:68` (terms), `:508` (paper consent), `src/screens/student/LiveStudent.tsx:194` (screenshots) | One helper: ask the function for an upload URL, `PUT` the file, then confirm |
| Opening files in the app | `src/live/files.ts:74` (`fileUrl`, signed links) | `fileUrl` asks the function for a signed download URL (same one-hour cache) |
| Downloads inside the app | `src/live/exportData.ts:38` (export), `src/screens/entry/LiveRegister.tsx:322` (terms reader) | Fetch through a signed download URL |
| Bucket limits (10 MB, jpeg/png/webp/pdf) | Supabase bucket settings | The upload function checks size and type before signing; the signed URL fixes the content type |
| Storage counted per school (admin panel) | `admin_usage()` sums `storage.objects` (`20261125080000_platform_jobs.sql`, line 94) | Sums `uploaded_file` sizes |

What doesn't change: paths stay exactly as they are (`{school}/cards/{student}/{id}.jpg`…), every row
keeps its path column, the path CHECK constraints stay, and the screens don't change.

## Options

| Option | How it works | Pros | Cons | Effort | Reversibility |
|---|---|---|---|---|---|
| A. Stay on Supabase Storage (today) | Nothing changes | Rules stay in the database; nothing to build | Supabase's storage pricing and limits | None | n/a |
| **B. R2 behind one Edge Function (recommended)** | A `files` Edge Function signs uploads and downloads after the same checks; an `uploaded_file` table replaces `storage.objects` for the database | Same rules and paths; one place that holds the R2 token; screens unchanged | A function call before each upload and each first view; rules now in two places (database rows plus the function), so both need tests | About 2 to 3 days of work in slices | High: keep Supabase Storage until the switch, copy back if needed |
| C. R2 with a public bucket and secret names | Files public at unguessable URLs | Simplest | Anyone with a link sees health-adjacent photos and screenshots forever; breaks the privacy rules | Low | Low (links leak) |

Option C is ruled out (`PRIVACY-GUIDELINES.md`, section 4; `CODE-GUIDELINES.md`, B5 "Files").

## Recommendation

Option B, when one of *When to do it* applies. It keeps every current rule and path, so the database
tests, rollbacks and screens mostly stand; the new risk is concentrated in one Edge Function, which gets
its own tests. Would change if Supabase adds R2 as a native Storage backend (then it's a setting, not a
project).

## Plan (slices, each shippable and reversible on its own)

Each slice: built and tested locally first, the migration pushed with the owner's approval before the
app that uses it, a Security Engineer review for slices 2 to 4 (they change who can reach files).

| # | Slice | Done when | Verified by | Rollback |
|---|---|---|---|---|
| 1 | Create `lyra-dev` and `lyra-prod` buckets, private, CORS limited to the app's origins; one scoped token each, stored as Edge Function secrets (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`) | A test object can be put and read with the token, and not without it | A script run by the owner (no secrets in chat) | Delete the buckets and token |
| 2 | Migration: `uploaded_file` table (path, size, content type, uploaded_by, uploaded_at), RLS on, no client grants; `file_present`, `terms_saved`, `delete_student_data`, `sweep_unused_files`, `admin_usage` and the school deletion's prefix query read it **and** `storage.objects` (both stores during the move) | All database tests pass; new tests for each function reading the table | `npm run test:db`; rollback script run locally and the schema compared | Its `.down.sql` |
| 3 | `files` Edge Function: `sign-upload` (runs `file_uploadable`, size and type, refuses an existing path), `confirm` (HEADs R2, writes `uploaded_file`), `sign-download` (runs `file_readable`); rate-limited per user; CORS allow-list | Each check has a test: allowed path, refused path, another school's path, deep path, wrong type, too big, replay | Function tests plus calls as each test account on the local stack | Undeploy the function |
| 4 | App: `uploadFile` and `fileUrl` (and the terms, consent and screenshot uploads) switch to the function behind one setting (`VITE_FILES_BACKEND=r2`), Supabase Storage still the default | With the setting on, every upload and view works locally; with it off, nothing changed | UI-UX section 13 browser pass on the upload and view screens; the B3 data walk | Turn the setting off |
| 5 | Worker and `accept-invite` delete and download from R2 when the file isn't in Supabase Storage | Deleting a test student removes their R2 files; an invitation attaches the terms from R2 | Local end to end with both stores | Revert the function deploy |
| 6 | Copy: a one-off script copies every object from Supabase Storage to `lyra-prod` (same paths) and writes `uploaded_file` rows; compares counts, sizes and checksums | Every object present in R2 with the same size and checksum | The script's report; spot-open files as each role | Nothing deleted yet: switch back |
| 7 | Switch production: set `VITE_FILES_BACKEND=r2` and deploy; watch uploads and views for a week | No upload or view errors in that week | Owner's check with the test accounts; error log | Set it back to Supabase and redeploy (new files since the switch copied back first) |
| 8 | Clean up, after the week and the owner's go: remove the Supabase Storage policies and code paths, keep the bucket empty, update `CLAUDE.md` (Storage), the privacy notice (R2 as a provider) and `docs/operations.md` | No reference to `storage.from` or `storage.objects` left | Search plus full test suite | Restore from the previous release (copy is still in R2) |

## Risks and mitigations

- **A permission rule drifts between the database and the function.** The function calls the database's
  own `file_uploadable` and `file_readable` (as an RPC with the user's token) instead of re-writing
  them; tests cover both sides.
- **Files uploaded during the copy are missed.** The copy runs twice (before and right after the switch),
  and both stores are readable until slice 8.
- **The R2 token leaks.** Scoped to one bucket, stored only as a function secret, rotated on any doubt
  (`CODE-GUIDELINES.md`, B5).
- **Signed links shared by someone.** Short expiry (download one hour, as today; upload a few minutes).
- **Cost surprises from operations.** Uploads and views go through signed URLs, not through the
  function's bandwidth; check R2's operation pricing against expected traffic before slice 7.

## Open questions for the owner (when the move is scheduled)

- R2 data location: no preference, or a specific jurisdiction?
- One-week watch period enough, or longer?
- Should the vet clinic and NutriAlex buckets be created at the same time (slice 1)?
