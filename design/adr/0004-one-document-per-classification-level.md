# 0004. One collab document per classification level ("no read up")

Status: Accepted (Plan 06a)

## Context
A Yjs document reaches every client that opens it whole, so it can't hide some annotations from some readers.

## Decision
A room's own document holds annotations labelled up to the room's classification. Anything labelled higher goes into a separate layer document per level (`map-<room>.<level>`), which only operators cleared for that level may open. The collab server removes a new annotation labelled above its document and puts back a label raised above it.

## Consequences
- An operator's browser never receives what they aren't cleared for.
- The web app joins several documents per room and merges them on screen.
- Everything that copies a document (replay, bundles, offline copies) works per document and inherits the rule.
