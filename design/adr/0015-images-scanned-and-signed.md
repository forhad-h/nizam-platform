# 0015. Container images are scanned, carry an SBOM and are signed without keys

Status: Accepted (Plan 18); the same approach as Ibn Majid, Haytham, Ibn Sina and al-Idrisi

## Context
Nizam had one image, the fusion service, built by docker compose; the API, collab server and web app ran only from source. A deployment needs images, and a deployment should run only images this repository built, without known fixable vulnerabilities. The four sibling platforms settled on one way to do this in CI, and nothing for it is in bayt-al-hikma, so Nizam copies their scripts rather than inventing another.

## Decision
- Three images: `nizam-services` (the API and the collab server from one image, run from TypeScript with tsx as in development; the collab server by starting in `apps/collab`), `nizam-web` (the production build served with `next start`) and `nizam-fusion`. Each takes the base image's security updates at build time and, for the Node images, drops npm.
- `scripts/image-scan.sh` runs Trivy in a container: it writes a CycloneDX SBOM for each image and fails on any HIGH or CRITICAL vulnerability with a fixed version available. Reviewed exceptions go in `.trivyignore`, each with a reason and a date to look again.
- `scripts/image-sign.sh` pushes each image to a registry inside the CI job, signs it by digest and attests its SBOM with Sigstore's keyless signing (a short-lived certificate for this repository's GitHub Actions workflow, so there is no key to keep), then verifies both as a deploy would: from this repository's workflows, not another's, and an unsigned copy is refused.

## Consequences
- A vulnerable dependency or base image stops the merge until it is updated or a reviewed exception is written down.
- Publishing the images to a real registry (GHCR) for a release, and an admission policy that lets only signed images run, come with the deployment charts, which wait on the tools for them.
- The web image carries the web app's full production dependencies (about 1.6 GB); Next's standalone output would shrink it, at the cost of changing how `next start` runs in the browser tests.
