"use client";

import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Bundles } from "@/lib/useBundles";

/** Export and import of signed bundles for moving a room across an air gap (Plan 14); supervisors only. */
export function BundlePanel({ bundles }: { bundles: Bundles }) {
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
      <div className="text-muted-foreground text-xs font-medium">Air-gap transfer</div>
      <p className="text-muted-foreground text-[11px]">A bundle is signed by this site and holds this room&apos;s map and the classified layers you may open. Handle the file at its marking.</p>
      <label className="text-muted-foreground flex items-center gap-1 text-[11px]">
        Aircraft history
        <select className="border-input bg-background h-6 rounded border px-0.5" value={hours} aria-label="Aircraft history to include" onChange={(e) => setHours(Number(e.target.value))}>
          <option value={0}>none</option>
          <option value={1}>last hour</option>
          <option value={6}>last 6 hours</option>
        </select>
      </label>
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void run(() => bundles.exportRoom(hours))}>
          <Download />
          Export this room
        </Button>
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => file.current?.click()}>
          <Upload />
          Import a bundle
        </Button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="Bundle file"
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
            Signed by <strong>{s.signedBy}</strong>: room {s.room}, exported by {s.exportedBy} on {new Date(s.exportedAt).toLocaleString()}, marked <strong>{s.classification}</strong>.
          </p>
          <p className="text-muted-foreground">
            Holds: {s.documents.map((d) => d.level).join(", ")} map{s.documents.length > 1 ? "s" : ""}
            {s.tracks
              ? `, and ${s.tracks.count.toLocaleString("en")} aircraft reports from ${new Date(s.tracks.from).toLocaleString()} to ${new Date(s.tracks.to).toLocaleString()}${s.tracks.truncated ? " (the oldest were left out)" : ""}`
              : ""}
            . Shapes you merge count as yours here.
          </p>
          <div className="flex gap-1">
            <Button type="button" size="xs" disabled={busy} onClick={() => void run(bundles.merge)}>
              Merge into this room
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={bundles.clear}>
              Cancel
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
