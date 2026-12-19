import type { JWTPayload } from "jose";

/** Who an operator is, taken from a verified access token. */
export interface Identity {
  /** Keycloak user id: stable for the life of the account. */
  sub: string;
  username: string;
  /** Display name ("Amira Haddad"), falling back to the username. */
  name: string;
  email: string | null;
  /** Realm roles: "viewer", "operator", "supervisor". The Cerbos policies decide what they allow. */
  roles: string[];
  /**
   * Authorization attributes (Plan 05), from the operator's Keycloak user
   * attributes. Missing claims stay empty, and the policies refuse what they
   * can't check.
   */
  clearance: string | null;
  /** Regions the operator covers; "*" means all. */
  regions: string[];
  /** Compartments the operator is read into, e.g. "air". */
  needToKnow: string[];
  /** When the token stops being valid, in epoch milliseconds. */
  expiresAt: number;
}

const strings = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());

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
    clearance: str(claims.clearance) ?? null,
    regions: strings(claims.regions),
    needToKnow: strings(claims.need_to_know),
    expiresAt: claims.exp * 1000,
  };
}
