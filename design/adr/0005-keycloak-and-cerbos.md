# 0005. Keycloak for identity, Cerbos for access rules

Status: Accepted (Plans 03 and 05)

## Context
The README names both Cerbos and OPA. Access depends on roles, clearance, region and need-to-know, per room, layer, track and audit log.

## Decision
Keycloak (OIDC, code flow with PKCE) signs operators in; the token carries clearance, regions and need-to-know. Cerbos decides access with policies in `infra/cerbos/policies` (rooms, tracks, the audit log). Every API route and every collab connection checks both; no decision from Cerbos means no access.

## Consequences
- Access rules are data, reviewed and tested as policies, not code scattered through handlers.
- Two services must run; when Cerbos is unreachable the API answers 503 rather than guessing.
- OPA stays an option for infrastructure policy (for example Kubernetes admission), not for the app.
