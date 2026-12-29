import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The member import wizard takes CSV files of up to 2 MB (docs/specs/member-import.md); the form adds a little.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
};

export default createNextIntlPlugin("./src/i18n/request.ts")(nextConfig);
