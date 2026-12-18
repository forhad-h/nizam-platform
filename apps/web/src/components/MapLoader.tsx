"use client";

import dynamic from "next/dynamic";

// MapLibre and Yjs need the browser, so the map never renders on the server.
const OperationalMap = dynamic(() => import("./OperationalMap"), {
  ssr: false,
  loading: () => <div className="loading">Loading operational map…</div>,
});

export function MapLoader({ room }: { room: string }) {
  return <OperationalMap key={room} room={room} />;
}
