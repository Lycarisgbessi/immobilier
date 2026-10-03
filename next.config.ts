import type { NextConfig } from "next";

// 14-B : modification sans effet — déclenche le rechargement interne de `next dev`
// (exit 77 → respawn du next-server) afin de charger le client Prisma régénéré
// après le db push de la vague sécurité (User.ownerId, AuditLog, Agency.lockedUntil).
const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
