---
description: Plan a change before writing any code
argument-hint: <what you want built or changed>
---

## Objective
Produce a reviewable plan for: $ARGUMENTS

## Constraints
- Read-only. Change no files and run nothing that writes until the owner approves the plan.
- Follow `CODE-GUIDELINES.md` A1 to A4. Base every claim about the code on files you read, and cite the
  file and line; mark anything inferred as an assumption.
- If the request prescribes a solution, check it against the problem behind it (A2). If it's a new
  feature or a design choice, take on the Senior Architect role (A7) and compare real options first.

## Process
1. Restate the outcome in one sentence and list the questions whose answers would change the plan. If
   one blocks planning, ask it and stop.
2. Gather context: the files, helpers, components and migrations involved, and the blast radius of every
   shared thing you'll touch (A1).
3. Split the work into slices that each build, pass their tests and can be reverted on their own, in
   dependency order (data and rules first, interface last). No slice depends on a later one.

## Deliverable
```
Outcome: <one sentence>
Assumptions and open questions: <bullets>
Blast radius: <shared code touched → its users, with paths>
Plan:
| # | Slice | Files | Done when | Verified by | Risk | Rollback | Role |
Needs owner approval: <dependencies, providers, migrations, scope changes (A4)>
```
End by asking for a go-ahead.
