#!/usr/bin/env bash
# ————————————————————————————————————————————————————————————
# Suite P1 : photos galerie, échéancier ventes, incidents, mot de
# passe oublié/reset, rétention audit, compteur numérotation, agenda,
# scoping OWNER. Auto-nettoyante.
# ————————————————————————————————————————————————————————————
set -u
BASE="http://localhost:3000"
JAR_A=/tmp/p1-admin.jar; JAR_O=/tmp/p1-owner.jar; JAR_S=/tmp/p1-super.jar
rm -f "$JAR_A" "$JAR_O" "$JAR_S"
PASS=0; FAIL=0; NOTE=0
ok()   { PASS=$((PASS+1)); echo "PASS  $1"; }
ko()   { FAIL=$((FAIL+1)); echo "FAIL  $1  ← $2"; }
note() { NOTE=$((NOTE+1)); echo "NOTE  $1"; }

# helpers
code() { curl -s -o /tmp/p1-body.json -w "%{http_code}" "$@"; }
body() { cat /tmp/p1-body.json; }
jqf()  { jq -r "$1" /tmp/p1-body.json 2>/dev/null; }

echo "════════ A. AUTH : admin / superadmin / owner ════════"
c=$(code -c "$JAR_A" -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@kagna.gn","password":"demo2026"}')
[ "$c" = "200" ] && ok "A1 login admin" || ko "A1 login admin" "$c $(body)"
c=$(code -c "$JAR_S" -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"email":"superadmin@kagna.gn","password":"demo2026"}')
[ "$c" = "200" ] && ok "A2 login superadmin (nouveau compte)" || ko "A2 login superadmin" "$c $(body)"
c=$(code -b "$JAR_S" $BASE/api/auth/session)
[ "$(jqf .user.role)" = "SUPERADMIN" ] && ok "A3 session role=SUPERADMIN" || ko "A3 session role=SUPERADMIN" "$c $(body)"
c=$(code -c "$JAR_O" -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"email":"proprietaire@kagna.gn","password":"demo2026"}')
[ "$c" = "200" ] && ok "A4 login owner" || ko "A4 login owner" "$c $(body)"

echo "════════ B. GALERIE PHOTOS ════════"
c=$(code -b "$JAR_A" -X POST $BASE/api/properties -H 'Content-Type: application/json' -d '{"name":"TEST-P1 Photos","reference":"TEST-P1","type":"VILLA","purpose":"RENTAL","status":"AVAILABLE"}')
PROP=$(jqf .id); [ "$c" = "201" ] && [ -n "$PROP" ] && ok "B1 bien test créé" || ko "B1 bien test" "$c $(body)"
PIX="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
c=$(code -b "$JAR_A" -X POST $BASE/api/properties/$PROP/photos -H 'Content-Type: application/json' -d "{\"dataUrl\":\"$PIX\",\"caption\":\"Façade\"}")
PH1=$(jqf .id); [ "$c" = "201" ] && ok "B2 ajout photo 1" || ko "B2 ajout photo 1" "$c $(body)"
c=$(code -b "$JAR_A" -X POST $BASE/api/properties/$PROP/photos -H 'Content-Type: application/json' -d "{\"dataUrl\":\"$PIX\",\"caption\":\"Salon\"}")
PH2=$(jqf .id); [ "$c" = "201" ] && ok "B3 ajout photo 2" || ko "B3 ajout photo 2" "$c $(body)"
c=$(code -b "$JAR_A" -X POST $BASE/api/properties/$PROP/photos -H 'Content-Type: application/json' -d '{"dataUrl":"https://evil"}')
[ "$c" = "400" ] && ok "B4 dataUrl non-image rejeté" || ko "B4 dataUrl non-image rejeté" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/properties/$PROP/photos)
n=$(jqf '.photos | length'); [ "$c" = "200" ] && [ "$n" = "2" ] && ok "B5 liste = 2 photos" || ko "B5 liste photos" "$c n=$n"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/properties/$PROP/photos/$PH1 -H 'Content-Type: application/json' -d '{"caption":"Façade principale","sort":0}')
[ "$c" = "200" ] && ok "B6 PATCH légende/ordre" || ko "B6 PATCH photo" "$c $(body)"
c=$(code -b "$JAR_O" -X POST $BASE/api/properties/$PROP/photos -H 'Content-Type: application/json' -d "{\"dataUrl\":\"$PIX\"}")
[ "$c" = "403" ] && ok "B7 OWNER POST photo → 403" || ko "B7 OWNER POST photo" "$c"
c=$(code -b "$JAR_O" $BASE/api/properties/$PROP/photos)
[ "$c" = "404" ] && ok "B8 OWNER GET photos bien hors périmètre → 404" || ko "B8 OWNER GET photos hors scope" "$c"
c=$(code -X POST $BASE/api/properties/$PROP/photos -H 'Content-Type: application/json' -d "{\"dataUrl\":\"$PIX\"}")
[ "$c" = "401" ] && ok "B9 sans session → 401" || ko "B9 sans session" "$c"

echo "════════ C. ÉCHÉANCIER VENTE ÉCHELONNÉE ════════"
c=$(code -b "$JAR_A" -X POST $BASE/api/sales -H 'Content-Type: application/json' -d "{\"propertyId\":\"$PROP\",\"buyerName\":\"TEST Acheteur\",\"salePrice\":90000000,\"paymentMode\":\"INSTALLMENTS\",\"saleDate\":\"2026-01-15\"}")
SALE=$(jqf .id); [ "$c" = "200" ] || [ "$c" = "201" ] && ok "C1 vente échelonnée créée" || ko "C1 vente échelonnée" "$c $(body)"
c=$(code -b "$JAR_A" -X POST $BASE/api/sales/$SALE/installments -H 'Content-Type: application/json' -d '{"mode":"generate","count":3,"startDate":"2026-02-01"}')
[ "$c" = "201" ] && ok "C2 génération 3 mensualités" || ko "C2 génération échéancier" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/sales/$SALE/installments)
planned=$(jqf .totals.planned); remaining=$(jqf .totals.remaining)
[ "$c" = "200" ] && [ "$planned" = "90000000" ] && [ "$remaining" = "90000000" ] && ok "C3 totaux : plan complet, reste à encaisser = prix" || ko "C3 totaux" "$c planned=$planned remaining=$remaining"
IID=$(jqf '.installments[0].id')
c=$(code -b "$JAR_A" -X POST $BASE/api/sales/$SALE/installments -H 'Content-Type: application/json' -d '{"mode":"generate","count":2}')
[ "$c" = "409" ] && ok "C4 re-génération → 409 (déjà planifié)" || ko "C4 re-génération" "$c $(body)"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/installments/$IID -H 'Content-Type: application/json' -d '{"action":"pay"}')
[ "$c" = "200" ] && ok "C5 encaissement échéance 1 (Tx généré)" || ko "C5 encaissement" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/sales/$SALE/installments)
paid=$(jqf .totals.paid); remaining2=$(jqf .totals.remaining)
[ "$paid" = "30000000" ] && [ "$remaining2" = "60000000" ] && ok "C6 encaissé = 30 M, reste = 60 M" || ko "C6 totaux après pay" "paid=$paid remaining=$remaining2"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/installments/$IID -H 'Content-Type: application/json' -d '{"action":"pay"}')
[ "$c" = "409" ] && ok "C7 double encaissement → 409" || ko "C7 double encaissement" "$c"
c=$(code -b "$JAR_A" -X DELETE $BASE/api/installments/$IID)
[ "$c" = "409" ] && ok "C8 DELETE échéance payée → 409" || ko "C8 DELETE payée" "$c"
TXID=$(jqf .installments[0].txId)
c=$(code -b "$JAR_A" -X PATCH $BASE/api/installments/$IID -H 'Content-Type: application/json' -d '{"action":"unpay"}')
[ "$c" = "200" ] && ok "C9 annulation encaissement (unpay)" || ko "C9 unpay" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/tx)
inv=$(jqf '[.txs[] | select(.refType=="SALE" and .refId=="'$SALE'")] | length' 2>/dev/null)
[ "$inv" = "0" ] && ok "C10 Tx supprimé après unpay" || ko "C10 Tx après unpay" "txs SALE=$inv"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/installments/$IID -H 'Content-Type: application/json' -d '{"action":"pay"}')
[ "$c" = "200" ] && ok "C11 re-encaissement" || ko "C11 re-encaissement" "$c"
c=$(code -b "$JAR_O" -X PATCH $BASE/api/installments/$IID -H 'Content-Type: application/json' -d '{"action":"unpay"}')
[ "$c" = "403" ] && ok "C12 OWNER unpay → 403" || ko "C12 OWNER unpay" "$c"

echo "════════ D. INTERVENTIONS / INCIDENTS ════════"
c=$(code -b "$JAR_A" -X POST $BASE/api/incidents -H 'Content-Type: application/json' -d "{\"propertyId\":\"$PROP\",\"title\":\"TEST-P1 Fuite toiture\",\"severity\":\"HIGH\",\"description\":\"Infiltration salon\"}")
INC=$(jqf .id); [ "$c" = "201" ] && ok "D1 intervention créée" || ko "D1 intervention" "$c $(body)"
c=$(code -b "$JAR_A" -X POST $BASE/api/incidents -H 'Content-Type: application/json' -d '{"title":""}')
[ "$c" = "400" ] && ok "D2 titre vide → 400" || ko "D2 titre vide" "$c"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/incidents/$INC -H 'Content-Type: application/json' -d '{"status":"IN_PROGRESS"}')
[ "$c" = "200" ] && ok "D3 statut IN_PROGRESS" || ko "D3 statut" "$c $(body)"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/incidents/$INC -H 'Content-Type: application/json' -d '{"cost":4500000,"status":"RESOLVED"}')
[ "$c" = "200" ] && ok "D4 clôture avec coût" || ko "D4 clôture" "$c $(body)"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/incidents/$INC -H 'Content-Type: application/json' -d '{"action":"convert"}')
CH=$(jqf .chargeId); [ "$c" = "200" ] && [ -n "$CH" ] && ok "D5 conversion en charge (chargeId)" || ko "D5 conversion charge" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/charges)
match=$(jqf '[.charges[] | select(.id=="'$CH'")] | length' 2>/dev/null)
[ "$match" = "1" ] && ok "D6 charge liée visible (MAINTENANCE, issue intervention)" || ko "D6 charge liée" "$match"
c=$(code -b "$JAR_A" -X PATCH $BASE/api/incidents/$INC -H 'Content-Type: application/json' -d '{"action":"convert"}')
[ "$c" = "409" ] && ok "D7 double conversion → 409" || ko "D7 double conversion" "$c"
c=$(code -b "$JAR_O" $BASE/api/incidents)
out=$(jqf '[.incidents[] | select(.id=="'$INC'")] | length' 2>/dev/null)
[ "$out" = "0" ] && ok "D8 OWNER : intervention hors périmètre invisible" || ko "D8 scoping incidents" "$out"
c=$(code -b "$JAR_A" -X DELETE $BASE/api/incidents/$INC)
[ "$c" = "200" ] && ok "D9 suppression intervention" || ko "D9 suppression" "$c"

echo "════════ E. MOT DE PASSE OUBLIÉ / RESET ════════"
c=$(code -X POST $BASE/api/auth/forgot -H 'Content-Type: application/json' -d '{"email":"gestion@kagna.gn"}')
[ "$c" = "200" ] && ok "E1 forgot public (sans cookie) → 200" || ko "E1 forgot public" "$c $(body)"
c=$(code -X POST $BASE/api/auth/forgot -H 'Content-Type: application/json' -d '{"email":"inconnu@nullepart.gn"}')
[ "$c" = "200" ] && ok "E2 réponse générique compte inconnu" || ko "E2 compte inconnu" "$c"
c=$(code -b "$JAR_A" $BASE/api/password-resets)
TOK=$(jqf '.requests[0].token'); [ "$c" = "200" ] && [ -n "$TOK" ] && ok "E3 admin voit la demande + code" || ko "E3 demandes admin" "$c $(body)"
c=$(code -b "$JAR_O" $BASE/api/password-resets)
[ "$c" = "403" ] && ok "E4 OWNER → 403" || ko "E4 OWNER demandes" "$c"
c=$(code -X POST $BASE/api/auth/reset -H 'Content-Type: application/json' -d '{"token":"FAUX","password":"nouveaupasse"}')
[ "$c" = "400" ] && ok "E5 code faux → 400" || ko "E5 code faux" "$c"
c=$(code -X POST $BASE/api/auth/reset -H 'Content-Type: application/json' -d "{\"token\":\"$TOK\",\"password\":\"nouveaupasse\"}")
[ "$c" = "200" ] && ok "E6 reset avec code réel" || ko "E6 reset" "$c $(body)"
c=$(code -X POST $BASE/api/auth/reset -H 'Content-Type: application/json' -d "{\"token\":\"$TOK\",\"password\":\"autre1234\"}")
[ "$c" = "400" ] && ok "E7 code déjà utilisé → 400" || ko "E7 code réutilisé" "$c"
c=$(code -X POST $BASE/api/auth/login -H 'Content-Type: application/json' -d '{"email":"gestion@kagna.gn","password":"nouveaupasse"}')
[ "$c" = "200" ] && ok "E8 login avec le nouveau mot de passe" || ko "E8 nouveau mdp" "$c"
c=$(code -b "$JAR_A" $BASE/api/users > /dev/null)
MGR=$(jqf '.users[] | select(.email=="gestion@kagna.gn") | .id')
c=$(code -b "$JAR_A" -X PATCH $BASE/api/users/$MGR -H 'Content-Type: application/json' -d '{"password":"demo2026"}')
[ "$c" = "200" ] && ok "E9 mot de passe démo restauré" || ko "E9 restauration mdp" "$c $(body)"

echo "════════ F. RÉTENTION AUDIT + COMPTEUR + PURGE ════════"
c=$(code -b "$JAR_A" $BASE/api/settings)
ret=$(jqf .agency.auditRetentionDays); cnt=$(jqf .agency.invoiceCounter)
[ "$c" = "200" ] && [ -n "$ret" ] && [ -n "$cnt" ] && ok "F1 settings expose rétention ($ret j) + compteur ($cnt)" || ko "F1 settings" "$c ret=$ret cnt=$cnt"
c=$(code -b "$JAR_O" -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"auditRetentionDays":30}')
[ "$c" = "403" ] && ok "F2 OWNER PUT settings → 403" || ko "F2 OWNER settings" "$c"
c=$(code -b "$JAR_A" -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"auditRetentionDays":0}')
[ "$c" = "200" ] && ok "F3 rétention désactivée (0)" || ko "F3 rétention 0" "$c"
c=$(code -b "$JAR_A" -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"invoiceCounter":555000}')
[ "$c" = "200" ] && ok "F4 recalage compteur → 555 000" || ko "F4 recalage" "$c $(body)"
c=$(code -b "$JAR_A" -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"invoiceCounter":-3}')
[ "$c" = "400" ] && ok "F5 compteur négatif → 400" || ko "F5 compteur négatif" "$c"
c=$(code -b "$JAR_A" $BASE/api/audit)
c2=$(code -b "$JAR_A" -X POST $BASE/api/audit -H 'Content-Type: application/json' -d '{"before":"2099-01-01T00:00:00Z"}')
del=$(jqf .deleted)
[ "$c2" = "200" ] && [ "$del" -ge 0 ] && ok "F6 purge manuelle (before futur) : $del entrée(s)" || ko "F6 purge" "$c2 $(body)"
c=$(code -b "$JAR_O" -X POST $BASE/api/audit -H 'Content-Type: application/json' -d '{}')
[ "$c" = "403" ] && ok "F7 OWNER purge → 403" || ko "F7 OWNER purge" "$c"
# restore
c=$(code -b "$JAR_A" -X PUT $BASE/api/settings -H 'Content-Type: application/json' -d '{"auditRetentionDays":365,"invoiceCounter":'$cnt'}')
[ "$c" = "200" ] && ok "F8 rétention + compteur restaurés" || ko "F8 restauration" "$c $(body)"

echo "════════ G. AGENDA ════════"
c=$(code -b "$JAR_A" $BASE/api/agenda?days=30)
n=$(jqf '.events | length')
[ "$c" = "200" ] && [ -n "$n" ] && [ "$n" -ge 0 ] && ok "G1 agenda admin ($n événements / 30 j)" || ko "G1 agenda admin" "$c $(head -c 200 /tmp/p1-body.json)"
kinds=$(jqf '[.events[].kind] | unique | join(",")' 2>/dev/null); note "G2 typologies présentes : $kinds"
c=$(code -b "$JAR_O" $BASE/api/agenda?days=30)
[ "$c" = "200" ] && ok "G3 agenda owner OK (scopé)" || ko "G3 agenda owner" "$c"
c=$(code -b "$JAR_O" $BASE/api/installments/x -X PATCH -H 'Content-Type: application/json' -d '{}' 2>/dev/null)
c=$(code -X POST $BASE/api/incidents -H 'Content-Type: application/json' -d '{"title":"X"}')
[ "$c" = "401" ] && ok "G4 sans session POST incidents → 401" || ko "G4 sans session" "$c"

echo "════════ H. SUPPRESSION CASCADÉE DU BIEN TEST ════════"
c=$(code -b "$JAR_A" -X DELETE $BASE/api/properties/$PROP)
[ "$c" = "200" ] && ok "H1 bien test supprimé (photos + installments + charge cascades)" || ko "H1 suppression bien" "$c $(body)"
c=$(code -b "$JAR_A" $BASE/api/charges)
left=$(jqf '[.charges[] | select(.id=="'$CH'")] | length' 2>/dev/null)
[ "$left" = "0" ] && ok "H2 charge issue de l'intervention purgée avec le bien" || ko "H2 charge résiduelle" "$left"

echo ""
echo "════════ RÉSULTATS ════════"
echo "──────────────────────────────"
echo "PASS: $PASS   FAIL: $FAIL   NOTES: $NOTE"
[ "$FAIL" = "0" ] && echo "SUITE P1 : TOUT AU VERT" || echo "⚠ DES ÉCHECS À CORRIGER"
rm -f "$JAR_A" "$JAR_O" "$JAR_S" /tmp/p1-mgr.jar
