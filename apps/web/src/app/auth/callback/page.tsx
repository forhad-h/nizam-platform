"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loading, NoticeCard } from "@/components/Screen";
import { safeReturnTo, userManager, type SignInState } from "@/lib/auth";

// The code can only be exchanged once; React's dev double-run of effects must share one attempt.
let exchange: Promise<string> | null = null;

/** Keycloak sends the browser back here with an authorization code. */
export default function AuthCallback() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    exchange ??= userManager()
      .signinRedirectCallback()
      .then((user) => safeReturnTo((user.state as SignInState | undefined)?.returnTo));
    exchange.then(
      (returnTo) => router.replace(returnTo),
      (err: unknown) => {
        exchange = null;
        setError(err instanceof Error ? err.message : String(err));
      },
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
