import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AuthProvider } from "@/components/AuthProvider";
import { ServiceWorker } from "@/components/ServiceWorker";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nizam · Operational map",
  description: "Real-time collaborative command and control dashboard",
};

export const viewport: Viewport = { themeColor: "#0b1622" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ServiceWorker />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
