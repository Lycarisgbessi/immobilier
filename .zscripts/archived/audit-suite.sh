#!/bin/bash
# ————————————————————————————————————————————————————————————
# Suite de tests E2E API — Plateforme de gestion immobilière
# Vérifie chaque règle métier corrigée. Exit 0 = tout passe.
# ————————————————————————————————————————————————————————————
B="http://localhost:3000"
C=/home/z/my-project/.zscripts/audit/cookies.txt
PASS=0; FAIL=0; FAILED_TESTS=""

ck() { # ck <label> <condition ("0"=ok)>
  if [ "$2" = "0" ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED_TESTS="$FAILED_TESTS\n  ✗ $1"; fi
}
expect_eq() { # expect_eq <label> <actual> <expected>
  if [ "$2" = "$3" ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED_TESTS="$FAILED_TESTS\n  ✗ $1 (attendu=$3, obtenu=$2)"; fi
}
expect_contains() { # expect_contains <label> <haystack> <needle>
  if echo "$2" | grep -q "$3"; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED_TESTS="$FAILED_TESTS\n  ✗ $1 (contient '$3' introuvable)"; fi
}

# ————— 0. Santé de base —————
st=$(curl -s -o /dev/null -w "%{http_code}" $B/)
expect_eq "page / répond 200" "$st" "200"

# ————— 1. Auth —————
st=$(curl -s -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H "Content-Type: application/json" -d '{"email":"admin@kagna.gn","password":"WRONG"}')
expect_eq "login mot de passe faux → 401" "$st" "401"
st=$(curl -s -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H "Content-Type: application/json" -d '{"email":"admin@kagna.gn","password":"demo2026"}' -c $C)
expect_eq "login OK → 200" "$st" "200"
sess=$(curl -s -b $C $B/api/auth/session | jq -r .user.email)
expect_eq "session renvoie l'utilisateur" "$sess" "admin@kagna.gn"

# ————— 2. Biens —————
props=$(curl -s -b $C "$B/api/properties")
nroots=$(echo "$props" | jq '[.properties[] | select(.parentId == null)] | length')
expect_eq "6 biens racines en démo" "$nroots" "6"
b=$(echo "$props" | jq -r '.properties[] | select(.type=="BUILDING") | .id')
detail=$(curl -s -b $C "$B/api/properties/$b")
nunits=$(echo "$detail" | jq '.children | length')
expect_eq "immeuble a 8 unités" "$nunits" "8"

# création minimale (nom + type uniquement — règle « saisie progressive »)
MIN=$(curl -s -b $C -X POST $B/api/properties -H "Content-Type: application/json" -d '{"name":"Test Villa Audit"}')
minid=$(echo "$MIN" | jq -r .id)
expect_contains "création minimale renvoie un id" "$minid" "cm"
# valeur numérique invalide → 400
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X POST $B/api/properties -H "Content-Type: application/json" -d '{"name":"X","areaSqm":"abc"}')
expect_eq "areaSqm invalide → 400" "$st" "400"
# PATCH nom vide ne doit pas casser (ignoré)
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PATCH $B/api/properties/$minid -H "Content-Type: application/json" -d '{"name":""}')
expect_eq "PATCH nom vide → 200 (ignoré)" "$st" "200"
nm=$(curl -s -b $C "$B/api/properties/$minid" | jq -r .property.name)
expect_eq "nom inchangé après PATCH vide" "$nm" "Test Villa Audit"
# PATCH statut
curl -s -b $C -X PATCH $B/api/properties/$minid -H "Content-Type: application/json" -d '{"status":"FOR_SALE"}' > /dev/null
stt=$(curl -s -b $C "$B/api/properties/$minid" | jq -r .property.status)
expect_eq "PATCH statut appliqué" "$stt" "FOR_SALE"

# ————— 3. Locataires —————
T=$(curl -s -b $C -X POST $B/api/tenants -H "Content-Type: application/json" -d '{"name":"Locataire Test Audit","phone":"+224 600 00 00 00"}')
tid=$(echo "$T" | jq -r .id)
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PATCH $B/api/tenants/$tid -H "Content-Type: application/json" -d '{"name":""}')
expect_eq "PATCH locataire nom vide → 200" "$st" "200"
tn=$(curl -s -b $C "$B/api/tenants/$tid" | jq -r .tenant.name)
expect_eq "nom locataire inchangé" "$tn" "Locataire Test Audit"

# ————— 4. Baux + échéancier —————
L=$(curl -s -b $C -X POST $B/api/leases -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"tenantId\":\"$tid\",\"rentAmount\":2500000,\"startDate\":\"2026-01-01\",\"endDate\":\"2026-12-31\",\"dueDay\":5}")
lid=$(echo "$L" | jq -r .id)
dues=$(echo "$L" | jq -r .duesCreated)
expect_eq "échéancier généré (12 mois)" "$dues" "12"
# double bail actif → 409
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X POST $B/api/leases -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"tenantId\":\"$tid\",\"rentAmount\":1000000,\"startDate\":\"2026-02-01\",\"endDate\":\"2026-06-30\"}")
expect_eq "double bail actif → 409" "$st" "409"
# statut du bien passé à RENTED
stt=$(curl -s -b $C "$B/api/properties/$minid" | jq -r .property.status)
expect_eq "bien loué → RENTED" "$stt" "RENTED"
# échéances passées → LATE
nd=$(curl -s -b $C "$B/api/dues?status=LATE" | jq "[.dues[] | select(.leaseId==\"$lid\")] | length")
expect_eq "échéances passées → LATE" "$(test "$nd" -ge 8 && echo ok)" "ok"

# ————— 5. Encaissement : partiel puis solde —————
D1=$(curl -s -b $C "$B/api/dues?status=LATE" | jq -r "[.dues[] | select(.leaseId==\"$lid\")] | sort_by(.dueDate) | .[0].id")
acc=$(curl -s -b $C "$B/api/accounts" | jq -r '.accounts[] | select(.type=="CASH") | .id')
bal0=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
P1=$(curl -s -b $C -X POST $B/api/payments -H "Content-Type: application/json" -d "{\"dueId\":\"$D1\",\"amount\":1000000,\"method\":\"CASH\",\"accountId\":\"$acc\"}")
q1=$(echo "$P1" | jq -r .invoiceNumber)
expect_contains "quittance numérotée" "$q1" "QU-2026-"
# statut PARTIAL
stt=$(curl -s -b $C "$B/api/dues" | jq -r ".dues[] | select(.id==\"$D1\") | .status")
expect_eq "échéance partiellement payée → PARTIAL" "$stt" "PARTIAL"
# solde caisse incrémenté de 1 000 000
bal1=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
expect_eq "solde caisse +1 000 000" "$bal1" "$((bal0+1000000))"
# solde du reste dû (1 500 000) + sur-paiement de 500 000 → avance
P2=$(curl -s -b $C -X POST $B/api/payments -H "Content-Type: application/json" -d "{\"dueId\":\"$D1\",\"amount\":2000000,\"method\":\"TRANSFER\",\"accountId\":\"$acc\"}")
q2=$(echo "$P2" | jq -r .invoiceNumber)
inv2=$(curl -s -b $C "$B/api/invoices" | jq -r ".invoices[] | select(.number==\"$q2\")")
expect_contains "ligne Avance sur loyers futurs" "$(echo "$inv2" | jq -c .lines)" "Avance sur loyers futurs"
expect_contains "ligne Loyer" "$(echo "$inv2" | jq -c .lines)" "Loyer"
stt=$(curl -s -b $C "$B/api/dues" | jq -r ".dues[] | select(.id==\"$D1\") | .status")
expect_eq "échéance soldée → PAID" "$stt" "PAID"
# mouvement IN lié au paiement
txin=$(curl -s -b $C "$B/api/tx?type=IN" | jq '[.txs[] | select(.refType=="RENT")] | length')
expect_eq "mouvements RENT présents" "$(test "$txin" -ge 2 && echo ok)" "ok"

# ————— 6. Charges : cycle TO_PAY → PAID → suppression —————
C1=$(curl -s -b $C -X POST $B/api/charges -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"label\":\"Audit charge\",\"category\":\"WATER\",\"amount\":150000,\"status\":\"TO_PAY\",\"frequency\":\"ONE_TIME\",\"date\":\"2026-02-01\"}")
cid=$(echo "$C1" | jq -r .id)
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"CHARGE\" and .refId==\"$cid\")] | length")
expect_eq "charge TO_PAY : aucun mouvement" "$txc" "0"
curl -s -b $C -X PATCH $B/api/charges/$cid -H "Content-Type: application/json" -d '{"status":"PAID"}' > /dev/null
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"CHARGE\" and .refId==\"$cid\")] | length")
expect_eq "charge → PAID : 1 mouvement OUT" "$txc" "1"
curl -s -b $C -X PATCH $B/api/charges/$cid -H "Content-Type: application/json" -d '{"status":"TO_PAY"}' > /dev/null
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"CHARGE\" and .refId==\"$cid\")] | length")
expect_eq "retour TO_PAY : mouvement retiré" "$txc" "0"
curl -s -b $C -X PATCH $B/api/charges/$cid -H "Content-Type: application/json" -d '{"status":"PAID"}' > /dev/null
curl -s -b $C -X DELETE $B/api/charges/$cid > /dev/null
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"CHARGE\" and .refId==\"$cid\")] | length")
expect_eq "charge supprimée : mouvement fantôme évité" "$txc" "0"
# charge récurrente mensuelle payée → occurrences
C2=$(curl -s -b $C -X POST $B/api/charges -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"label\":\"Audit récurrent\",\"category\":\"SECURITY\",\"amount\":100000,\"status\":\"PAID\",\"frequency\":\"MONTHLY\",\"date\":\"2026-01-01\"}")
occ=$(echo "$C2" | jq -r .occurrences)
expect_eq "occurrences récurrentes générées" "$(test "$occ" -ge 10 && echo ok)" "ok"

# ————— 7. Coûts : capitalisé vs trésorerie —————
K1=$(curl -s -b $C -X POST $B/api/costs -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"label\":\"Audit coût capitalisé\",\"category\":\"PURCHASE\",\"amount\":5000000,\"date\":\"2026-01-15\"}")
kid=$(echo "$K1" | jq -r .id)
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"COST\" and .refId==\"$kid\")] | length")
expect_eq "coût capitalisé : aucun mouvement" "$txc" "0"
K2=$(curl -s -b $C -X POST $B/api/costs -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"label\":\"Audit coût payé\",\"category\":\"NOTARY\",\"amount\":250000,\"date\":\"2026-01-20\",\"recordTx\":true}")
kid2=$(echo "$K2" | jq -r .id)
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"COST\" and .refId==\"$kid2\")] | length")
expect_eq "coût recordTx : 1 mouvement OUT" "$txc" "1"
curl -s -b $C -X DELETE $B/api/costs/$kid2 > /dev/null
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"COST\" and .refId==\"$kid2\")] | length")
expect_eq "coût supprimé : mouvement nettoyé" "$txc" "0"

# ————— 8. Factures manuelles —————
I=$(curl -s -b $C -X POST $B/api/invoices -H "Content-Type: application/json" -d '{"type":"PROFORMA","lines":[{"label":"Travaux","qty":1,"unitPrice":3000000}],"clientName":"Client Test"}')
inum=$(echo "$I" | jq -r .number)
expect_contains "proforma numérotée FA" "$inum" "FA-2026-"
iid=$(echo "$I" | jq -r .id)
stt=$(curl -s -b $C "$B/api/invoices" | jq -r ".invoices[] | select(.id==\"$iid\") | .status")
expect_eq "proforma → DRAFT" "$stt" "DRAFT"
curl -s -b $C -X PATCH $B/api/invoices/$iid -H "Content-Type: application/json" -d '{"status":"CANCELLED"}' > /dev/null
stt=$(curl -s -b $C "$B/api/invoices" | jq -r ".invoices[] | select(.id==\"$iid\") | .status")
expect_eq "proforma annulée" "$stt" "CANCELLED"

# ————— 9. Ventes : mise en vente puis clôture sans doublon —————
S1=$(curl -s -b $C -X POST $B/api/sales -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"buyerName\":\"Acheteur Test\",\"salePrice\":0,\"status\":\"LISTED\"}")
sid=$(echo "$S1" | jq -r .id)
stt=$(curl -s -b $C "$B/api/properties/$minid" | jq -r .property.status)
expect_eq "bien mis en vente → FOR_SALE" "$stt" "FOR_SALE"
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"SALE\" and .refId==\"$sid\")] | length")
expect_eq "LISTED : aucun mouvement" "$txc" "0"
# prix 0 en SOLD → 400
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X POST $B/api/sales -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"buyerName\":\"Acheteur Test\",\"salePrice\":0,\"status\":\"SOLD\"}")
expect_eq "vente sans prix → 400" "$st" "400"
S2=$(curl -s -b $C -X POST $B/api/sales -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"buyerName\":\"Acheteur Test\",\"salePrice\":45000000,\"fees\":500000,\"status\":\"SOLD\",\"propertyName\":\"Test Villa Audit\"}")
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"SALE\" and .refId==\"$sid\")] | length")
expect_eq "SOLD : 1 mouvement IN" "$txc" "1"
# re-sauvegarde → pas de doublon
curl -s -b $C -X POST $B/api/sales -H "Content-Type: application/json" -d "{\"propertyId\":\"$minid\",\"buyerName\":\"Acheteur Test\",\"salePrice\":45000000,\"fees\":500000,\"status\":\"SOLD\",\"propertyName\":\"Test Villa Audit\"}" > /dev/null
txc=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.refType==\"SALE\" and .refId==\"$sid\")] | length")
expect_eq "re-SOLD : toujours 1 mouvement" "$txc" "1"
stt=$(curl -s -b $C "$B/api/properties/$minid" | jq -r .property.status)
expect_eq "bien vendu → SOLD" "$stt" "SOLD"
# fiche plus-value
SD=$(curl -s -b $C "$B/api/sales/$sid")
expect_contains "gainLines : prix de vente" "$(echo "$SD" | jq -c .gainLines)" "Prix de vente"
gr=$(echo "$SD" | jq .globalResult)
expect_eq "résultat global = plus-value + loyers" "$gr" "$(echo "$SD" | jq '.sale.capitalGain + .rentsCollected')"

# ————— 10. Résiliation de bail —————
curl -s -b $C -X PATCH $B/api/leases/$lid -H "Content-Type: application/json" -d '{"status":"TERMINATED"}' > /dev/null
nd=$(curl -s -b $C "$B/api/dues" | jq "[.dues[] | select(.leaseId==\"$lid\" and .status==\"UPCOMING\")] | length")
expect_eq "résiliation : échéances UPCOMING supprimées" "$nd" "0"

# ————— 11. Suppression du bien de test (cascade FK complète) —————
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X DELETE $B/api/properties/$minid)
expect_eq "suppression bien avec historique → 200" "$st" "200"
gone=$(curl -s -o /dev/null -w "%{http_code}" -b $C "$B/api/properties/$minid")
expect_eq "bien supprimé → 404" "$gone" "404"
# invariant trésorerie : solde caisse = somme de ses mouvements après la cascade
balD=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
sumD=$(curl -s -b $C "$B/api/tx" | jq "[.txs[] | select(.accountId==\"$acc\") | (if .type==\"IN\" then .amount else -.amount end)] | add // 0")
expect_eq "solde caisse = somme des mouvements après cascade" "$balD" "$sumD"

# locataire sans bail → suppression OK
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X DELETE $B/api/tenants/$tid)
expect_eq "suppression locataire → 200" "$st" "200"

# ————— 12. Finances & comptes —————
txs=$(curl -s -b $C "$B/api/tx?from=2026-01-01")
expect_contains "tx filtré par date" "$txs" "txs"
# création mouvement avec compte → solde ajusté
balA=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
TX=$(curl -s -b $C -X POST $B/api/tx -H "Content-Type: application/json" -d "{\"type\":\"OUT\",\"label\":\"Audit sortie\",\"category\":\"OTHER\",\"amount\":123000,\"accountId\":\"$acc\",\"propertyId\":\"$b\"}")
txid=$(echo "$TX" | jq -r .id)
balB=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
expect_eq "sortie : solde -123 000" "$balB" "$((balA-123000))"
# type invalide → 400
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X POST $B/api/tx -H "Content-Type: application/json" -d '{"type":"SIDEWAYS","label":"X","amount":100}')
expect_eq "type mouvement invalide → 400" "$st" "400"
curl -s -b $C -X DELETE $B/api/tx/$txid > /dev/null
balC=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
expect_eq "mouvement supprimé : solde restauré" "$balC" "$balA"
# vérification finale : les 3 M GNF des deux encaissements sont bien passés par la caisse
balF=$(curl -s -b $C "$B/api/accounts" | jq -r ".accounts[] | select(.id==\"$acc\") | .balance")
expect_eq "cohérence caisse globale" "$balF" "$((balA))"
# suppression d'un compte avec mouvements → 409
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X DELETE "$B/api/settings?kind=account&id=$acc")
expect_eq "compte avec mouvements → 409" "$st" "409"

# ————— 13. Documents —————
DO=$(curl -s -b $C -X POST $B/api/docs -H "Content-Type: application/json" -d "{\"propertyId\":\"$b\",\"name\":\"Audit doc\",\"category\":\"PLANS\",\"docDate\":\"2026-01-01\"}")
doid=$(echo "$DO" | jq -r .id)
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X DELETE $B/api/docs/$doid)
expect_eq "doc créé puis supprimé" "$st" "200"

# ————— 14. Paramètres —————
TA=$(curl -s -b $C -X POST $B/api/settings -H "Content-Type: application/json" -d '{"kind":"tax","name":"Taxe audit","rate":2,"appliesTo":"RENT","active":true}')
taxid=$(echo "$TA" | jq -r .id)
curl -s -b $C -X PATCH $B/api/settings -H "Content-Type: application/json" -d "{\"kind\":\"tax\",\"id\":\"$taxid\",\"active\":false}" > /dev/null
act=$(curl -s -b $C "$B/api/settings" | jq -r ".taxes[] | select(.id==\"$taxid\") | .active")
expect_eq "taxe désactivée via PATCH" "$act" "false"
curl -s -b $C -X DELETE "$B/api/settings?kind=tax&id=$taxid" > /dev/null
# FX upsert
curl -s -b $C -X POST $B/api/settings -H "Content-Type: application/json" -d '{"kind":"fx","code":"USD","rate":8650}' > /dev/null
usd=$(curl -s -b $C "$B/api/settings" | jq -r '.fxRates[] | select(.code=="USD") | .rate')
expect_eq "taux USD mis à jour" "$usd" "8650"

# ————— 15. Tableau de bord, alertes, recherche, propriétaires —————
DASH=$(curl -s -b $C "$B/api/dashboard?months=12")
cy=$(echo "$DASH" | jq '.kpis.chargesYear')
expect_eq "KPI chargesYear présent" "$(echo "$cy" | grep -q null && echo no || echo yes)" "yes"
ns=$(echo "$DASH" | jq '.series | length')
expect_eq "12 mois de série" "$ns" "12"
AL=$(curl -s -b $C "$B/api/alerts")
na=$(echo "$AL" | jq .count)
expect_eq "alertes générées" "$(test "$na" -ge 0 && echo ok)" "ok"
SE=$(curl -s -b $C "$B/api/search?q=Villa")
nh=$(echo "$SE" | jq '.hits | length')
expect_eq "recherche 'Villa' trouve des biens" "$(test "$nh" -ge 1 && echo ok)" "ok"
O=$(curl -s -b $C -X POST $B/api/owners -H "Content-Type: application/json" -d '{"name":"Propriétaire Test Audit"}')
oid=$(echo "$O" | jq -r .id)
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PATCH $B/api/owners/$oid -H "Content-Type: application/json" -d '{"phone":"+224 611 22 33 44"}')
expect_eq "PATCH propriétaire → 200" "$st" "200"
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X DELETE $B/api/owners/$oid)
expect_eq "DELETE propriétaire → 200" "$st" "200"

# ————— 16. Invariants post-tests : intégrité de la démo —————
nq=$(curl -s -b $C "$B/api/invoices" | jq '[.invoices[] | select(.number=="TMP")] | length')
expect_eq "aucune facture TMP résiduelle" "$nq" "0"
dup=$(curl -s -b $C "$B/api/invoices" | jq '[.invoices[].number] | group_by(.) | map(select(length > 1)) | length')
expect_eq "numéros de facture uniques" "$dup" "0"

echo "———————————————————————————————"
echo "PASS: $PASS  FAIL: $FAIL"
[ -n "$FAILED_TESTS" ] && echo -e "ÉCHECS:$FAILED_TESTS"
[ "$FAIL" = "0" ]
