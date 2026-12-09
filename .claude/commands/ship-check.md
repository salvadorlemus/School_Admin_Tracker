---
description: Go / no-go readiness check before a release or deploy
argument-hint: [version or target environment]
---

## Objective
Decide whether the current branch is ready to release or deploy: $ARGUMENTS

## Process
1. Act as the QA Specialist: read `../ClaudeCommonFiles/roles/qa-specialist.md` (relative to the project
   root) and follow its "Release readiness" section. Run this as a fresh subagent if this session wrote
   the code being shipped.
2. Check every item there, with evidence. Read and run checks only: don't deploy, push migrations, tag or
   merge.

## Deliverable
The release form of the QA deliverable: GO / NO-GO, blockers first, one row per item, and the owner
decisions needed.
