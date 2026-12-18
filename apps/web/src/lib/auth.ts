"use client";

import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";
import { oidcClientId, oidcIssuer } from "./config";

/** Where to go back to after Keycloak's login page (kept in the OIDC state). */
export interface SignInState {
  returnTo: string;
}

let manager: UserManager | null = null;

/**
 * The browser's OIDC client: authorization code flow with PKCE against
 * Keycloak. Tokens live in sessionStorage, so each tab holds its own session
 * (Keycloak's SSO cookie signs new tabs in without a second password prompt).
 * Access tokens are short-lived and renewed in the background with the
 * refresh token.
 */
export function userManager(): UserManager {
  if (manager) return manager;
  const origin = window.location.origin;
  manager = new UserManager({
    authority: oidcIssuer(),
    client_id: oidcClientId(),
    redirect_uri: `${origin}/auth/callback`,
    post_logout_redirect_uri: `${origin}/`,
    response_type: "code",
    scope: "openid profile email",
    userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true,
    accessTokenExpiringNotificationTimeInSeconds: 60,
    // The session-check iframe needs third-party cookies; expiry is caught by token refresh instead.
    monitorSession: false,
  });
  return manager;
}

export function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

/** Only same-site paths are allowed as a return address. */
export function safeReturnTo(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

export function isUsable(user: User | null): boolean {
  return !!user && !user.expired && !!user.access_token;
}
