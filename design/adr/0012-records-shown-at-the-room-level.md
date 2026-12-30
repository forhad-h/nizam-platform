# 0012. What a room shares is written at the room's level

Status: Accepted (Plan 16)

## Context
Reviews and plans live in the room's document, which everyone in the room reads. An operator writing one may be cleared higher than the room.

## Decision
When the app fills shared text from the record (an after-action review), it asks for the record as someone cleared only to the room's level would see it: fields above it withheld, entries labelled above it left out and counted.

## Consequences
- A higher-cleared writer can't leak into a lower room by pressing a button.
- The shared text can be thinner than what the writer sees; the count says how much was left out.
