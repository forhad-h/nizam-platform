import type { JWTPayload } from "jose";

/** Who an operator is, taken from a verified access token. */
export interface Identity {
  /** Keycloak user id: stable for the life of the account. */
  sub: string;
  username: string;
  /** Display name ("Amira Haddad"), falling back to the username. */
  name: string;
  email: string | null;
  /** Realm roles, e.g. "operator". Authorization (Plan 05) decides what they allow. */
  roles: string[];
  /** When the token stops being valid, in epoch milliseconds. */
  expiresAt: number;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export function identityFromClaims(claims: JWTPayload): Identity {
  const sub = str(claims.sub);
  if (!sub) throw new Error("token has no subject");
  if (typeof claims.exp !== "number") throw new Error("token has no expiry");

  const username = str(claims.preferred_username) ?? sub;
  const fullName = [str(claims.given_name), str(claims.family_name)].filter(Boolean).join(" ");
  const realmAccess = claims.realm_access as { roles?: unknown } | undefined;
  const roles = Array.isArray(realmAccess?.roles) ? realmAccess.roles.filter((r): r is string => typeof r === "string") : [];

  return {
    sub,
    username,
    name: (str(claims.name) ?? fullName) || username,
    email: str(claims.email) ?? null,
    roles,
    expiresAt: claims.exp * 1000,
  };
}
