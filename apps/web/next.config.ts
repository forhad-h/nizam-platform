import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@nizam/core"],
  // The container image (apps/web/Dockerfile) builds with NEXT_STANDALONE=1: Next
  // copies in only the files the server needs, traced from the whole workspace,
  // instead of every production dependency. `pnpm build` and `next start` stay as
  // they are.
  ...(process.env.NEXT_STANDALONE ? { output: "standalone" as const, outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)) } : {}),
  // Tailwind CSS v4 (with shadcn/ui), compiled by Turbopack.
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"] },
    },
  },
};

export default nextConfig;
