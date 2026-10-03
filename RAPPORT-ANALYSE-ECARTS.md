# RAPPORT D'ANALYSE D'ÉCARTS
## Plateforme de gestion immobilière avec IA — Audit « bout à bout » vs Cahier des charges v1.3

**Date** : audit complet du code réel (20 260 lignes TypeScript, 32 routes API, 16 vues, 17 modèles Prisma) confronté au cahier des charges v1.3, module par module (A → N).
**Méthode** : lecture intégrale du backend et du frontend par deux agents d'audit indépendants + vérification ciblée des affirmations critiques (preuves fichier:ligne) + greps transverses.

---

## 1. Base livrée et validée (rappel)

Le socle métier est solide et testé (650/650 vérifications curl, QA navigateur, invariants financiers) :
- Biens hiérarchiques (immeuble → étage → unité) + création en masse + consolidation automatique
- Documents (dépôt, catégories, expiration, complétude), Coûts (coût de revient), Charges (récurrentes, refacturables)
- Location complète : locataires, baux, échéanciers auto, encaissement < 30 s avec quittance numérotée (transaction ACID)
- Factures/quitances A4 imprimables, proforma, avoir, taxes paramétrées
- Vente avec fiche de plus-value ligne par ligne, Finances entrées/sorties + comptes, Tableau de bord, Rapports imprimables + CSV
- Assistant IA conversationnel (chiffres, sources, confiance, actions soumises à validation)
- Design system « luxe discret » complet, clair/sombre, mobile

---

## 2. ÉCARTS CRITIQUES — P0 (sécurité & exactitude, à corriger en priorité absolue)

### 2.1 Aucune autorisation serveur 🔴
- **Aucun middleware** (`middleware.ts` absent) et **aucune vérification de session** dans les routes API : toutes les routes (GET/POST/PATCH/DELETE, y compris suppression de biens, mouvements, données financières) sont accessibles **sans être connecté**.
- `getCurrentUser()` n'est appelée que dans 1 route métier (`invoices/[id]/route.ts`) et uniquement pour un `console.log`.
- Les rôles (SUPERADMIN | ADMIN | OWNER | MANAGER | ACCOUNTANT) sont **affichés mais jamais appliqués** : aucune permission vérifiée nulle part.
- **Impact** : en production, n'importe qui peut lire et détruire toutes les données.

### 2.2 Mots de passe en clair 🔴
- Comparaison `password !== user.password` (`auth/login/route.ts:13`), champ `password String @default("demo2026")`, aucune lib de hash (bcryptjs/argon2 absents).
- Pas d'inscription de nouvelle agence (self-signup) ni de réinitialisation de mot de passe (écrans absents aussi).

### 2.3 Échéances figées : UPCOMING ne devient jamais LATE 🔴
- Le statut LATE n'est posé qu'à la création du bail (`leases/route.ts:125`) ou lors d'un paiement partiel (`payments/route.ts:82`).
- `/api/dues` lit le statut tel qu'en base, sans recalcul. Une échéance arrivée à échéance et impayée reste « À venir » : **invisibles dans les alertes** (filtre LATE/PARTIAL), **sous-comptées au dashboard et dans les KPI de recouvrement, mal présentés à l'IA**.
- Il n'existe aucune tâche planifiée (cron) : les échéanciers ne se régénèrent jamais.

### 2.4 Échéanciers non régénérés dans le temps 🔴
- **Baux** : les échéances sont générées une fois, de la date de début à `endDate` (borne 240). Un bail TACIT dont le terme arrive ne génère plus rien → plus aucun loyer attendu, recouvrement faussé.
- **Charges récurrentes** : occurrences matérialisées jusqu'à « aujourd'hui + 3 mois » uniquement (`charges/route.ts:56-70`), jamais régénérées.

### 2.5 Taxes : `appliesTo` ignoré sur les quittances 🟠
- `/api/payments` applique **toutes** les taxes actives (`tax.findMany({ where: { agencyId, active: true } })`) sans le filtre `appliesTo` (RENT|CHARGES|ALL) qu'applique correctement `/api/invoices` — une taxe « charges » se retrouverait sur une quittance de loyer.

### 2.6 Plus-value de vente potentiellement faussée 🟠
- La ligne « Charges d'exploitation cumulées » (`sales/[id]/route.ts:26-43`, idem `calc.ts`) somme **toutes** les charges du bien **y compris impayées (TO_PAY)** et **ignore** les sorties de trésorerie manuelles (Tx OUT sans ref) → plus-value sur/sous-estimée dans les deux sens. Définition à figer (ex. charges payées uniquement) et libeller.

### 2.7 Multi-agence nominal, pas réel 🟠
- `getAgencyId()` renvoie toujours la **première agence de la table**, jamais l'agence de l'utilisateur connecté. L'isolation tient uniquement parce qu'une seule agence existe.
- Fuites résiduelles : requêtes filles sans `agencyId` dans `sales/[id]` (coûts/charges/paiements) et `properties/[id]` (count enfants) — neutralisées aujourd'hui, fragiles demain.

---

## 3. ÉCARTS DU PHASE 1 (promis en MVP) — module par module

### A. Biens — couverture ~80 %, écarts :
- **Vue carte géographique absente** : GPS (`gpsLat/gpsLng`) existe au schéma, jamais lu ni affiché, aucune lib de carte.
- **Photos** : une seule photo (`photoUrl`), pas de galerie multi-images, pas d'upload photo (ni dans le wizard).
- **Import Excel/CSV absent** ; export CSV absent sur la liste des biens (présent seulement sur finances et rapports).

### B. Documents (GED) — ~55 %, écarts :
- **Versionnage absent**, **OCR plein texte absent**, **partage par lien temporaire absent**.
- Checklist limitée au % global ; limite fichier 1,2 Mo, stockage inline base64, échec silencieux au-delà (le client seul sait via `fileStored:false`).

### C. Coûts — ~90 %. Financement non structuré (apport/crédit/taux/mensualités = simple catégorie FINANCING).

### D. Charges — ~70 %, écarts :
- **Répartition multi-unités absente** (superficie/nombre/clé personnalisée) : une charge est rattachée à un seul bien.
- **Budget** : le champ existe, le KPI existe, mais le budget n'est **pas saisissable** dans le formulaire et aucune comparaison budget vs réel n'est tracée.

### E. Location — ~65 %, écarts :
- **Bail PDF imprimable ABSENT** (seules quittance/facture/rapports sont imprimables).
- **Pénalités de retard paramétrables absentes** (aucun champ, aucun calcul).
- **Indexation/révision de loyer absente** ; **colocation absente**.
- **Restitution de caution** : le dépôt est saisi et affiché, mais aucun workflow de sortie (ni Tx, ni statut).

### F. Vente — ~75 %, écarts :
- **Paiement échelonné cosmétique** : le mode INSTALLMENTS existe mais sans échéancier d'encaissement ni suivi des versements.
- Acheteur = champs plats sur Sale (pas d'entité réutilisable avec historique).

### G. Rentabilité — ~70 %, écarts :
- **Scénarios « et si » absents** (aucun endpoint de simulation) ; **prévisionnel vs réalisé absent**.
- Plus-value latente basée sur `currentValue` saisi à la main (pas d'estimation).

### H. Encaissements & facturation — ~80 %, écarts :
- **Refacturation déconnectée** : le flag « refacturable au locataire » existe sur les charges, mais la création de facture CHARGES est un formulaire de lignes manuelles — **aucun flux** qui pré-remplit la facture avec les charges refacturables.
- **Conversion proforma → facture définitive absente**.
- **Paiements groupés** (plusieurs échéances en un encaissement) absents.

### I. Finances — ~85 %. **Verrouillage de période absente** ; export CSV limité aux mouvements.

### J. Tableaux de bord — ~75 %, écarts :
- **Sélecteur de période GLOBAL de la topbar absent** (le cahier l'exige) — sélecteurs locaux seulement (finances, rapports), dashboard codé sur 12 mois.
- **Rapports planifiés absents**.

### K. Assistant IA — ~40 %, écarts :
- **K.1 Extraction OCR documentaire ABSENT** : aucun endpoint n'analyse un document déposé ; aucun pré-remplissage.
- **K.3** : prévisions de trésorerie absentes ; détection d'anomalies non calculée (question générique traitée par le LLM sur agrégats) ; estimation de valeur absente ; score de risque simpliste (`lateCount × 25`).
- **K.4 Rédaction de relances/courriers ABSENT** : l'action `send_reminder` est déclarée au prompt mais aucune génération de courrier n'existe.
- **K.5** : journalisation IA absente ; bascule multi-modèles absente (un seul SDK z-ai-web-dev-sdk, pas OpenRouter configurable) ; **aucun compteur de quota**.
- Les actions proposées par l'IA ne font qu'un toast + navigation : conforme au principe « l'humain valide », mais **aucune action n'est réellement câblée** derrière (créer un bail / enregistrer un paiement depuis l'IA = impossible).

### L. Notifications — ~45 %, écarts :
- Cloche + 4 typologies d'alertes OK. **Statut lu/non-lu absent**, **agenda absent**, **tâches absentes**, **interventions/incidents absents** (alimentation des charges impossible).

### M. Administration — ~35 %, écarts :
- **Gestion des utilisateurs ABSENT** : tableau en lecture seule, aucune API de création/édition/désactivation/réinitialisation.
- **Journal d'audit ABSENT** (modèle inexistant ; seul un `console.log`).
- **Cloisonnement multi-propriétaires ABSENT** : `User` n'est lié à aucun `Owner`, aucune route ne filtre par propriétaire — le filtre « Propriétaire » de la liste des biens est un simple filtre visuel côté client.
- **Sauvegarde/export global ABSENT** (aucun endpoint backup).
- Modèles de documents paramétrables : partiel (mentions légales, préfixes OK ; pas de modèle de bail/relance).

### N. SaaS — ~5 % (assumé phase 2) : ABSENT en totalité
- Pas de self-signup d'agence, pas de plans d'abonnement, pas de quotas (biens/utilisateurs/IA), pas d'essai, pas de suspension, **pas de console super-admin** (le rôle SUPERADMIN existe comme chaîne, sans aucune utilisation).

---

## 4. ÉCARTS TRANSVERSES

| Point | Statut | Détail |
|---|---|---|
| Multi-devises à l'affichage | **Partiel plafonné GNF** | Les taux USD/EUR sont gérés en Paramètres mais **jamais exploités** : aucune vue n'affiche de montant converti, « (GNF) » codé en dur dans tous les formulaires, le composant Money a un prop devise jamais utilisé |
| i18n | Absent | next-intl absent, tous les textes français codés en dur (le cahier exige « aucun texte codé en dur ») |
| DataTable avancé | Partiel | Tri, recherche, en-tête fixe, pagination client OK ; **vues enregistrées, choix des colonnes, densité réglable, pagination serveur, export intégré absents** |
| Recherche globale | Partiel | Couvre biens/locataires/factures/baux ; **manquent propriétaires, documents, ventes, échéances** (le kind « due » est même déclaré sans implémentation) |
| Bouton « Nouveau » | Partiel | 6 actions proposées ; les intentions `owner` et `cost` existent dans le store sans entrée au menu |
| Manque à gagner (vacance) | Partiel | Calculé, mais `vacantSince = date de création du bien` au lieu de la fin du dernier bail → potentiellement surestimé |
| Inscription / MDP oublié | Absent | Écran de connexion uniquement |
| Automatisation (cron) | Absente | Tout est recalculé à la lecture ; aucune tâche planifiée |
| Emails / SMS / WhatsApp | Absents | Conforme au cahier (phase 2 assumé), la quittance note « à transmettre par l'agence » |
| Mobile money | Champ texte | Aucune intégration opérateur (phase 2) |

---

## 5. RISQUES TECHNIQUES DE QUALITÉ INTERNE

1. **Float vs NUMERIC** (SQLite) : montants en Float ; le solde des comptes est entretenu par incrément/décrément successifs — risque théorique d'erreur cumulée sur des milliers de mouvements (atténué en pratique : GNF entier, sans décimales).
2. **Stockage des fichiers** : base64 inline limité à 1,2 Mo — pas de stockage objet ni d'upload multipart (dégradation silencieuse au-delà du seuil).
3. **FxRate non historisé** : une ligne par devise écrasée à chaque mise à jour (pas de traçabilité des taux passés — les conversions rétroactives seront faussées quand la conversion sera exploitée).
4. **Taxes seedées désactivées** (`active:false`) : la facturation teste le chemin des taxes mais aucune taxe n'est active dans la démo.

---

## 6. TABLEAU SYNTHÉTIQUE PAR MODULE DU CAHIER DES CHARGES

| Module | Couverture | Écart dominant |
|---|---|---|
| A — Biens | ~80 % | Carte GPS, galerie photos, import/export |
| B — GED documents | ~55 % | Versionnage, OCR, partage, stockage |
| C — Coûts d'acquisition | ~90 % | Financement structuré |
| D — Charges | ~70 % | Répartition multi-unités, budget réel |
| E — Location | ~65 % | Bail PDF, pénalités, indexation, caution |
| F — Vente | ~75 % | Échéancier d'encaissement, entité acheteur |
| G — Rentabilité | ~70 % | Scénarios, prévisionnel vs réalisé |
| H — Facturation | ~80 % | Flux refacturation, proforma→facture, groupés |
| I — Finances | ~85 % | Verrouillage de période |
| J — Tableaux de bord | ~75 % | Période globale, rapports planifiés |
| K — IA | ~40 % | OCR, prévisions, rédaction, journal, quota |
| L — Notifications | ~45 % | Lu/non-lu, agenda, tâches, interventions |
| M — Administration | ~35 % | Utilisateurs, permissions, audit, cloisonnement |
| N — SaaS | ~5 % | Intégralement reporté (phase 2 assumée) |

---

## 7. PLAN DE RATTRAPAGE RECOMMANDÉ (priorisé)

### Vague 1 — Sécurité & exactitude (P0, à faire avant tout usage réel)
1. **Middleware d'authentification** + vérification de session sur les 32 routes + matrice de permissions par rôle (ADMIN tout, MANAGER sans paramètres, ACCOUNTANT lecture+finances, OWNER cloisonné à son périmètre).
2. **Hash des mots de passe** (bcryptjs) + **gestion des utilisateurs** (CRUD API + onglet Utilisateurs actif) + réinitialisation.
3. **Ticker d'échéances** : recalcul UPCOMING→LATE à la lecture (ou service planifié) + **régénération de l'échéancier** des baux TACIT au-delà de endDate + **régénération des occurrences** de charges récurrentes au-delà de +3 mois.
4. Respect du filtre `appliesTo` des taxes dans `/api/payments`.
5. Figer et libeller la définition de la plus-value (charges payées uniquement, avec mention explicite).
6. `getAgencyId()` dérivé de la session (prêt pour le multi-agence réel).

### Vague 2 — Compléter le MVP promis (P1)
7. Sélecteur de période global en topbar, branché sur dashboard/loyers/charges/finances.
8. **Bail PDF imprimable** (réutiliser le pattern facture) + **modèle de relance de loyer** imprimable.
9. **Flux refacturation** : facture CHARGES pré-remplie depuis les charges refacturables + conversion **proforma → facture**.
10. **Paiements groupés multi-échéances** + **échéancier d'encaissement** d'une vente échelonnée + **restitution de caution** (Tx OUT + statut).
11. Budget des charges : saisie + courbe budget vs réel.
12. **Multi-devises à l'affichage** : conversion via FxRate, montant d'origine en secondaire.
13. Export CSV généralisé (biens, locataires, baux, échéancier) + **import CSV biens/locataires**.
14. Galerie photos multi-images + upload.
15. Recherche globale élargie (+ documents, ventes, propriétaires, échéances).
16. **Cloisonnement propriétaires** (User↔Owner + filtres serveur) + **journal d'audit**.
17. Notifications : lu/non-lu + interventions/incidents alimentant les charges + mini-agenda.
18. Verrouillage de période optionnel + sauvegarde/export global (JSON).

### Vague 3 — Phase 2 du cahier (P2)
19. IA : extraction OCR documentaire (K.1), prévisions/anomalies/estimation (K.3), rédaction de relances (K.4), journal IA + compteur de quota + bascule de modèles configurables (K.5), actions réellement câblées derrière validation.
20. SaaS : self-signup, plans/quotas, essai, suspension, console super-admin.
21. Notifications e-mail/SMS/WhatsApp, rapports planifiés, intégration mobile money réelle.
22. Scénarios « et si », prévisionnel vs réalisé, vue carte GPS.
23. Versionnage documents, OCR plein texte, partage par liens temporaires.
24. Indexation de loyer, colocation, pénalités paramétrables.
25. i18n (next-intl), DataTable avancé (vues/colonnes/densité), stockage objet pour fichiers volumineux.

---

## 8. CONCLUSION

**Le socle métier du MVP est réel, cohérent et robuste** (transactions ACID, invariants de trésorerie, numérotation atomique, moteur de calcul unique, design system conforme). En revanche :

- **3 chantiers P0 non négociables** avant tout usage réel : autorisation serveur (aucune route protégée), mots de passe en clair, et statuts d'échéances figés (les retards deviennent invisibles au fil du temps — c'est un défaut d'exactitude métier, pas cosmétique).
- **Le module le plus en retard du Phase 1 est l'Administration** (utilisateurs, permissions, audit, cloisonnement) — c'est précisément ce qui conditionne le P0 ci-dessus.
- **Le module IA est à ~40 %** : l'assistant conversationnel est conforme (K.2) et bien gardé-fou, mais tout le reste du module K (OCR, prévisions, rédaction, journalisation, quota) reste à construire — c'est la phase 2 du cahier.
- **La dimension SaaS (N) est volontairement absente** et conforme au phasage.
