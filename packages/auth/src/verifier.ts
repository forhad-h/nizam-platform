import { createTokenVerifier as sharedVerifier, type TokenVerifierOptions as SharedOptions } from "bayt-al-hikma/auth";
import { operatorIdentity, type Identity } from "./identity";

// The token check itself is shared by the five platforms (bayt-al-hikma/auth,
// first written here): signature, issuer, audience, expiry, access tokens only.
export { AuthError, bearerToken, discoveredJwks, type AuthErrorCode } from "bayt-al-hikma/auth";

/** Keycloak realm used by `docker compose up` (see infra/keycloak). */
export const DEFAULT_ISSUER = "http://localhost:8080/realms/nizam";

/** Audiences the demo realm puts in access tokens, one per service. */
export const AUDIENCES = { collab: "nizam-collab", api: "nizam-api" } as const;

export interface TokenVerifierOptions extends Omit<SharedOptions, "audience"> {
  /** This service's audience; the token's `aud` must include it. */
  audience: string;
}

export interface TokenVerifier {
  readonly issuer: string;
  readonly audience: string;
  /** Resolves to the operator's identity, or rejects with an AuthError. */
  verify(token: string | null | undefined): Promise<Identity>;
}

/** The shared verifier, answering with Nizam's operator identity. */
export function createTokenVerifier(opts: TokenVerifierOptions): TokenVerifier {
  const shared = sharedVerifier(opts);
  return {
    issuer: shared.issuer,
    audience: opts.audience,
    verify: async (token) => operatorIdentity(await shared.verify(token)),
  };
}

/** OIDC_ISSUER from the environment, or the local Keycloak. */
export function issuerFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (env.OIDC_ISSUER || DEFAULT_ISSUER).replace(/\/$/, "");
}
