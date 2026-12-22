# Mise en production — Plateforme « Domaine »

Guide de première mise en service officielle (une agence). Prérequis : une base
PostgreSQL managée (Neon), un serveur Linux ou Docker, un domaine avec DNS.

## 0. Variables d'environnement (fichier `.env` du serveur)

```bash
# Base de données — ⚠ hôte DIRECT pour le runtime (PAS le pooler) :
# l'application exécute des transactions ACID interactives (encaissements,
# ventes, charges…), incompatibles avec PgBouncer en mode transaction.
DATABASE_URL="postgresql://USER:PASSWORD@HOST.REGION.aws.neon.tech/neondb?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST.REGION.aws.neon.tech/neondb?sslmode=require"

# Production : PAS de jeu de démonstration automatique
DISABLE_DEMO_SEED=1

# Cookie secure : automatique en production (HTTPS). Ne pas toucher,
# sauf réseau interne HTTP de confiance → COOKIE_SECURE=false
# COOKIE_SECURE=
```

⚠ Le mot de passe de la base doit avoir été **renouvelé** dans la console Neon
avant la mise en ligne (il a circulé dans des fichiers locaux).

Remarque : `prisma db push` peut échouer en P1001 sur l'hôte direct depuis
certains réseaux (moteur de schéma) — dans ce cas, pousser via le pooler :
`DIRECT_URL="$DATABASE_URL_POOLER" bunx prisma db push` (le push n'utilise pas
de transactions interactives).

## 1. Schéma de base (une seule fois)

```bash
bunx prisma db push          # sur le serveur ou depuis un poste joignant la base
```

Si l'hôte direct (`DIRECT_URL`) est injoignable, pousser via le pooler :
`DIRECT_URL="$DATABASE_URL" bunx prisma db push`.

## 2. Déploiement

### Option A — Docker (recommandé)

```bash
docker build -t domaine .
docker run -d --name domaine -p 3000:3000 --env-file .env domaine
```

### Option B — VPS nu (bun)

```bash
bun install --frozen-lockfile
bunx prisma generate
bun run build                 # next build + assemblage standalone
NODE_ENV=production DISABLE_DEMO_SEED=1 bun .next/standalone/server.js
```

## 3. HTTPS (Caddy)

```bash
# Renommer Caddyfile.prod → Caddyfile, remplacer VOTRE-DOMAINE, puis :
caddy run --config Caddyfile
```

Certificat Let's Encrypt automatique. Le cookie de session est `secure` :
la plateforme doit être servie en HTTPS.

## 4. Premier démarrage — provisionnement

```bash
bun scripts/provision.ts direction@votreagence.gn "MotDePasse-Fort-2026!" "Nom de votre agence"
```

Crée l'agence (si absente) et le compte SUPERADMIN. En production, vérifiez
`DISABLE_DEMO_SEED=1` : aucun compte de démonstration `demo2026` ne doit exister.

## 5. Checklist de première mise en service

- [ ] Connexion SUPERADMIN fonctionnelle en HTTPS
- [ ] Mot de passe admin changé (Paramètres → Utilisateurs), ≥ 10 caractères
- [ ] `GET /api/bootstrap` ne révèle que l'identité d'agence (aucune donnée métier)
- [ ] Comptes de trésorerie créés avec soldes d'ouverture réels
- [ ] Sauvegarde testée : Paramètres → Télécharger la sauvegarde (JSON)
- [ ] Backups automatiques Neon activés (console Neon → Backup / PITR)
- [ ] Journal d'audit actif (Paramètres → Journal) et rétention définie
- [ ] Verrou de période posé après clôture comptable (Paramètres → Agence)
- [ ] Mode sombre + mobile vérifiés
- [ ] Comptes MANAGER / ACCOUNTANT / OWNER créés avec mots de passe dédiés

## 6. Exploitation courante

| Tâche | Commande / endroit |
|---|---|
| Sauvegarde complète | Paramètres → Sauvegarde (JSON, admin) |
| Rotation des logs | journald / `docker logs domaine` |
| Mise à jour de l'app | `git pull` → rebuild → redémarrage (schéma : `prisma db push` si diff) |
| Incident sécurité | révoquer un utilisateur (Paramètres → Utilisateurs) — ses sessions sont tuées immédiatement |
