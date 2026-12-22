# Publier une mise à jour (côté éditeur)

Canal de distribution des évolutions vers toutes les installations clients.

## 1. Développer & versionner

```bash
# Travail habituel sur le code, puis :
node scripts/build-desktop.cjs 2026.2.0        # build + bundle Bureau
```

Le script : bascule le schéma Prisma en **SQLite**, régénère le client,
compile (`next build` standalone), assemble `desktop-dist/` (serveur + CLI
Prisma + schéma + lanceur) et y inscrit la version.

⚠ Arrêtez le serveur de développement avant (le build régénère le client
Prisma et écrit dans `.next`). Après le build, régénérez le client Postgres
pour revenir au développement : `bunx prisma generate`.

## 2. Publier

```bash
node scripts/publish-update.cjs "Ajout : export comptable. Correctif : indexation loyer." https://updates.votre-domaine.gn
```

Produit dans `updates-feed/` :
- `manifest.json` — {version, url, sha256, notes, date}
- `bundles/domaine-2026.2.0.zip`

**Téléversez les deux** sur votre hébergement (le manifest à la racine du
domaine, le bundle sous `/bundles/`). N'importe quel hébergement statique
HTTPS convient (Neon storage, Pages, S3, VPS nginx…).

## 3. Côté client (automatique)

Le client, quand il a Internet :
1. Paramètres → Application → « Vérifier les mises à jour »
2. « Télécharger et préparer » (SHA-256 vérifié)
3. « Redémarrer et appliquer » → le lanceur remplace les fichiers,
   rejoue le schéma SQLite (`prisma db push`, sans toucher aux données)
   et relance l'application.

Les données restent à 100 % locales — seuls le manifest et le bundle
traversent Internet, et uniquement dans le sens éditeur → client.

## Sécurité du canal (état et feuille de route)

- ✅ HTTPS + vérification SHA-256 du bundle avant application
- ✅ Rejet automatique d'un bundle corrompu
- 🔄 Feuille de route : signature Ed25519 du manifest (anti-substitution),
  rollback en un clic depuis `updates/archive/`

## Mettre à jour le serveur d'updates (Neon/VPS de l'éditeur)

Le serveur d'updates n'a pas de logique : un simple hébergement statique
suffit. Si vous l'hébergez sur votre VPS : uploadez via scp/rsync. Le
fichier `UPDATE_SERVER_URL` est défini **chez chaque client** au moment de
l'installation (fichier de config ou variable dans `launcher.bat`).
