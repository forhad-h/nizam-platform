import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { createTokenVerifier, type TokenVerifier } from "./verifier";

/**
 * A stand-in for Keycloak in tests: signs access tokens shaped like the
 * demo realm's, with a key the matching verifier trusts.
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
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  const jwks = createLocalJWKSet({ keys: [jwk] });

  return {
    issuer,
    verifier: (audience) => createTokenVerifier({ issuer, audience, jwks, clockToleranceSec: 0 }),
    async token(opts = {}) {
      const now = Math.floor(Date.now() / 1000);
      const given = opts.givenName ?? "Amira";
      const family = opts.familyName ?? "Haddad";
      return new SignJWT({
        typ: "Bearer",
        azp: "nizam-web",
        preferred_username: opts.username ?? "amira",
        given_name: given,
        family_name: family,
        name: `${given} ${family}`,
        email: `${opts.username ?? "amira"}@nizam.local`,
        realm_access: { roles: opts.roles ?? ["operator"] },
        ...(opts.clearance === null ? {} : { clearance: opts.clearance ?? "SECRET" }),
        regions: opts.regions ?? ["*"],
        need_to_know: opts.needToKnow ?? ["air", "maritime"],
        ...opts.extra,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key", typ: "JWT" })
        .setIssuer(issuer)
        .setSubject(opts.sub ?? "user-amira")
        .setAudience(opts.audience ?? ["nizam-collab", "nizam-api"])
        .setIssuedAt(now)
        .setExpirationTime(now + (opts.ttlSec ?? 300))
        .sign(privateKey);
    },
  };
}
