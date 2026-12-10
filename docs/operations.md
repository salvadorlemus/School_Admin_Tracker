# Operations: settings, releases and going back

## Settings (names only; values live where each says)

| Name | Where | What it is |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Render environment (and `.env.local` locally) | The project's URL and public key; bundled into the app |
| `VITE_APP_HOST`, `VITE_ADMIN_HOST` | Render environment | The app's and the admin panel's addresses (unset locally) |
| `RESEND_API_KEY` | Edge Function secrets (required) | Sends every email through Resend |
| `WORKER_SECRET` | Edge Function secrets, and the database vault as `lyra_worker_key` | Lets the `lyra-worker` cron job call the worker (`scripts/worker-secret.mjs` sets both) |
| `APP_URL` | Edge Function secrets | The app's address, for links in emails |
| `APP_ORIGINS` | Edge Function secrets (optional) | Browser origins `accept-invite` answers, comma-separated; defaults to the app and the local dev server |
| `EMAIL_FROM` | Edge Function secrets (optional) | The sender; defaults to `Lyra <no-reply@mail.kokoasoft.com>` |
| `lyra_project_url` | Database vault | The project's URL, for the worker cron job |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions by
Supabase. The service key never goes in the app.

## Releasing

1. Migrations go to production first (`npx supabase db push --remote --dry-run`, then the owner's
   approval), and each must work with the app version still live.
2. Merge, then Render deploys the app from `main`. Tag the merge commit `Vx.y.z`.
3. Before a release, run `/ship-check` (the QA role's release readiness).

## Going back

**The app**: in Render, open the service's deploys and roll back to the previous one. Check first which
app versions the database in production still works with: since migration 20261209120000 the app must
be V2.1.0 or later (it uploads files before their rows); an older app can't send payment screenshots.

**The database**: each migration since 20261208090000 has a rollback in `supabase/rollbacks/`, run by
hand, newest first, with the owner's approval. Order matters: roll the app back first to a version that
doesn't call what the rollback removes (for example, V2.0.0 and later call `create_class`), then the
database. A rollback that would lose data stops instead.

**Data**: Supabase's own backups, as the project's plan includes them (decided 2026-12-09: no other
backup for now). See and restore them in the Supabase dashboard, Database > Backups; a restore replaces
the whole database, so it's the owner's call. Files in Storage aren't part of those backups.
