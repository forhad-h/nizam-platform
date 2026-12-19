import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** A full-page message: loading, signed out, or no access. */
export function Screen({ children }: { children: ReactNode }) {
  return <main className="grid h-screen place-items-center p-4">{children}</main>;
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <Screen>
      <p className="text-muted-foreground">{children}</p>
    </Screen>
  );
}

export function NoticeCard({ title, description, children }: { title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <Screen>
      <Card className="w-[min(380px,92vw)]">
        <CardHeader>
          <CardTitle className="text-lg">{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </CardHeader>
        {children ? <CardContent className="grid gap-3">{children}</CardContent> : null}
      </Card>
    </Screen>
  );
}
