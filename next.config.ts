import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PDF text extraction for deal emails loads its own files at run time; don't bundle it
  serverExternalPackages: ["unpdf"],
};

export default nextConfig;
