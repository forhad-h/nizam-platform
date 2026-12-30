"use client";

import { operatorFor, type Operator } from "@nizam/core";
import type { SessionState } from "bayt-al-hikma/auth-browser";
import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { browserAuth, currentPath } from "@/lib/auth";
import { forgetLocalCopies } from "@/lib/localCopy";
import { Loading, NoticeCard } from "./Screen";

export type AuthStatus = SessionState["status"];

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

const LOADING: SessionState = { status: "loading", user: null };
const subscribe = (onChange: () => void) => browserAuth().subscribe(onChange);

/** The operator's sign-in session (bayt-al-hikma/auth-browser), for React. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, () => browserAuth().state, () => LOADING);

  const getAccessToken = useCallback(() => browserAuth().getAccessToken(), []);
  const onTokenRenewed = useCallback((listener: () => void) => browserAuth().onTokenRenewed(listener), []);
  const signIn = useCallback(() => browserAuth().signIn(currentPath()), []);
  const signOut = useCallback(async () => {
    // What the operator was allowed to see stays on no device after they leave (Plan 13).
    await forgetLocalCopies();
    await browserAuth().signOut();
  }, []);

  const { status, user } = session;
  const sub = user?.sub;
  const name = user?.name;
  const operator = useMemo(() => (sub && name ? operatorFor({ sub, name }) : null), [sub, name]);

  const value = useMemo<Auth>(
    () => ({ status, operator, username: user?.username ?? null, getAccessToken, onTokenRenewed, signIn, signOut }),
    [status, operator, user, getAccessToken, onTokenRenewed, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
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
