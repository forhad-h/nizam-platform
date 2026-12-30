# 0003. Yjs documents are the source of truth for the shared map

Status: Accepted (Plan 01)

## Context
Operators draw on one map at once, sometimes offline, and must never lose each other's work or need a lock.

## Decision
Each room's map is a Yjs document, served by Hocuspocus and persisted to Postgres. In the same transaction the collab server rewrites a PostGIS projection (`map_annotations`) so the backend can query shapes with SQL (geofences, replay) without reading CRDT bytes. Plans, reviews, criteria and scores live in the same document.

## Consequences
- Concurrent edits merge without conflicts, offline edits merge on reconnect, and a bundle can be imported twice.
- The server must check changes after the fact (who may change what, which labels fit), since a CRDT accepts any update; the collab server puts back what isn't allowed.
- Anything that needs a single order (decisions, the audit log) lives outside the document (0007, 0008).
