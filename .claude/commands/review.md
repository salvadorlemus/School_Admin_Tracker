---
description: Review a diff against the Kokoasoft checklist, in a fresh context
argument-hint: [branch, commit range or PR; default: uncommitted changes]
---

## Objective
Review the changes in: $ARGUMENTS (if empty, the uncommitted changes plus the current branch against the
main branch).

## Constraints
- Run this review as a fresh subagent that didn't write the code; a session tends to defend its own
  work (`CODE-GUIDELINES.md` A5). If you did write it in this session, say so at the top.
- Read-only: report, don't fix, unless the owner asks.
- Cite the file and line for every finding. Skip what the linter and formatter catch. If nothing is
  wrong, say so plainly.

## Process
1. Read the diff and enough surrounding code to judge it; read the task or PR description if there is
   one.
2. Review in this order: correctness, regressions, security, accessibility, conventions, tests,
   maintainability, using the checklist in `CODE-GUIDELINES.md` B9 (and `UI-UX-GUIDELINES.md` section 14
   for UI changes, `PRIVACY-GUIDELINES.md` section 12 for personal data).
3. Run the build, type check and tests; note the result.

## Deliverable
```
Verdict: approve / changes needed / blocked, in one line
Findings (most severe first):
| # | Severity (blocker / major / minor) | File:line | Issue | Why it matters | Suggested fix |
Checks run: <commands and results>
Not verified: <what and why>
```
