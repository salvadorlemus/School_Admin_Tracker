-- New terms say what changed: the director writes a short line with the upload, and students read
-- it above the new version before accepting it (rule 13). Optional: a first version has nothing to
-- compare with.

alter table terms add column changes text
    check (changes is null or length(btrim(changes)) between 1 and 300);

comment on column terms.changes is 'What changed from the version before, in the director''s words (shown to students before they accept).';

grant insert (changes) on terms to authenticated;
