# Rollbacks

One script per migration, `<migration>.down.sql`, that undoes it and restores what was in force before
(earlier definitions are copied from the migration files that ran them). The CLI never runs this folder:
a rollback is run by hand, newest first, only with the owner's approval (CODE-GUIDELINES B4). A rollback
that would lose data stops instead (for example, classes still waiting for a teacher).

How they're tested: rebuild the local database to the migration before (`npx supabase db reset --version
<previous>`), record the schema; rebuild to the latest, run the rollbacks newest first, record it again;
the two must be identical (functions with their bodies, grants and settings, columns, constraints,
triggers, policies, indexes).
