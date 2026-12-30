# 0006. One server polls, browsers watch over Server-Sent Events

Status: Accepted (Plan 02)

## Context
Upstream feeds have strict quotas (anonymous OpenSky allows about 400 requests a day), and every operator needs the same live picture.

## Decision
The API polls each feed once on a schedule, honours rate limits, and fans the latest picture out over Server-Sent Events, filtered for each operator by what they may see. The stream is read with `fetch` so the token stays out of URLs, and it ends when the token expires.

## Consequences
- Feed use doesn't grow with the number of operators.
- One API instance holds the poller; running several needs a broker or a leader (planned with Plan 07 and multi-region work).
