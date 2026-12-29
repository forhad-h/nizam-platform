import { generateSigningKeyPair } from "bayt-al-hikma/signing";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addAnnotation, listAnnotations } from "./annotations";
import { BUNDLE_FORMAT, bundleFileName, decodeState, encodeState, parseTrustedKeys, signBundle, verifyBundle, type BundleBody } from "./bundles";

describe("air-gap bundles", async () => {
  const site = await generateSigningKeyPair();
  const doc = new Y.Doc();
  addAnnotation(doc, { kind: "point", coordinates: [[120, 24]], color: "#ff0000", createdBy: "Amira", classification: "UNCLASSIFIED" });
  const body: BundleBody = {
    format: BUNDLE_FORMAT,
    origin: "north",
    room: "default",
    classification: "UNCLASSIFIED",
    exportedAt: Date.UTC(2026, 11, 29, 18, 0),
    exportedBy: "amira",
    documents: [{ name: "map-default", level: "UNCLASSIFIED", state: encodeState(Y.encodeStateAsUpdate(doc)) }],
    signer: site.publicKey,
  };

  it("verifies a bundle from a trusted site and carries the map across", async () => {
    const bundle = await signBundle(body, site.privateKey);
    const check = await verifyBundle(JSON.parse(JSON.stringify(bundle)), new Map([["north", site.publicKey]]));
    expect(check.ok && check.signedBy).toBe("north");
    const copy = new Y.Doc();
    Y.applyUpdate(copy, decodeState(bundle.documents[0]!.state));
    expect(listAnnotations(copy)).toHaveLength(1);
  });

  it("refuses an untrusted signer, a changed bundle, and junk", async () => {
    const bundle = await signBundle(body, site.privateKey);
    const other = await generateSigningKeyPair();
    expect(await verifyBundle(bundle, new Map([["south", other.publicKey]]))).toMatchObject({ ok: false, reason: expect.stringContaining("doesn't trust") });
    const trusted = new Map([["north", site.publicKey]]);
    expect(await verifyBundle({ ...bundle, classification: "CUI" }, trusted)).toMatchObject({ ok: false, reason: expect.stringContaining("changed after") });
    // Signed by another key but claiming the trusted one.
    const forged = await signBundle(body, other.privateKey);
    expect((await verifyBundle(forged, trusted)).ok).toBe(false);
    expect(await verifyBundle({ hello: 1 }, trusted)).toMatchObject({ ok: false, reason: expect.stringContaining("isn't a Nizam bundle") });
  });

  it("reads the trusted keys setting and names files with their marking", () => {
    expect([...parseTrustedKeys("north=AAA, south = BBB,broken,=x")]).toEqual([["north", "AAA"], ["south", "BBB"]]);
    expect(bundleFileName(body)).toBe("nizam-default-UNCLASSIFIED-202612291800.json");
  });
});
