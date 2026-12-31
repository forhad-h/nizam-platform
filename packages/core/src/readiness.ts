/**
 * Readiness checks (Plan 18 failure drills): whether a service a Nizam service
 * depends on answers. Used by /health/ready on the API and the map server.
 */

/** Whether `url` answers with a 2xx status within `timeoutMs`. */
export async function httpReady(url: string, timeoutMs = 2_000, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

/** The address an OIDC issuer publishes its settings at, which answers when the identity provider is up. */
export const issuerReadyUrl = (issuer: string) => `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;

/** Cerbos's own health endpoint, on its HTTP address. */
export const cerbosReadyUrl = (url: string) => `${url.replace(/\/$/, "")}/_cerbos/health`;
