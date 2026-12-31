// Signs a practice operator in to the local Keycloak the way the browser does
// (authorization code with PKCE), for the failure drills. Practice realm only.
import { createHash, randomBytes } from "node:crypto";

const b64url = (buf) => buf.toString("base64url");

export async function signIn(username, password, { issuer = "http://localhost:8080/realms/nizam", clientId = "nizam-web", redirect = "http://localhost:3000/" } = {}) {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const auth = new URL(`${issuer}/protocol/openid-connect/auth`);
  auth.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: "openid", code_challenge: challenge, code_challenge_method: "S256", state: "drill" }).toString();
  const page = await fetch(auth);
  const cookies = page.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const html = await page.text();
  const action = html.match(/action="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
  if (!action) throw new Error("no sign-in form");
  const posted = await fetch(action, { method: "POST", redirect: "manual", headers: { cookie: cookies, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username, password }) });
  const code = new URL(posted.headers.get("location") ?? "http://x/").searchParams.get("code");
  if (!code) throw new Error(`sign-in refused (${posted.status})`);
  const token = await fetch(`${issuer}/protocol/openid-connect/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, redirect_uri: redirect, code_verifier: verifier }) });
  if (!token.ok) throw new Error(`token exchange failed (${token.status})`);
  return (await token.json()).access_token;
}
