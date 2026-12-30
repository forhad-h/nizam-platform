# 0010. Air-gap transfer by signed bundles, merged under the usual rules

Status: Accepted (Plan 14)

## Context
Sites that are never connected still need each other's maps and picture, carried by hand or through a data diode.

## Decision
A room supervisor exports a bundle: the room's documents they may open and, if asked, recent aircraft history, marked with the highest level in it and signed with the site's Ed25519 key. The receiving site accepts only bundles signed by keys it was told to trust, unchanged since, and marked no higher than the importer's clearance; documents merge as Yjs updates under the collab server's checks, and reports already held are skipped.

## Consequences
- Imports are safe to repeat and to apply in any order.
- Keys are configured per site (`pnpm bundle:keygen`); without them a development server trusts only itself.
- Shapes arrive as the importer's, so the original author isn't carried across.
