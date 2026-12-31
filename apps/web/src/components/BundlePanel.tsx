"use client";

import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Bundles } from "@/lib/useBundles";
import { dateTime, useI18n } from "@/lib/i18n";

/** Export and import of signed bundles for moving a room across an air gap (Plan 14); supervisors only. */
export function BundlePanel({ bundles }: { bundles: Bundles }) {
  const { t, locale } = useI18n();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hours, setHours] = useState(1);
  const file = useRef<HTMLInputElement>(null);
  const s = bundles.checked?.summary;

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await work());
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5 border-t pt-2" data-testid="bundles">
      <div className="text-muted-foreground text-xs font-medium">{t("bundle.title")}</div>
      <p className="text-muted-foreground text-[11px]">{t("bundle.about")}</p>
      <label className="text-muted-foreground flex items-center gap-1 text-[11px]">
        {t("bundle.history")}
        <select className="border-input bg-background h-6 rounded border px-0.5" value={hours} aria-label={t("bundle.historyLabel")} onChange={(e) => setHours(Number(e.target.value))}>
          <option value={0}>{t("bundle.none")}</option>
          <option value={1}>{t("bundle.lastHour")}</option>
          <option value={6}>{t("bundle.last6")}</option>
        </select>
      </label>
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void run(() => bundles.exportRoom(hours))}>
          <Download />
          {t("bundle.export")}
        </Button>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
          <Upload />
          {t("bundle.import")}
        </Button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label={t("bundle.file")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void run(() => bundles.check(f));
          }}
        />
      </div>
      {s ? (
        <div className="space-y-1 rounded-md border p-1.5 text-xs" data-testid="bundle-summary">
          <p>
            {t("bundle.signedBy")} <strong>{s.signedBy}</strong>: {t("bundle.exported", { room: s.room, by: s.exportedBy, at: dateTime(locale, s.exportedAt) })} <strong>{s.classification}</strong>.
          </p>
          <p className="text-muted-foreground">
            {t(s.documents.length > 1 ? "bundle.holdsMany" : "bundle.holdsOne", { levels: s.documents.map((d) => d.level).join(", ") })}
            {s.tracks
              ? t(s.tracks.truncated ? "bundle.tracksTruncated" : "bundle.tracks", { count: s.tracks.count.toLocaleString(locale === "en" ? "en" : locale), from: dateTime(locale, s.tracks.from), to: dateTime(locale, s.tracks.to) })
              : ""}
            {t("bundle.yours")}
          </p>
          <div className="flex gap-1">
            <Button type="button" size="xs" disabled={busy} onClick={() => void run(bundles.merge)}>
              {t("bundle.merge")}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={bundles.clear}>
              {t("bundle.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
      {message ? (
        <p role="status" className="text-xs" data-testid="bundle-message">
          {message}
        </p>
      ) : null}
    </div>
  );
}
