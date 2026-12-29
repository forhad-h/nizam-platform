"use client";

import { operatorFor, type Operator } from "@nizam/core";
import type { User } from "oidc-client-ts";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { currentPath, isUsable, userManager, type SignInState } from "@/lib/auth";
import { Loading, NoticeCard } from "./Screen";
import { forgetLocalCopies } from "@/lib/localCopy";

export type AuthStatus = "loading" | "signed-out" | "expired" | "signed-in";

export interface Auth {
  status: AuthStatus;
  /** The signed-in operator as shown to others: account id, name and colour. */
  operator: Operator | null;
  username: string | null;
  /**
   * A current access token, refreshed first if it's about to run out.
   * Rejects (and flips status to "expired") when the session can't be renewed.
   */
  getAccessToken: () => Promise<string>;
  /** Fires with each renewed token, so open sockets can pass it on. */
  onTokenRenewed: (listener: () => void) => () => void;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error("useAuth outside <AuthProvider>");
  return auth;
}

function displayName(user: User): string {
  const p = user.profile;
  return p.name || [p.given_name, p.family_name].filter(Boolean).join(" ") || p.preferred_username || p.sub;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const renewing = useRef<Promise<User> | null>(null);
  const listeners = useRef(new Set<() => void>());
  // Set once the first answer about the session is in (stored user, or a fresh sign-in).
  const decided = useRef(false);

  const expire = useCallback(async () => {
    await userManager().removeUser();
    setUser(null);
    setStatus("expired");
  }, []);

  /** One refresh at a time, however many callers ask. */
  const renew = useCallback((): Promise<User> => {
    renewing.current ??= userManager()
      .signinSilent()
      .then((u) => {
        if (!u || !isUsable(u)) throw new Error("session could not be renewed");
        return u;
      })
      .finally(() => {
        renewing.current = null;
      });
    return renewing.current;
  }, []);

  useEffect(() => {
    const um = userManager();
    let cancelled = false;

    // Only the first answer counts: a sign-in that lands meanwhile (the
    // callback page) has already moved us on, through the userLoaded event.
    const settle = (next: AuthStatus, u: User | null) => {
      if (cancelled || decided.current) return;
      decided.current = true;
      setUser(u);
      setStatus(next);
    };
    um.getUser().then(async (stored) => {
      if (stored && isUsable(stored)) settle("signed-in", stored);
      else if (stored?.refresh_token) {
        // Access token ran out while the tab was closed; the session may still be alive.
        try {
          settle("signed-in", await renew());
        } catch {
          await um.removeUser();
          settle("expired", null);
        }
      } else settle("signed-out", null);
    });

    const loaded = (u: User) => {
      decided.current = true;
      setUser(u);
      setStatus("signed-in");
      for (const l of listeners.current) l();
    };
    const renewFailed = () => void expire();
    const signedOut = () => {
      setUser(null);
      setStatus("signed-out");
    };
    um.events.addUserLoaded(loaded);
    um.events.addSilentRenewError(renewFailed);
    um.events.addUserSignedOut(signedOut);
    return () => {
      cancelled = true;
      um.events.removeUserLoaded(loaded);
      um.events.removeSilentRenewError(renewFailed);
      um.events.removeUserSignedOut(signedOut);
    };
  }, [expire, renew]);

  const getAccessToken = useCallback(async () => {
    const current = await userManager().getUser();
    if (current && isUsable(current) && (current.expires_in ?? 0) > 15) return current.access_token;
    try {
      return (await renew()).access_token;
    } catch (err) {
      await expire();
      throw err;
    }
  }, [expire, renew]);

  const onTokenRenewed = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  const signIn = useCallback(async () => {
    const state: SignInState = { returnTo: currentPath() };
    await userManager().signinRedirect({ state });
  }, []);

  const signOut = useCallback(async () => {
    // What the operator was allowed to see stays on no device after they leave (Plan 13).
    await forgetLocalCopies();
    const um = userManager();
    const current = await um.getUser();
    if (current?.id_token) await um.signoutRedirect({ id_token_hint: current.id_token });
    else {
      await um.removeUser();
      setUser(null);
      setStatus("signed-out");
    }
  }, []);

  const sub = user?.profile.sub;
  const name = user ? displayName(user) : null;
  const operator = useMemo(() => (sub && name ? operatorFor({ sub, name }) : null), [sub, name]);

  const auth = useMemo<Auth>(
    () => ({
      status,
      operator,
      username: user?.profile.preferred_username ?? null,
      getAccessToken,
      onTokenRenewed,
      signIn,
      signOut,
    }),
    [status, operator, user, getAccessToken, onTokenRenewed, signIn, signOut],
  );

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

/** Shows children to signed-in operators and a sign-in screen to everyone else. */
export function RequireOperator({ children }: { children: ReactNode }) {
  const { status, signIn } = useAuth();
  const [busy, setBusy] = useState(false);
  if (status === "loading") return <Loading>Checking your session…</Loading>;
  if (status === "signed-in") return <>{children}</>;
  return (
    <NoticeCard
      title={
        <>
          Nizam <span className="text-muted-foreground text-sm font-normal">operational map</span>
        </>
      }
      description={
        status === "expired" ? (
          <span role="alert">Your session has ended. Sign in again to rejoin the map.</span>
        ) : (
          "Sign in with your operator account to join the shared map."
        )
      }
    >
      <Button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          signIn().catch(() => setBusy(false));
        }}
      >
        {busy ? "Redirecting…" : "Sign in"}
      </Button>
    </NoticeCard>
  );
}
