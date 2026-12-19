import { describe, expect, it } from "vitest";
import { createTestIssuer } from "./testing";
import { AuthError, bearerToken, identityFromClaims } from "./index";

describe("token verifier", async () => {
  const issuer = await createTestIssuer();
  const verifier = issuer.verifier("nizam-api");

  const rejects = async (token: string | null, code: AuthError["code"]) => {
    const err = await verifier.verify(token).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe(code);
  };

  it("accepts a signed access token and returns the operator", async () => {
    const id = await verifier.verify(await issuer.token({ sub: "u1", username: "bilal", givenName: "Bilal", familyName: "Qureshi" }));
    expect(id).toMatchObject({ sub: "u1", username: "bilal", name: "Bilal Qureshi", email: "bilal@nizam.local", roles: ["operator"] });
    expect(id.expiresAt).toBeGreaterThan(Date.now());
  });

  it("rejects missing, expired, wrong-audience and tampered tokens", async () => {
    await rejects(null, "missing");
    await rejects(await issuer.token({ ttlSec: -60 }), "expired");
    await rejects(await issuer.token({ audience: "nizam-collab" }), "invalid");
    await rejects(await issuer.token({ extra: { typ: "ID" } }), "invalid");
    const token = await issuer.token();
    const [h, p, s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), sub: "someone-else" })).toString("base64url");
    await rejects(`${h}.${forged}.${s}`, "invalid");
  });

  it("rejects tokens from another issuer", async () => {
    const other = await createTestIssuer("http://evil.test/realms/nizam");
    await rejects(await other.token(), "invalid");
  });
});

describe("helpers", () => {
  it("reads bearer headers", () => {
    expect(bearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(bearerToken("bearer  x ")).toBe("x");
    expect(bearerToken("Basic abc")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });

  it("falls back from name to given/family name to username", () => {
    expect(identityFromClaims({ sub: "a", exp: 1, given_name: "Chen", family_name: "Wei" }).name).toBe("Chen Wei");
    expect(identityFromClaims({ sub: "a", exp: 1, preferred_username: "dana" }).name).toBe("dana");
    expect(() => identityFromClaims({ exp: 1 })).toThrow();
  });

  it("reads the authorization claims, leaving missing ones empty", () => {
    const id = identityFromClaims({ sub: "a", exp: 1, clearance: "SECRET", regions: ["strait-north", " "], need_to_know: "air" });
    expect(id).toMatchObject({ clearance: "SECRET", regions: ["strait-north"], needToKnow: ["air"] });
    expect(identityFromClaims({ sub: "a", exp: 1, clearance: 3, regions: [1] })).toMatchObject({ clearance: null, regions: [], needToKnow: [] });
  });
});
