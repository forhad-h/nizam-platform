/**
 * What to tell an operator when the API can't answer (Plan 18 failure drills).
 * The API names the service that is down in a 503's body; the operator gets a
 * plain sentence about what they can't see and that it comes back by itself.
 */
const OUTAGES: Record<string, string> = {
  "authorization service unavailable": "Access checks are unavailable, so protected data is hidden until they come back.",
  "database unavailable": "The database is unavailable, so saved plans, history and the audit log can't be read until it comes back.",
  "identity provider unavailable": "The sign-in service is unavailable, so your session can't be checked until it comes back.",
};

/** The sentence for a failed API answer, given its status and (if any) its JSON body's `error`. */
export function apiErrorMessage(status: number, error?: string | null, fallback?: string): string {
  if (status === 503) return (error && OUTAGES[error]) ?? "A service Nizam depends on is unavailable; this comes back by itself.";
  return fallback ?? (error ? `${error.charAt(0).toUpperCase()}${error.slice(1)}.` : `The API answered ${status}.`);
}

/** Reads a failed response and returns its sentence. */
export async function apiErrorOf(res: Response, fallback?: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return apiErrorMessage(res.status, typeof body?.error === "string" ? body.error : null, fallback);
}
