import { canonicalJson } from "bayt-al-hikma/audit";
import { importSigningKey, importVerifyKey, SIGNATURE_PREFIX } from "bayt-al-hikma/signing";
import { z } from "zod";
import { levelSchema } from "./classification";
import { trackSchema } from "./tracks";

/**
 * Air-gap transfer (Plan 14): a room's map documents written to a file that
 * can be carried across (USB, data diode) and merged on the other side. The
 * exporting server signs the file with its Ed25519 key (keys as in
 * bayt-al-hikma/signing); the importing side merges it only if the signature
 * is good and the key is one it was told to trust. Yjs states merge, so a
 * bundle can be imported more than once and in any order.
 */
export const BUNDLE_FORMAT = "nizam-bundle/1";

export const bundleDocumentSchema = z.object({
  /** The collab document it came from, e.g. "map-default" or "map-default.secret". */
  name: z.string().min(1).max(200),
  /** The highest label the document may hold: the room's level, or its layer's. */
  level: levelSchema,
  /** The document's whole Yjs state, base64. */
  state: z.string().max(50_000_000),
});
export type BundleDocument = z.infer<typeof bundleDocumentSchema>;

export const bundleBodySchema = z.object({
  format: z.literal(BUNDLE_FORMAT),
  /** The site that made it (its configured name). */
  origin: z.string().min(1).max(120),
  room: z.string().min(1).max(64),
  /** The highest level of what it holds: the marking for the file. */
  classification: levelSchema,
  exportedAt: z.number(),
  exportedBy: z.string().max(200),
  documents: z.array(bundleDocumentSchema).min(1).max(20),
  /** Recorded aircraft reports for a period, as the exporter was cleared to see them; absent when none were asked for. */
  tracks: z
    .object({
      from: z.number(),
      to: z.number(),
      reports: z.array(trackSchema).max(100_000),
      /** Whether older reports in the period were left out to keep the file small. */
      truncated: z.boolean(),
    })
    .optional(),
  /** The signing key's public half (raw Ed25519, base64). */
  signer: z.string().min(1).max(100),
});
export type BundleBody = z.infer<typeof bundleBodySchema>;

export const bundleSchema = bundleBodySchema.extend({ signature: z.string().startsWith(SIGNATURE_PREFIX).max(200) });
export type Bundle = z.infer<typeof bundleSchema>;

const ALG = { name: "Ed25519" } as const;
const bytes = (body: BundleBody) => new TextEncoder().encode(canonicalJson(body));
const toB64 = (buf: ArrayBuffer | Uint8Array) => {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export const encodeState = (state: Uint8Array) => toB64(state);
export const decodeState = (b64: string) => fromB64(b64);

/** Signs a bundle with the site's private key (base64 PKCS #8); `body.signer` must be its public half. */
export async function signBundle(body: BundleBody, privateKey: string): Promise<Bundle> {
  const parsed = bundleBodySchema.parse(body);
  const key = await importSigningKey(privateKey);
  const sig = await globalThis.crypto.subtle.sign(ALG, key, bytes(parsed));
  return { ...parsed, signature: SIGNATURE_PREFIX + toB64(sig) };
}

export type BundleCheck =
  | { ok: true; bundle: Bundle; signedBy: string }
  | { ok: false; reason: string };

/**
 * Checks a bundle as received: its shape, that its signer is a trusted key
 * (by name), and that the signature covers exactly what it holds.
 */
export async function verifyBundle(input: unknown, trusted: ReadonlyMap<string, string>): Promise<BundleCheck> {
  const parsed = bundleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "This isn't a Nizam bundle, or it is damaged." };
  const { signature, ...body } = parsed.data;
  const signedBy = [...trusted].find(([, key]) => key === body.signer)?.[0];
  if (!signedBy) return { ok: false, reason: `It was signed by a key this site doesn't trust (from "${body.origin}").` };
  let good = false;
  try {
    const key = await importVerifyKey(body.signer);
    good = await globalThis.crypto.subtle.verify(ALG, key, fromB64(signature.slice(SIGNATURE_PREFIX.length)), bytes(body));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, reason: "Its signature doesn't match its contents: it was changed after it was signed." };
  return { ok: true, bundle: parsed.data, signedBy };
}

/** Reads "name=publicKey,name=publicKey" (the trusted keys setting). */
export function parseTrustedKeys(text: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (text ?? "").split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const key = part.slice(eq + 1).trim();
    if (name && key) out.set(name, key);
  }
  return out;
}

/** A file name for a bundle that carries its marking. */
export function bundleFileName(b: Pick<BundleBody, "room" | "classification" | "exportedAt">): string {
  return `nizam-${b.room}-${b.classification}-${new Date(b.exportedAt).toISOString().slice(0, 16).replace(/[-:T]/g, "")}.json`;
}
