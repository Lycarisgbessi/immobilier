import type { NextConfig } from "next";

/**
 * En-têtes de sécurité appliqués à toutes les routes :
 * - X-Frame-Options / frame-ancestors : anti-clickjacking de l'interface admin ;
 * - nosniff : empêche le MIME-sniffing des réponses ;
 * - Referrer-Policy : ne pas fuiter les URLs (ids d'entités) vers des tiers ;
 * - CSP pragmatique : Next a besoin d'inline pour le bootstrap et d'eval en dev ;
 *   img-src accepte data:/blob: (photos inline, aperçus) ;
 * - HSTS uniquement en production (derrière HTTPS).
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // Racine Turbopack épinglée : évite l'inférence depuis un lockfile étranger
  // (sinon la sortie standalone est nichée dans un sous-dossier imprévisible)
  turbopack: {
    root: __dirname,
  },
  reactStrictMode: false,
  typescript: {
    // Le typage est vérifié en CI/dev (`tsc --noEmit`) ; examples/ est exclu du
    // tsconfig — les erreurs de build bloquent désormais le déploiement.
    ignoreBuildErrors: false,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
