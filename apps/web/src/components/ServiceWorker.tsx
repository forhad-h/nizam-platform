"use client";

import { useEffect } from "react";

/**
 * Registers the service worker that keeps the app's pages and files on the
 * device (Plan 13), and hands it the files this page already loaded, which it
 * didn't see because it wasn't running yet. Production builds only: in
 * development it would serve stale code.
 */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").then(async () => {
      const ready = await navigator.serviceWorker.ready;
      const urls = [
        window.location.pathname,
        ...performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.startsWith(window.location.origin)),
      ];
      ready.active?.postMessage({ type: "keep", urls });
    });
  }, []);
  return null;
}
