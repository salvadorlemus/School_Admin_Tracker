---
description: Find and fix the cause of a bug, with a reproduction first
argument-hint: <error message, symptom, or where and when it happens>
---

## Objective
Find the cause of this problem and fix it: $ARGUMENTS

## Constraints
- Follow "Fixing a bug" in `CODE-GUIDELINES.md` A3. Trace the code path that actually runs; don't try
  common causes one by one.
- If the full error, stack trace, environment or steps are missing, ask for them before guessing.
- Change no code until the failure is reproducible, and stop for the owner before touching production
  data or configuration (A4).

## Process
1. Restate the symptom, where it happens (local, staging, production) and since when.
2. Derive the likely conditions (inputs, state, role, timing) and write reproduction steps, most likely
   first. Turn the reproduction into a failing test when you can.
3. If it works locally but fails in production, compare runtime and dependency versions, environment
   variables (names, not values), build identity, configuration, data, timing and filename case.
4. Confirm the cause in the code (file and line), then make the smallest fix that addresses it.
5. Run the reproduction again (it must pass now) and the full test suite.

## Deliverable
```
Outcome: fixed / cause found, fix awaiting approval / blocked
Cause: <what and where (file:line), and why it produced the symptom>
Reproduction: <steps or test path; failed before, passes after>
Fix: <files changed, and why it addresses the cause rather than the symptom>
Checks: <commands and results>
Open items: <related risks, or anything not verified>
```
