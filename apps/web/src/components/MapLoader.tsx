"use client";

import dynamic from "next/dynamic";
import { Loading } from "./Screen";

// MapLibre and Yjs need the browser, so the map never renders on the server.
const OperationalMap = dynamic(() => import("./OperationalMap"), {
  ssr: false,
  loading: () => <Loading>Loading operational map…</Loading>,
});

export function MapLoader({ room }: { room: string }) {
  return <OperationalMap key={room} room={room} />;
}
