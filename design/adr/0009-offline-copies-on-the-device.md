# 0009. Offline copies on the device, wiped on sign-out

Status: Accepted (Plan 13)

## Context
Operators lose connections in the field, and a map that goes blank loses the picture when it matters.

## Decision
Each map document an operator opens is kept in the browser (IndexedDB), per operator and document; a service worker keeps the app's pages; each room's last access answer and the last operator's name are kept beside them. Tokens are never kept. Edits made offline are sent on reconnect and checked by the collab server like any other. Signing out deletes everything; a layer the access check no longer lists loses its copy.

## Consequences
- The app opens and takes edits with no network at all.
- A device holds what its operator was cleared to see until they sign out, so devices must be handled at that level.
