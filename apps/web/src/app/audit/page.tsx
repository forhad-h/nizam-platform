import { RequireOperator } from "@/components/AuthProvider";
import { AuditView } from "@/components/AuditView";

/** The audit log (Plan 15), for operators the policies let read it. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { room } = await searchParams;
  const back = typeof room === "string" && /^[a-z0-9-]{1,48}$/.test(room) ? `/?room=${room}` : "/";
  return (
    <RequireOperator>
      <AuditView back={back} />
    </RequireOperator>
  );
}
