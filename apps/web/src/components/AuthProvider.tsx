"use client";

import { operatorFor, type Operator } from "@nizam/core";
import type { SessionState } from "bayt-al-hikma/auth-browser";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { browserAuth, currentPath } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { forgetLocalCopies, keepValue, keptValue } from "@/lib/localCopy";
import { Loading, NoticeCard } from "./Screen";

/** "offline": no network to renew the session, so the app works from this device's copies as the last operator signed in here (Plan 13). */
export type AuthStatus = SessionState["status"] | "offline";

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
const subscribeOnline = (onChange: () => void) => {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
};
const lastOperatorSchema = z.object({ sub: z.string(), name: z.string(), username: z.string() });
const LAST_OPERATOR = "last-operator";

/** The operator's sign-in session (bayt-al-hikma/auth-browser), for React. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const session = useSyncExternalStore(subscribe, () => browserAuth().state, () => LOADING);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  // Who was signed in here, kept (without tokens) so the app can still open this device's copies offline.
  useEffect(() => {
    if (session.status === "signed-in" && session.user) keepValue(LAST_OPERATOR, { sub: session.user.sub, name: session.user.name, username: session.user.username });
  }, [session]);
  const offlineAs = useMemo(() => {
    if (online || (session.status !== "expired" && session.status !== "signed-out")) return null;
    const parsed = lastOperatorSchema.safeParse(keptValue(LAST_OPERATOR));
    return parsed.success ? parsed.data : null;
  }, [online, session.status]);

  const getAccessToken = useCallback(() => browserAuth().getAccessToken(), []);
  const onTokenRenewed = useCallback((listener: () => void) => browserAuth().onTokenRenewed(listener), []);
  const signIn = useCallback(() => browserAuth().signIn(currentPath()), []);
  const signOut = useCallback(async () => {
    // What the operator was allowed to see stays on no device after they leave (Plan 13).
    await forgetLocalCopies();
    await browserAuth().signOut();
  }, []);

  const status: AuthStatus = offlineAs ? "offline" : session.status;
  const user = offlineAs ?? session.user;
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
  const { t } = useI18n();
  if (status === "loading") return <Loading>{t("session.checking")}</Loading>;
  if (status === "signed-in" || status === "offline") return <>{children}</>;
  return (
    <NoticeCard
      title={
        <>
          {t("app.name")} <span className="text-muted-foreground text-sm font-normal">{t("app.tagline")}</span>
        </>
      }
      description={
        status === "expired" ? (
          <span role="alert">{t("signin.expired")}</span>
        ) : (
          t("signin.prompt")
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
        {busy ? t("signin.redirecting") : t("signin.button")}
      </Button>
    </NoticeCard>
  );
}
