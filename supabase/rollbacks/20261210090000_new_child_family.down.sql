-- Rollback of 20261210090000_new_child_family.sql: the way back if it has to be undone. Not a migration (the CLI never runs this
-- folder): run it by hand, newest rollback first, and only with the owner's approval (CODE-GUIDELINES B4).
-- Links it already made stay (they're the guardian's people for that child, editable from the card).
begin;

drop trigger family_for_new_child on student_card;
drop function private.family_for_new_child();

commit;
