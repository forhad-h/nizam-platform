"use client";

import { createBrowserAuth, oidcClientSettings, type BrowserAuth } from "bayt-al-hikma/auth-browser";
import { UserManager, WebStorageStateStore } from "oidc-client-ts";
import { oidcClientId, oidcIssuer } from "./config";

let auth: BrowserAuth | null = null;

/**
 * The browser's sign-in session, from the module every platform shares
 * (bayt-al-hikma/auth-browser, which began as this app's own): authorization
 * code flow with PKCE against Keycloak, tokens in sessionStorage so each tab
 * holds its own session (Keycloak's cookie signs new tabs in without a second
 * password prompt), short-lived access tokens renewed in the background, one
 * renewal at a time. One per page.
 */
export function browserAuth(): BrowserAuth {
  auth ??= createBrowserAuth(
    new UserManager({
      ...oidcClientSettings({ issuer: oidcIssuer(), clientId: oidcClientId(), origin: window.location.origin }),
      userStore: new WebStorageStateStore({ store: window.sessionStorage }),
    }),
  );
  return auth;
}

export function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}
