# 0007. A hash-chained, append-only audit log in Postgres

Status: Accepted (Plan 15)

## Context
Supervisors must be able to show who did what, and that the record wasn't changed afterwards.

## Decision
Every API request and every map opened, renewal refused or change put back goes into `audit_log`, where each row's hash covers the previous row's hash and its content (the chain from `bayt-al-hikma/audit`). A trigger refuses updates, deletes and truncation; one advisory lock orders writers. Entries are also sent to the shared monitoring setup (0011), but the table stays the record.

## Consequences
- Changing, removing or reordering a row shows up when the chain is checked (`pnpm audit:verify`, the audit screen).
- Writes are queued so a slow database never holds up a request, which means entries can lag a moment behind the action.
