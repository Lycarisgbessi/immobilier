# ————— Image de production — plate-forme immobilière « Domaine » —————
# Multi-étage : les engines Prisma et les binaires natifs (sharp) sont
# régénérés POUR LINUX à l'intérieur de l'image — ne jamais copier un
# node_modules généré sous Windows.
#   docker build -t domaine .
#   docker run -p 3000:3000 --env-file .env domaine

# ——— Étage 1 : dépendances + build ———
FROM oven/bun:1 AS build
WORKDIR /app

# OpenSSL requis par les engines Prisma (debian slim)
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY prisma ./prisma
RUN bunx prisma generate

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build

# ——— Étage 2 : exécution standalone ———
FROM oven/bun:1-slim AS runner
WORKDIR /app
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Sortie standalone Next (server.js + static + public, assemblés par `bun run build`)
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./next-service-dist/.next/static
COPY --from=build /app/public ./next-service-dist/public

EXPOSE 3000
WORKDIR /app/next-service-dist
CMD ["bun", "server.js"]
