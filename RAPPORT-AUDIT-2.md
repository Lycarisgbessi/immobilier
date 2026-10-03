# RAPPORT D'AUDIT N°2 — Plateforme « Domaine » (gestion immobilière IA)

**Date** : 5 octobre 2026 · **Périmètre** : système complet, re-audit indépendant de bout en bout
**Méthode** : aucune confiance dans les suites précédentes — relecture statique, tests API live multi-rôles, vérification navigateur (agent-browser), invariants financiers recalculés.

---

## 1. Verdict global

| Domaine | Résultat |
|---|---|
| Compilation / qualité statique | tsc 0 erreur (src/) · ESLint 0 erreur · 25 039 lignes TS · 36 routes API |
| Suite d'audit indépendante | **107/107** (3 exécutions consécutives stables) |
| Régression vagues précédentes | audit-suite 65/65 · suite-14 42/42 |
| **Total vérifications API** | **214 PASS / 0 FAIL** |
| Navigateur (admin + propriétaire + sombre + mobile) | Validé, captures a1–a5 |
| Invariants trésorerie | Solde = somme des mouvements ✓ · soldes restaurés après tests ✓ |

---

## 2. L'écart majeur découvert — et corrigé

**Le cloisonnement propriétaire en lecture était quasi inexistant.**

- Constat initial (statique) trompeur : les gardes `requireStaff()` existaient dans les fichiers…
- Test live décisif : avec un cookie **propriétaire** (compte OWNER cloisonné), **tous** les GET métier répondaient `200` avec les données de **toute l'agence** :

  `leases · tenants · owners · docs · payments · sales · invoices · charges · costs · tx · accounts · dues · alerts` → 13 routes, y compris **les soldes bancaires** et les baux des autres propriétaires. Les gardes n'étaient appelées que dans POST/PATCH (écritures), jamais dans les lectures.

**Correctifs appliqués (13 fichiers) :**

| Route | Avant | Après |
|---|---|---|
| leases, dues, tenants, invoices, charges, costs, sales, docs, payments | 200 agence entière | 200 **scopé** au périmètre (biens possédés **+ unités** via `parent.ownerId`) |
| tx, accounts (trésorerie) | 200 agence entière | **403** réservé au personnel |
| owners (registre) | 200 agence entière | **403** réservé au personnel |
| alerts | agence entière | 4 requêtes internes scopées |
| POST ai/chat | contexte agence entière envoyé au modèle | contexte **limité au périmètre** du propriétaire |
| search | seuls les biens étaient filtrés | toutes entités scopées, type « propriétaire » masqué aux OWNER |

Preuves : pour chaque route scopée, la suite vérifie **0 élément hors périmètre** dans le contenu renvoyé (pas seulement le code HTTP).

---

## 3. Autres écarts trouvés et corrigés dans la foulée

1. **Unités sans propriétaire** : les unités créées « en masse » n'héritaient pas du `ownerId` du parent → invisibles au propriétaire via le filtre strict. Corrigé (héritage + backfill des 8 unités existantes).
2. **UX propriétaire incohérente** : la navigation montrait toutes les vues, dont plusieurs renvoyaient des 403 à l'action. Corrigé : vue « Finances » masquée aux non-staff + hook `useCanWrite()` et **gating complet des boutons d'écriture** dans rents, leases, invoices, charges, tenants, documents, property-detail (créations, encaissements, restitution de caution, conversions, suppressions…).
3. **Déconnexion qui ne déconnectait pas visuellement** : la session serveur mourait mais l'écran restait sur le shell. Corrigé : purge du cache TanStack + rechargement complet (`window.location.assign`) — retour immédiat à l'écran de connexion, zéro résidu en mémoire (postes partagés).
4. **Hygiène des données de démo** : 10 factures de test d'anciennes sessions (« ZZ-TEST », « Client Test ») polluaient la numérotation → purgées (respect des FK, `paymentId` null uniquement).

---

## 4. Ce qui a été validé sans réserve (non exhaustif)

- **Sécurité** : middleware 401 sans session sur tout `/api/*` (publics : login, bootstrap) ; login scrypt avec migration transparente des mots de passe hérités ; 401 générique (pas d'énumération d'emails) ; 403 « Compte désactivé » ; bootstrap public réduit à l'identité d'agence ; gardes admin/staff sur users, settings, audit, backup.
- **CRUD utilisateurs** : hash scrypt vérifié par connexion, 400 mdp court / rôle invalide, 409 email dupliqué, anti-lockout (auto-désactivation, auto-suppression, dernier admin), reset de mot de passe suivi d'une connexion réussie, suppression puis 401.
- **Moteur temporel** : bascule UPCOMING→LATE, échéancier TACIT régénéré **au-delà** de la date de fin (vérifié en base), occurrences de charges.
- **Flux financier de bout en bout** (sur données TEST isolées puis purgées, soldes restaurés à l'identique) :
  - paiement simple 1 000 000 GNF avec taxe RENT 10 % → quittance **1 100 000**, caisse crédité du **HT** (convention correcte) ;
  - paiement groupé 2 échéances → 1 quittance, 2 allocations oldest-first ;
  - sur-paiement → ligne « Avance sur loyers futurs » 300 000 ;
  - charge rebillable → refacturation (refsJson) → exclusion automatique de la liste ;
  - proforma → conversion → nouvelle facture INVOICE/ISSUED avec nouveau numéro FA ;
  - restitution de caution → Tx OUT + 409 au second appel ;
  - verrouillage de période → 409 `PERIOD_LOCKED` sur écriture rétroactive, levée propre ;
  - sauvegarde JSON sans aucun mot de passe, en `Content-Disposition: attachment` ;
  - journal d'audit peuplé (PAYMENT/CREATE/LOCK…), filtres fonctionnels ;
  - recherche multi-types (bien, locataire) avec cloisonnement respecté.
- **Frontend** : période globale 3/6/12/24 m, conversions MoneyFx (≈ $/€) sur les KPI, CRUD utilisateurs avec auto-gardes, journal d'audit paginé/filtré, cloisonnement visible à l'écran (le propriétaire voit exactement Villa Kipé + Terrain Sonfonia et leurs données), mode sombre, mobile 390 px.

---

## 5. Observations documentées (non bloquantes)

| # | Observation | Recommandation |
|---|---|---|
| 1 | Journal d'audit en ajout seul : 364 entrées, croît avec l'usage et les tests | En production, prévoir une politique d'archivage (export mensuel) |
| 2 | `DELETE /api/invoices` n'existe pas (405) — choix cohérent pour des pièces comptables (annulation only) | À conserver ; documenter dans le manuel |
| 3 | Les **anciennes** suites (audit-suite, suite-14) créent des données de test sans les nettoyer | Utiliser à l'avenir `.zscripts/audit-refait/audit.sh`, auto-nettoyant (soldes et périmètre restaurés) |
| 4 | Les tests consomment des numéros de quittance/facture (séquence croissante) | Normal en comptabilité ; sans impact |
| 5 | Comptes démo : `admin` a le rôle ADMIN (pas de SUPERADMIN distinct) | Suffisant pour la démo ; créer un SUPERADMIN dédié avant production |
| 6 | Restent hors périmètre (vague 3 du plan initial) : OCR IA, console super-admin SaaS, e-mail/SMS, carte GPS, i18n, versionnage de documents, indexation/colocation/pénalités, import CSV, galerie photos multi | Plan d'évolution séparé |

---

## 6. Conclusion

Le système passe désormais **214 vérifications indépendantes** (API + intégrité + contenu scopé) et l'expérience est vérifiée au navigateur pour les deux profils. L'écart de sécurité majeur identifié par cet audit — lectures non cloisonnées pour les comptes propriétaires, trésorerie et registre exposés — est corrigé, testé et prouvé. La plateforme est cohérente de bout en bout : matrice de rôles appliquée au **code HTTP comme au contenu renvoyé comme à l'interface**.

*Artefacts : suite `.zscripts/audit-refait/audit.sh` (107 vérifications), captures `a1–a5`, journal `worklog.md` (Task ID 15).*
