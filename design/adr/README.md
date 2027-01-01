# Architecture decision records

Each record says what was decided, why, and what it costs, so a later change can see what it would undo. Records are not rewritten: a decision that changes gets a new record that supersedes the old one.

| # | Decision | Status |
|---|---|---|
| [0001](0001-build-standalone-feed-interface.md) | Build standalone, behind one feed interface | Accepted |
| [0002](0002-shared-code-in-bayt-al-hikma.md) | Shared code lives in bayt-al-hikma | Accepted |
| [0003](0003-yjs-documents-source-of-truth.md) | Yjs documents are the source of truth for the shared map | Accepted |
| [0004](0004-one-document-per-classification-level.md) | One collab document per classification level ("no read up") | Accepted |
| [0005](0005-keycloak-and-cerbos.md) | Keycloak for identity, Cerbos for access rules | Accepted |
| [0006](0006-one-poller-many-watchers.md) | One server polls, browsers watch over Server-Sent Events | Accepted |
| [0007](0007-hash-chained-audit-log.md) | A hash-chained, append-only audit log in Postgres | Accepted |
| [0008](0008-decisions-outside-the-crdt.md) | Decisions on plans are recorded outside the CRDT | Accepted |
| [0009](0009-offline-copies-on-the-device.md) | Offline copies on the device, wiped on sign-out | Accepted |
| [0010](0010-signed-air-gap-bundles.md) | Air-gap transfer by signed bundles, merged under the usual rules | Accepted |
| [0011](0011-shared-monitoring-through-the-collector.md) | Monitoring through the shared OpenTelemetry Collector | Accepted |
| [0012](0012-records-shown-at-the-room-level.md) | What a room shares is written at the room's level | Accepted |
| [0013](0013-deck-gl-over-maplibre-for-3d-and-dense-layers.md) | deck.gl over MapLibre for dense and 3D layers, not Cesium | Accepted |
| [0014](0014-collab-servers-share-maps-through-postgres.md) | Collab servers share maps through Postgres, not Redis | Accepted |
| [0015](0015-images-scanned-and-signed.md) | Container images are scanned, carry an SBOM and are signed without keys | Accepted |
