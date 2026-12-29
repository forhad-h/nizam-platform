/**
 * Makes an Ed25519 key pair for air-gap bundles (Plan 14) and prints the
 * settings for this site and the line the other side adds to trust it.
 * Run: pnpm bundle:keygen
 */
import { generateSigningKeyPair } from "bayt-al-hikma/signing";

const site = process.argv[2] || process.env.NIZAM_SITE_NAME || "nizam-dev";
const keys = await generateSigningKeyPair();
console.log(`# For this site's .env (keep the private key secret):
NIZAM_SITE_NAME=${site}
NIZAM_BUNDLE_PUBLIC_KEY=${keys.publicKey}
NIZAM_BUNDLE_PRIVATE_KEY=${keys.privateKey}

# For the receiving site's .env (comma-separate several sites):
NIZAM_BUNDLE_TRUSTED_KEYS=${site}=${keys.publicKey}`);
