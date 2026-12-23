# Console éditeur — licences, activations, anti-fraude

Poste de contrôle central de l'éditeur : **qui a installé l'outil, qui
l'utilise, où, quelle version, quand vu pour la dernière fois** — et le
pouvoir de **créer/révoker des licences** et de **bloquer une installation**.

## Architecture

```
Client (édition Bureau)                        Console éditeur (VPS/Neon)
  POST /api/activate  ─── clé + empreinte ────►  License / Activation
  ◄── activation SIGNÉE Ed25519 ────────────────  (registre central)
  POST /api/heartbeat ── version, usage, IP ───►  Heartbeat (télémétrie)
  fichier local license.json                     dashboard : suivi + actions
```

- Activation **signée Ed25519** : le client vérifie la signature avec la clé
  publique embarquée — un fichier de licence falsifié est rejeté.
- **Tolérance hors-ligne 30 jours** : chaque contact réussi repousse l'échéance ;
  au-delà, l'application se verrouille (écran d'activation) jusqu'à reconnexion.
- **Blocage à distance** : révoquer la licence ou bloquer une installation
  prend effet au prochain heartbeat (6 h max) — l'outil se verrouille.
- Chaque installation a un **installId déterministe** (empreinte machine) :
  une même clé ne peut pas multiplier les installations au-delà du nombre de
  sièges (`seats`).

## Déploiement (VPS avec Docker ou Node)

1. **Base dédiée éditeur** : créez un projet Neon séparé
   (`VENDOR_DATABASE_URL`). ⚠ Ne JAMAIS pointer la console vers la base
   d'un client — `prisma db push` synchronise tout le schéma.
2. Sur le serveur :
   ```bash
   cd vendor-console
   bun install                 # ou npm install
   VENDOR_DATABASE_URL="postgresql://…" bunx prisma db push
   VENDOR_DATABASE_URL="…" VENDOR_ADMIN_USER=admin VENDOR_ADMIN_PASSWORD="Fort!" \
     PORT=3100 node server.cjs
   ```
3. Au premier lancement, le serveur génère `keys/activation_private.pem`
   (+ `activation_public_key.txt`). **Sauvegardez `keys/`** — perdre la clé
   privée invaliderait le mécanisme d'activation.
4. La clé publique est automatiquement embarquée dans chaque bundle client
   par `build-desktop.cjs` (`license-public-key.txt`). Pour la console :
   `POST /api/activate` et heartbeat jouent sur `UPDATE_SERVER_URL`
   (même base URL que les mises à jour).

## Utilisation quotidienne

1. **Créer une licence** : dashboard → « Créer une licence »
   (libellé, nombre de sièges, expiration optionnelle) → la clé
   `ORB-XXXX-XXXX-XXXX` apparaît dans la liste → transmettez-la au client.
2. **Le client l'active** à la première ouverture (écran d'activation :
   clé + nom d'agence + contact) → l'installation apparaît dans votre
   tableau de bord avec son IP, sa version, ses contacts.
3. **Suivi** : le tableau de bord trie les installations par « vu pour la
   dernière fois » ; > 30 jours sans heartbeat = installation dormante.
4. **Fraude / impayé** : bouton « Bloquer » sur une installation, ou
   « Révoquer » sur une licence → verrouillage à leur prochaine connexion
   (au bout de 30 jours maximum même s'ils restent hors ligne).

## Limites assumées (honnêteté technique)

Un logiciel exécuté chez le client ne peut jamais être 100 % inviolable :
quelqu'un de très motivé peut modifier des fichiers locaux. Les mesures
ci-dessus rendent la fraude **difficile, visible et réversible** :
activation signée, empreinte machine, sièges limités, revocation à distance,
télémétrie d'usage. Feuille de route : signature du manifest de mises à
jour, attestation chiffrée des heartbeats, alertes email (N installations
nouvelles, licence en limite de sièges).
