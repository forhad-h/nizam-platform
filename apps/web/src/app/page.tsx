"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { RequireOperator } from "@/components/AuthProvider";
import { MapLoader } from "@/components/MapLoader";
import { Loading } from "@/components/Screen";

/** Rooms let separate teams work on separate maps: /?room=sentinel */
function roomFrom(value: string | null): string {
  const cleaned = (value ?? "default").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 48);
  return cleaned || "default";
}

/** Reads the room in the browser, so one page serves every room, also from the device's copy with no network (Plan 13). */
function Room() {
  const room = roomFrom(useSearchParams().get("room"));
  return (
    <RequireOperator>
      <MapLoader room={room} />
    </RequireOperator>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<Loading>Loading…</Loading>}>
      <Room />
    </Suspense>
  );
}
