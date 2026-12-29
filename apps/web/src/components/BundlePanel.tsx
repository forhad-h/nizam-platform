"use client";

import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Bundles } from "@/lib/useBundles";

/** Export and import of signed bundles for moving a room across an air gap (Plan 14); supervisors only. */
export function BundlePanel({ bundles }: { bundles: Bundles }) {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="xs" variant="outline" disabled={busy} onClick={() => void run(bundles.exportRoom)}>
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
          <p className="text-muted-foreground">Holds: {s.documents.map((d) => d.level).join(", ")}. Shapes you merge count as yours here.</p>
          <div className="flex gap-1">
            <Button type="button" size="xs" onClick={() => setMessage(bundles.merge())}>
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
