import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { identityFromClaims, type Identity } from "./identity";

/** Keycloak realm used by `docker compose up` (see infra/keycloak). */
export const DEFAULT_ISSUER = "http://localhost:8080/realms/nizam";

/** Audiences the demo realm puts in access tokens, one per service. */
export const AUDIENCES = { collab: "nizam-collab", api: "nizam-api" } as const;

export type AuthErrorCode = "missing" | "invalid" | "expired" | "unavailable";

export class AuthError extends Error {
  constructor(
    readonly code: AuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface TokenVerifierOptions {
  /** OIDC issuer, e.g. http://localhost:8080/realms/nizam. */
  issuer: string;
  /** This service's audience; the token's `aud` must include it. */
  audience: string;
  /** Signing keys. Defaults to the issuer's published JWKS (found through discovery). */
  jwks?: JWTVerifyGetKey;
  /** Allowed clock skew between us and Keycloak. */
  clockToleranceSec?: number;
}

export interface TokenVerifier {
  readonly issuer: string;
  readonly audience: string;
  /** Resolves to the operator's identity, or rejects with an AuthError. */
  verify(token: string | null | undefined): Promise<Identity>;
}

/** Finds the issuer's key set through OIDC discovery, once; retried on the next call if it fails. */
function discoveredJwks(issuer: string): JWTVerifyGetKey {
  let keys: Promise<JWTVerifyGetKey> | null = null;
  const load = async (): Promise<JWTVerifyGetKey> => {
    const res = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`OIDC discovery returned ${res.status}`);
    const { jwks_uri } = (await res.json()) as { jwks_uri?: string };
    if (!jwks_uri) throw new Error("OIDC discovery has no jwks_uri");
    return createRemoteJWKSet(new URL(jwks_uri));
  };
  return async (header, token) => {
    keys ??= load().catch((err: unknown) => {
      keys = null;
      throw err;
    });
    return (await keys)(header, token);
  };
}

export function createTokenVerifier(opts: TokenVerifierOptions): TokenVerifier {
  const jwks = opts.jwks ?? discoveredJwks(opts.issuer);

  return {
    issuer: opts.issuer,
    audience: opts.audience,
    async verify(token) {
      if (!token) throw new AuthError("missing", "no access token");
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer: opts.issuer,
          audience: opts.audience,
          algorithms: ["RS256", "PS256", "ES256"],
          requiredClaims: ["exp", "sub"],
          clockTolerance: opts.clockToleranceSec ?? 5,
        });
        // Keycloak marks access tokens "Bearer"; refuse ID and refresh tokens.
        if (payload.typ !== undefined && payload.typ !== "Bearer") {
          throw new AuthError("invalid", `not an access token (typ ${String(payload.typ)})`);
        }
        return identityFromClaims(payload);
      } catch (err) {
        if (err instanceof AuthError) throw err;
        if (err instanceof errors.JWTExpired) throw new AuthError("expired", "access token expired");
        if (err instanceof errors.JOSEError) throw new AuthError("invalid", `invalid access token: ${err.message}`);
        throw new AuthError("unavailable", `cannot check token: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };
}

/** The token from an `Authorization: Bearer …` header, if there is one. */
export function bearerToken(header: string | undefined): string | null {
  const match = header?.match(/^Bearer\s+(\S+)\s*$/i);
  return match?.[1] ?? null;
}

/** OIDC_ISSUER from the environment, or the local Keycloak. */
export function issuerFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  return (env.OIDC_ISSUER || DEFAULT_ISSUER).replace(/\/$/, "");
}
