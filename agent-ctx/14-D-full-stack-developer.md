# Task 14-D — Frontend transverse : période globale, habilitations, administration UI, MoneyFx

Agent : full-stack-developer (14-D)
Date : 2026-10-05
Périmètre : src/lib/store.ts, src/lib/types.ts, src/components/app/ui/bits.tsx, shell.tsx, command-palette.tsx, notifications.tsx, views/{settings,dashboard,finances,charges,properties}.tsx. Non touché : leases.tsx, rents.tsx, invoices.tsx, sales.tsx (14-E).

## Résumé

| Mission | État | Fichier(s) |
|---|---|---|
| store : `period` (3\|6\|12\|24, défaut 12) + `setPeriod` + slots `ownerId`/`dueId` | OK | src/lib/store.ts |
| Topbar : sélecteur période segmenté (hideBelow md) + bandeau verrou + « Un propriétaire » + gating isStaff | OK | shell.tsx |
| `MoneyFx` + hook `useFxRates()` (additif, fallback silencieux 403) | OK | ui/bits.tsx |
| Paramètres : CRUD utilisateurs (admin) / tableau RO (non-admin) | OK | views/settings.tsx |
| Paramètres : onglet Journal d'audit paginé + filtres (staff) | OK | views/settings.tsx |
| Paramètres : verrou de période (input date + lever le verrou) + sauvegarde JSON (admin) | OK | views/settings.tsx |
| Dashboard : store.period (?months=) + KPI MoneyFx | OK | views/dashboard.tsx |
| Finances : période = store (90j/30j supprimés) + KPI MoneyFx | OK | views/finances.tsx |
| Charges : champ Budget mensuel (POST `budget`) + KPI « Budget vs réalisé » (ProgressLux) | OK | views/charges.tsx |
| Biens : dialog propriétaire (createKind "owner" + bouton filtre) + focus `ownerId` | OK | views/properties.tsx |
| Palette : kinds due/owner/sale/doc routés vers les bons slots | OK | command-palette.tsx |
| Notifications : ids lus localStorage `dm_alerts_read`, purge > 7 j, badge non lues, « Tout marquer comme lu » | OK | notifications.tsx |

## Contrats consommés (vérifiés par curl)

- `GET/POST /api/users`, `PATCH/DELETE /api/users/[id]` — erreurs FR body.error → toast.
- `GET /api/audit?page&action&entity&pageSize` → `{logs,total,page,pageSize}` (staff ; 403 reste attendu pour OWNER uniquement).
- `PUT /api/settings` `{lockedUntil: ISO|null}` (admin ; MANAGER → 403 vérifié) ; `agency.lockedUntil` dans bootstrap + settings.
- `GET /api/backup` → attachment JSON (admin) ; MANAGER → 403 vérifié.
- `POST /api/charges` accepte `budget` ; persisté et relu OK (charge de test créée puis supprimée).
- `POST /api/owners` → 201 `{id}` (contrat lu, pas de POST de test pour ne pas polluer les données démo).
- `/api/search` : kinds `owner|due|sale|doc` renvoyés (shapes `{kind,id,title,subtitle,view,refId}`).

## Tests

- `bun run lint` : 0 erreur. `bunx tsc --noEmit` : 0 erreur dans src/ (résiduels examples/ + skills/ hors périmètre).
- GET / 200 dans dev.log, aucune erreur runtime récente (lignes prisma:error = historique pré-respawn 14-B).
- UI headless (session navigateur partagée avec 14-E → fermée aussitôt) : KPI dashboard « 7,2 Md GNF ≈ $837 558,14 · ≈ €770 374,33 », sous-titre « 3 derniers mois » après clic 3 m, badge « 90 non lues », palette OK.

## Notes pour les agents suivants

- 14-E : slot `dueId` déjà posé par la palette (setView("rents", {dueId})) — à consommer dans rents.tsx ; `saleId` alimenté pareil ; lire `useApp(s => s.period)` pour la période.
- Slots store : tout `setView` remet ownerId/dueId (et les autres) à null — pas de nettoyage manuel nécessaire.
- `useFxRates` partage la clé ["settings"] avec la vue Paramètres (même endpoint, payload identique) — invalider ["settings"] rafraîchit aussi les taux.
