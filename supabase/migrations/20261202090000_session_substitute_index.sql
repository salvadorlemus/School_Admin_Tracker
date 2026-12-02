-- Who reads a student's card (rule 19) asks, for each card and each class, whether the teacher covers
-- one of its sessions today as a substitute. Without an index on the substitute, that scanned every
-- session for every card: a teacher's cards took seconds and the app's load timed out. Few sessions
-- have a substitute, so a partial index keeps it small.
create index if not exists session_substitute_idx on session (substitute_id) where substitute_id is not null;
