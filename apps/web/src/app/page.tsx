import { RequireOperator } from "@/components/AuthProvider";
import { MapLoader } from "@/components/MapLoader";

/** Rooms let separate teams work on separate maps: /?room=sentinel */
function roomFrom(value: string | string[] | undefined): string {
  const raw = (Array.isArray(value) ? value[0] : value) ?? "default";
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 48);
  return cleaned || "default";
}

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { room } = await searchParams;
  return (
    <RequireOperator>
      <MapLoader room={roomFrom(room)} />
    </RequireOperator>
  );
}
