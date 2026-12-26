import { createTestIssuer as sharedTestIssuer } from "bayt-al-hikma/auth/testing";
import { createLocalJWKSet, type JWK, type JWTPayload } from "jose";
import { createTokenVerifier, type TokenVerifier } from "./verifier";

/**
 * A stand-in for Keycloak in tests (the shared one from bayt-al-hikma),
 * signing tokens shaped like the demo realm's, with Nizam's attributes.
 */
export interface TestIssuer {
  issuer: string;
  /** Signs an access token for one operator. */
  token(opts?: TestTokenOptions): Promise<string>;
  verifier(audience: string): TokenVerifier;
}

export interface TestTokenOptions {
  sub?: string;
  username?: string;
  givenName?: string;
  familyName?: string;
  roles?: string[];
  /** Authorization claims; omitted from the token when null. */
  clearance?: string | null;
  regions?: string[];
  needToKnow?: string[];
  audience?: string | string[];
  /** Seconds until expiry; negative for an already-expired token. */
  ttlSec?: number;
  extra?: JWTPayload;
}

export async function createTestIssuer(issuer = "http://keycloak.test/realms/nizam"): Promise<TestIssuer> {
  const shared = await sharedTestIssuer(issuer, ["nizam-collab", "nizam-api"]);
  const jwks = createLocalJWKSet({ keys: shared.jwks.keys as JWK[] });
  return {
    issuer,
    verifier: (audience) => createTokenVerifier({ issuer, audience, jwks, clockToleranceSec: 0 }),
    token: (opts = {}) =>
      shared.token({
        sub: opts.sub ?? "user-amira",
        username: opts.username ?? "amira",
        givenName: opts.givenName ?? "Amira",
        familyName: opts.familyName ?? "Haddad",
        email: `${opts.username ?? "amira"}@nizam.local`,
        roles: opts.roles ?? ["operator"],
        ...(opts.audience ? { audience: opts.audience } : {}),
        ...(opts.ttlSec !== undefined ? { ttlSec: opts.ttlSec } : {}),
        extra: {
          azp: "nizam-web",
          ...(opts.clearance === null ? {} : { clearance: opts.clearance ?? "SECRET" }),
          regions: opts.regions ?? ["*"],
          need_to_know: opts.needToKnow ?? ["air", "maritime"],
          ...opts.extra,
        },
      }),
  };
}
