# Déploiement officiel — GitHub + Render

Architecture : **code sur GitHub** → **Render** (build + hébergement) → **Neon PostgreSQL** (base centrale multi-tenant).

---

## 0. AVANT TOUT — rotation du mot de passe Neon

Le mot de passe actuel de la base a circulé dans une conversation : **il est compromis**.

1. Console Neon → votre projet → **Settings** → **Reset password**.
2. Copier la **chaîne de connexion DIRECTE** (celle **sans** `-pooler`) :
   `postgresql://neondb_owner:NOUVEAU_MOT_DE_PASSE@ep-xxxx...aws.neon.tech/neondb?sslmode=require`
   > Le pooler (`-pooler`) casse les transactions Prisma (erreurs P2028) — le runtime doit utiliser l'URL directe.
3. Mettre à jour votre `.env` local avec la nouvelle URL.

---

## 1. Le code est sur GitHub

Dépôt : `https://github.com/Lycarisgbessi/immobilier` (branche `main`).
Chaque `git push` sur `main` déclenche un déploiement automatique (autoDeploy).

## 2. Créer le service sur Render

1. https://dashboard.render.com → **New +** → **Blueprint**.
2. Autoriser Render sur le dépôt `Lycarisgbessi/immobilier`.
3. Render lit `render.yaml` à la racine et pré-remplit tout :
   - **build** : `npm install --include=dev --legacy-peer-deps && npx prisma generate && npm run build`
   - **start** : `HOSTNAME=0.0.0.0 node .next/standalone/server.js` — écoute sur le `$PORT`
     Render ; **HOSTNAME est forcé** car Render définit la variable avec le nom du
     conteneur (interface non routable → 502 permanent sans ce forçage)
   - **health check** : `/api/bootstrap`
4. Avant **Apply**, renseigner les variables marquées à compléter :
   | Variable | Valeur |
   |---|---|
   | `DATABASE_URL` | URL **directe** Neon (étape 0) |
   | `DIRECT_URL` | **la même** URL directe |
   | `DISABLE_DEMO_SEED` | `0` (démo) ou `1` (production réelle, pas de jeu de démo) |
   | `JWT_SECRET` | **généré automatiquement** par Render — ne rien faire |
5. **Apply** → le premier build prend ~3-5 min.

## 3. Vérifier le déploiement

- URL : `https://domaine-app-xxxx.onrender.com` (Render l'affiche après le build)
- `GET /api/bootstrap` doit répondre **200** (health check Render)
- Connexion sur l'URL → le tableau de bord charge → **la sync offline-first fonctionne d'office**
  (le JWT est signé avec le `JWT_SECRET` Render ; les postes clients se synchronisent avec ce serveur)

## 4. Base de données — schéma

Le schéma est **déjà appliqué** sur Neon (db push). Pour une future évolution du schéma :

```bash
# en local, avec DATABASE_URL = URL directe
npx prisma db push
```

puis push du code (aucune migration Render nécessaire). En cas de dépôt multi-environnement,
un `preDeployCommand: npx prisma db push` peut être ajouté à `render.yaml` — à activer
volontairement car `--accept-data-loss` est assumé.

## 5. Domaine personnalisé (optionnel)

Render → Service → **Settings** → **Custom Domains** → ajouter `app.votredomaine.gn`
→ créer le CNAME indiqué chez votre registrar → HTTPS automatique (certificat géré par Render).

## 6. Mise à l'échelle

| Plan | Usage |
|---|---|
| `free` | tests — serveur endormi après 15 min (démarrage à froid ~50 s) |
| `starter` | **production 1 agence** — always-on, 512 Mo |
| `standard`+ | montée en charge multi-agences |

La base Neon **scale-to-zero** : les premières requêtes après une longue inactivité
paient une latence de réveil (~500 ms) — normal et sans frais si peu de trafic.

## 7. Console éditeur (licences / anti-fraude)

`vendor-console/` est un serveur Node **séparé** (base Neon `domaine_vendor`).
Deux options : un second service Render (`runtime: node`, start `node server.cjs`,
env `DATABASE_URL` = URL vendor) — ou le laisser tourner sur votre poste au début.

## 8. Édition Bureau (installateur Windows)

Sans changement : `npm run build:desktop` (script existant) puis `makensis installer/Domaine.nsi`.
Les clients Bureau pointent vers le serveur Render via `update-server.txt`
et se synchronisent avec le même serveur central.

---

## Résumé express

```bash
git add -A && git commit -m "..." && git push origin main
# Render → New → Blueprint → repo → renseigner DATABASE_URL/DIRECT_URL → Apply
```
