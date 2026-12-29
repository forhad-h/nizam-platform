import { identityFromClaims as sharedIdentity, type Identity as SharedIdentity } from "bayt-al-hikma/auth";
import type { JWTPayload } from "jose";

/**
 * Who an operator is, taken from a verified access token: the shared identity
 * (bayt-al-hikma/auth) plus the attributes Nizam's policies check.
 */
export interface Identity extends Omit<SharedIdentity, "claims"> {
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
}

const strings = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim());

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Nizam's operator from the shared identity's claims. */
export function operatorIdentity(shared: SharedIdentity): Identity {
  const { claims, ...rest } = shared;
  return {
    ...rest,
    clearance: str(claims.clearance) ?? null,
    regions: strings(claims.regions),
    needToKnow: strings(claims.need_to_know),
  };
}

export function identityFromClaims(claims: JWTPayload, audiences?: readonly string[]): Identity {
  return operatorIdentity(sharedIdentity(claims, audiences));
}
