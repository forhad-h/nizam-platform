# 0008. Decisions on plans are recorded outside the CRDT

Status: Accepted (Plan 11)

## Context
Plans (courses of action) are written together in the Yjs document, but an approval must say exactly what was approved, by whom and when, and can't be merged away.

## Decision
Submissions, approvals and rejections go to Postgres (`coa_decisions`) through the API, with the plan's content and its digest at that moment. A supervisor other than the author decides. If the plan changes after a decision, the screen says so, and the record keeps the version decided on.

## Consequences
- Decisions have a single order and can't be edited by anyone with drawing rights.
- The API must read the plan as the collab server last saved it, so a decision can wait a few seconds for a save.
