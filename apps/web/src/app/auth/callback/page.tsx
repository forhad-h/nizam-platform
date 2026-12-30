"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loading, NoticeCard } from "@/components/Screen";
import { browserAuth } from "@/lib/auth";

/** Keycloak sends the browser back here with an authorization code. */
export default function AuthCallback() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The shared session exchanges the code once, however often React runs this effect.
    browserAuth()
      .completeSignIn()
      .then(
        (returnTo) => router.replace(returnTo),
        (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
      );
  }, [router]);

  if (!error) return <Loading>Signing you in…</Loading>;
  return (
    <NoticeCard title="Sign-in failed" description={<span role="alert">{error}</span>}>
      <Link href="/" className="text-primary underline-offset-4 hover:underline">
        Back to the map
      </Link>
    </NoticeCard>
  );
}
