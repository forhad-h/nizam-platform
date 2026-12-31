"use client";

import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NoticeCard } from "@/components/Screen";
import { auditCheckSchema, auditPageSchema, describeAction, describeCheck, describeDetail, type AuditCheck, type AuditEntry } from "@/lib/audit";
import { apiUrl } from "@/lib/config";
import { apiErrorOf } from "@/lib/apiErrors";
import { dateTime, useI18n } from "@/lib/i18n";

const PAGE = 100;

type Load = { state: "loading" } | { state: "refused" } | { state: "failed"; message: string } | { state: "ready" };

/**
 * The audit log, newest first: who did what to which map or aircraft, and
 * whether it was allowed. Pages back a hundred entries at a time, filters by
 * operator, and checks the hash chain on request. The API decides who may
 * read it; this screen only says so when it refuses.
 */
export function AuditView({ back }: { back: string }) {
  const { t, locale } = useI18n();
  const { getAccessToken } = useAuth();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [more, setMore] = useState(false);
  const [actor, setActor] = useState("");
  const [filter, setFilter] = useState("");
  const [check, setCheck] = useState<AuditCheck | "checking" | null>(null);

  const get = useCallback(
    async (path: string) => {
      const res = await fetch(`${apiUrl()}${path}`, { headers: { authorization: `Bearer ${await getAccessToken()}` }, cache: "no-store" });
      if (res.status === 403) throw new Refused();
      if (!res.ok) throw new Error(await apiErrorOf(res));
      return res.json() as Promise<unknown>;
    },
    [getAccessToken],
  );

  /** The next older page, after what is on screen. */
  const fetchOlder = useCallback(
    async (before: number) => {
      const q = new URLSearchParams({ limit: String(PAGE), before: String(before), ...(filter ? { actor: filter } : {}) });
      try {
        const page = auditPageSchema.parse(await get(`/api/audit?${q}`));
        setEntries((old) => [...old, ...page.entries]);
        setMore(page.entries.length === PAGE);
        setLoad({ state: "ready" });
      } catch (err) {
        setLoad(err instanceof Refused ? { state: "refused" } : { state: "failed", message: err instanceof Error ? err.message : String(err) });
      }
    },
    [get, filter],
  );

  // The newest page, again whenever the filter changes.
  useEffect(() => {
    const q = new URLSearchParams({ limit: String(PAGE), ...(filter ? { actor: filter } : {}) });
    let live = true;
    get(`/api/audit?${q}`)
      .then((body) => auditPageSchema.parse(body))
      .then(
        (page) => {
          if (!live) return;
          setEntries(page.entries);
          setMore(page.entries.length === PAGE);
          setLoad({ state: "ready" });
        },
        (err: unknown) => {
          if (live) setLoad(err instanceof Refused ? { state: "refused" } : { state: "failed", message: err instanceof Error ? err.message : String(err) });
        },
      );
    return () => {
      live = false;
    };
  }, [get, filter]);

  if (load.state === "refused") {
    return (
      <NoticeCard title={t("audit.title")} description={t("audit.refused")}>
        <Button asChild variant="secondary">
          <a href={back}>{t("audit.back")}</a>
        </Button>
      </NoticeCard>
    );
  }

  return (
    <main className="mx-auto flex h-screen max-w-6xl flex-col gap-3 p-4" data-testid="audit-log">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Button asChild size="sm" variant="ghost">
            <a href={back}>
              <ArrowLeft />
              {t("audit.map")}
            </a>
          </Button>
          <h1 className="text-lg font-semibold tracking-wide">{t("audit.title")}</h1>
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter(actor.trim());
          }}
        >
          <Input className="h-8 w-44" placeholder={t("audit.usernameHint")} value={actor} onChange={(e) => setActor(e.target.value)} aria-label={t("audit.operator")} />
          <Button type="submit" size="sm" variant="secondary">
            {t("audit.filter")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={check === "checking"}
            onClick={() => {
              setCheck("checking");
              get("/api/audit/verify")
                .then((body) => setCheck(auditCheckSchema.parse(body)))
                .catch((err: unknown) => {
                  setCheck(null);
                  setLoad({ state: "failed", message: err instanceof Error ? err.message : String(err) });
                });
            }}
          >
            <ShieldCheck />
            {check === "checking" ? t("audit.checking") : t("audit.check")}
          </Button>
        </form>
      </header>
      {check && check !== "checking" ? (
        <p role="status" data-testid="audit-check" className={check.ok ? "text-sm text-green-500" : "text-destructive text-sm font-medium"}>
          {describeCheck(check)}
        </p>
      ) : null}
      {load.state === "failed" ? (
        <p role="alert" className="text-destructive text-sm">
          {load.message}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto rounded-md border" tabIndex={0} role="region" aria-label={t("audit.entries")}>
        <table className="w-full text-left text-xs">
          <thead className="bg-card text-muted-foreground sticky top-0">
            <tr>
              <th className="px-2 py-1.5 font-medium">#</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.time")}</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.operator")}</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.action")}</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.on")}</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.outcome")}</th>
              <th className="px-2 py-1.5 font-medium">{t("audit.detail")}</th>
            </tr>
          </thead>
          <tbody data-testid="audit-entries">
            {entries.map((e) => (
              <tr key={e.seq} className="border-t align-top" data-action={e.action} data-outcome={e.outcome}>
                <td className="text-muted-foreground px-2 py-1 tabular-nums">{e.seq}</td>
                <td className="px-2 py-1 whitespace-nowrap tabular-nums">{dateTime(locale, e.at)}</td>
                <td className="px-2 py-1">{e.actor}</td>
                <td className="px-2 py-1">
                  {describeAction(e.action)} <span className="text-muted-foreground">({e.service})</span>
                </td>
                <td className="px-2 py-1 break-all">{e.resource}</td>
                <td className="px-2 py-1">
                  <Badge variant={e.outcome === "allowed" ? "secondary" : e.outcome === "denied" ? "destructive" : "warning"}>{t(`audit.outcome.${e.outcome}`)}</Badge>
                </td>
                <td className="text-muted-foreground px-2 py-1 break-all">{describeDetail(e.detail)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {load.state === "loading" ? <p className="text-muted-foreground p-3 text-sm">{t("audit.loading")}</p> : null}
        {load.state === "ready" && entries.length === 0 ? <p className="text-muted-foreground p-3 text-sm">{filter ? t("audit.noneFor", { name: filter }) : t("audit.none")}</p> : null}
      </div>
      {more ? (
        <Button type="button" size="sm" variant="secondary" className="self-center" onClick={() => void fetchOlder(entries[entries.length - 1]!.seq)}>
          {t("audit.older")}
        </Button>
      ) : null}
    </main>
  );
}

class Refused extends Error {}
