#!/usr/bin/env bash
# AUDIT INDÉPENDANT COMPLET — round 2 (shapes réelles + attentes cloisonnement OWNER corrigé)
BASE="http://localhost:3000"
D="/home/z/my-project/.zscripts/audit-refait"
PASS=0; FAIL=0; NOTES=0
FAILED_LABELS=()

J() {
  bun -e "try{const d=JSON.parse(await Bun.stdin.text());let v=d;for(const k of \"$1\".split('.')){if(v==null){v=undefined;break}v=/^\d+$/.test(k)?v[+k]:v[k]}console.log(v===undefined?'NULL':(typeof v==='object'?JSON.stringify(v):String(v)))}catch(e){console.log('PARSE_ERR')}"
}
check() {
  if [ "$2" == "$3" ]; then PASS=$((PASS+1)); echo "PASS  $1";
  else FAIL=$((FAIL+1)); FAILED_LABELS+=("$1"); echo "FAIL  $1  (attendu=$2 obtenu=$3)"; fi
}
note() { NOTES=$((NOTES+1)); echo "NOTE  $1"; }
section() { echo; echo "════════ $1 ════════"; }

login() { curl -s -c "$3" -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d "{\"email\":\"$1\",\"password\":\"$2\"}" -o /dev/null -w "%{http_code}"; }

section "A. AUTHENTIFICATION & MIDDLEWARE"
A1=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/dues");                 check "A1 /api/dues sans cookie → 401" "401" "$A1"
A2=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/tx");                   check "A2 /api/tx sans cookie → 401" "401" "$A2"
A3=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/users");                check "A3 /api/users sans cookie → 401" "401" "$A3"
A4=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/bootstrap");            check "A4 /api/bootstrap public → 200" "200" "$A4"
A5=$(curl -s "$BASE/api/bootstrap" | J 'agency.name');                         check "A5 bootstrap expose agency.name" "Immobilière Kagna & Associés" "$A5"
A6=$(curl -s "$BASE/api/bootstrap" | rg -c '"password"|"users"' || echo 0);    check "A6 bootstrap ne fuit pas users/password" "0" "$A6"
A7=$(login admin@kagna.gn WRONGPW /tmp/aud_x);                                 check "A7 login mdp faux → 401" "401" "$A7"
A8=$(login admin@kagna.gn demo2026 /tmp/aud_admin);                            check "A8 login admin → 200" "200" "$A8"
A9=$(curl -s -b /tmp/aud_admin "$BASE/api/auth/session" | J 'user.isAdmin');   check "A9 session admin isAdmin=true" "true" "$A9"
A10=$(curl -s -b /tmp/aud_admin "$BASE/api/auth/session" | J 'user.ownerId');  check "A10 session admin ownerId=null" "null" "$A10"
A11=$(login proprietaire@kagna.gn demo2026 /tmp/aud_owner);                    check "A11 login propriétaire → 200" "200" "$A11"
A12=$(curl -s -b /tmp/aud_owner "$BASE/api/auth/session" | J 'user.isStaff');  check "A12 session propriétaire isStaff=false" "false" "$A12"
OWNID=$(curl -s -b /tmp/aud_owner "$BASE/api/auth/session" | J 'user.ownerId')
A13=$(curl -s -b /tmp/aud_owner "$BASE/api/auth/session" | J 'user.ownerId');  check "A13 session propriétaire ownerId non null" "NOTNULL" "$([ "$A13" != "null" ] && echo NOTNULL || echo null)"
A14=$(login compta@kagna.gn demo2026 /tmp/aud_compta);                         check "A14 login compta → 200" "200" "$A14"
A15=$(curl -s -b /tmp/aud_compta "$BASE/api/auth/session" | J 'user.isAdmin'); check "A15 session compta isAdmin=false" "false" "$A15"
A16=$(login gestion@kagna.gn demo2026 /tmp/aud_gest);                          check "A16 login gestion → 200" "200" "$A16"

section "B. CLOISONNEMENT PROPRIÉTAIRE (lecture) & MATRICE DES RÔLES"
# Périmètre attendu : calculé directement en base (biens possédés + unités)
SCOPE_IDS=$(bun -e "import { PrismaClient } from '@prisma/client'; const db=new PrismaClient(); const ps=await db.property.findMany({ where: { OR: [{ ownerId: '$OWNID' }, { parent: { ownerId: '$OWNID' } }] }, select: { id: true } }); console.log(JSON.stringify(ps.map(p=>p.id))); await db.\$disconnect();")
SCOPE_N=$(echo "$SCOPE_IDS" | bun -e "console.log(JSON.parse(await Bun.stdin.text()).length)")
NOTE_OWN=$(curl -s -b /tmp/aud_admin "$BASE/api/properties" | bun -e "const d=await Bun.stdin.json(); console.log(d.properties.filter(p=>p.ownerId==='$OWNID'&&p.parentId==null).map(p=>p.name).join(', '))")
note "B0 périmètre attendu de « Ousmane Keïta » : $SCOPE_N biens/unités ($NOTE_OWN + unités)"
NPROP=$(curl -s -b /tmp/aud_owner "$BASE/api/properties" | J 'properties.length')
check "B1 OWNER voit exactement son périmètre ($SCOPE_N)" "$SCOPE_N" "$NPROP"
LEAK=$(curl -s -b /tmp/aud_owner "$BASE/api/properties" | bun -e "const d=await Bun.stdin.json(); const ok=JSON.parse('$SCOPE_IDS'); console.log(d.properties.filter(p=>!ok.includes(p.id)).length)")
check "B2 aucune fuite hors périmètre (biens)" "0" "$LEAK"
# Tous les GET métier : 200 cloisonné ou 403 staff-only — jamais 200 non cloisonné
SCOPED_OK=(leases tenants invoices charges sales docs payments costs dues alerts dashboard search)
for ep in "${SCOPED_OK[@]}"; do
  C=$(curl -s -b /tmp/aud_owner -o /dev/null -w "%{http_code}" "$BASE/api/$ep")
  check "B-OWNER /api/$ep → 200 (cloisonné)" "200" "$C"
done
for ep in tx accounts owners users audit backup settings; do
  C=$(curl -s -b /tmp/aud_owner -o /dev/null -w "%{http_code}" "$BASE/api/$ep")
  check "B-OWNER /api/$ep → 403 (staff)" "403" "$C"
done
# Vérification du contenu cloisonné sur leases/dues/invoices/tenants
for ep in leases dues invoices tenants payments; do
  L=$(curl -s -b /tmp/aud_owner "$BASE/api/$ep" | bun -e "const d=await Bun.stdin.json(); const key=Object.keys(d)[0]; const ok=JSON.parse('$SCOPE_IDS'); const arr=d[key]; const bad=arr.filter(x=>{const pid=x.propertyId||x.lease?.propertyId; return pid && !ok.includes(pid)}).length; console.log(bad)")
  check "B-SCOPE /api/$ep : 0 élément hors périmètre" "0" "$L"
done
B7=$(curl -s -b /tmp/aud_owner -X POST "$BASE/api/tx" -H 'Content-Type: application/json' -d '{"amount":100}' -o /dev/null -w "%{http_code}"); check "B7 OWNER POST tx → 403" "403" "$B7"
B11=$(curl -s -b /tmp/aud_gest -o /dev/null -w "%{http_code}" "$BASE/api/users"); check "B11 gestion /api/users → 403" "403" "$B11"
B12=$(curl -s -b /tmp/aud_gest -X PUT "$BASE/api/settings" -H 'Content-Type: application/json' -d '{"lockedUntil":null}' -o /dev/null -w "%{http_code}"); check "B12 gestion PUT settings → 403" "403" "$B12"
B13=$(curl -s -b /tmp/aud_compta -o /dev/null -w "%{http_code}" "$BASE/api/leases"); check "B13 compta GET leases → 200" "200" "$B13"

section "C. INVARIANTS TRÉSORERIE"
CAISSE=$(curl -s -b /tmp/aud_admin "$BASE/api/accounts" | bun -e "const d=await Bun.stdin.json(); console.log(d.accounts.find(a=>a.name.includes('Caisse'))?.id ?? 'NONE')")
BAL0=$(curl -s -b /tmp/aud_admin "$BASE/api/accounts" | bun -e "const d=await Bun.stdin.json(); console.log(d.accounts.find(a=>a.id==='$CAISSE')?.balance)")
SUMTX0=$(curl -s -b /tmp/aud_admin "$BASE/api/tx" | bun -e "const d=await Bun.stdin.json(); console.log(d.txs.reduce((s,t)=>s+(t.type==='IN'?t.amount:-t.amount),0))")
NTX0=$(curl -s -b /tmp/aud_admin "$BASE/api/tx" | J 'txs.length')
note "C1 caisse solde0=$BAL0 · somme tx signée=$SUMTX0 · nb tx=$NTX0"
C2=$(curl -s -b /tmp/aud_admin "$BASE/api/tx" | bun -e "const d=await Bun.stdin.json(); console.log(d.txs.filter(t=>t.accountId==='$CAISSE').reduce((s,t)=>s+(t.type==='IN'?t.amount:-t.amount),0))")
check "C2 solde caisse == somme des mouvements caisse" "$BAL0" "$C2"

section "D. MOTEUR TEMPOREL"
D1=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.filter(x=>x.status==='LATE').length)")
check "D1 échéances LATE présentes (>0)" "NOTNULL" "$([ "$D1" != "0" ] && [ "$D1" != "NULL" ] && echo NOTNULL || echo "$D1")"
D2=$(curl -s -b /tmp/aud_admin "$BASE/api/dashboard?months=3" | J 'kpis.rentsMonth'); note "D2 kpis.rentsMonth (3 mois) = $D2"
D3=$(curl -s -b /tmp/aud_admin "$BASE/api/dashboard?months=3" | J 'kpis.lateCount'); check "D3 dashboard kpis.lateCount présent" "NOTNULL" "$([ "$D3" != "NULL" ] && echo NOTNULL || echo NULL)"
D4=$(curl -s -b /tmp/aud_admin "$BASE/api/alerts" | J 'count'); check "D4 alerts non vide" "NOTNULL" "$([ "$D4" != "0" ] && [ "$D4" != "NULL" ] && echo NOTNULL || echo "$D4")"

section "E. FLUX FINANCIER COMPLET (données TEST puis purge)"
PROP=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/properties" -H 'Content-Type: application/json' -d "{\"name\":\"TEST-AUDIT-2026\",\"type\":\"APARTMENT\",\"address\":\"Rue Test\",\"ownerId\":\"$OWNID\"}" | J 'id')
check "E1 propriété TEST créée (au nom du propriétaire démo)" "NOTNULL" "$([ "$PROP" != "NULL" ] && echo NOTNULL || echo NULL)"
TEN=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/tenants" -H 'Content-Type: application/json' -d '{"name":"TEST-AUDIT Locataire","type":"INDIVIDUAL"}' | J 'id')
check "E2 locataire TEST créé" "NOTNULL" "$([ "$TEN" != "NULL" ] && echo NOTNULL || echo NULL)"
LEASE=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/leases" -H 'Content-Type: application/json' -d "{\"propertyId\":\"$PROP\",\"tenantId\":\"$TEN\",\"rentAmount\":1000000,\"startDate\":\"2025-12-01\",\"endDate\":\"2026-05-31\",\"frequency\":\"MONTHLY\",\"dueDay\":5,\"deposit\":1000000,\"renewal\":\"TACIT\"}" | J 'id')
check "E3 bail TEST créé" "NOTNULL" "$([ "$LEASE" != "NULL" ] && echo NOTNULL || echo NULL)"
NDUES=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.filter(x=>x.leaseId==='$LEASE').length)")
check "E4 échéancier généré (≥6)" "NOTNULL" "$([ "$NDUES" -ge 6 ] 2>/dev/null && echo NOTNULL || echo "$NDUES")"
FUTURE=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.filter(x=>x.leaseId==='$LEASE' && new Date(x.dueDate)>new Date('2026-05-31')).length)")
check "E5 TACIT : échéances régénérées au-delà de endDate (>0)" "NOTNULL" "$([ "$FUTURE" -ge 1 ] 2>/dev/null && echo NOTNULL || echo "$FUTURE")"
DUESIDS=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(JSON.stringify(d.dues.filter(x=>x.leaseId==='$LEASE').sort((a,b)=>new Date(a.dueDate)-new Date(b.dueDate)).map(x=>x.id)))")
D1=$(echo "$DUESIDS" | bun -e "console.log(JSON.parse(await Bun.stdin.text())[0])")
D2v=$(echo "$DUESIDS" | bun -e "console.log(JSON.parse(await Bun.stdin.text())[1])")
D3v=$(echo "$DUESIDS" | bun -e "console.log(JSON.parse(await Bun.stdin.text())[2])")
D4v=$(echo "$DUESIDS" | bun -e "console.log(JSON.parse(await Bun.stdin.text())[3])")
TAX=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/settings" -H 'Content-Type: application/json' -d '{"kind":"tax","name":"TEST-TVA-RENT","rate":10,"appliesTo":"RENT","active":true}' | J 'id')
check "E6 taxe TEST créée" "NOTNULL" "$([ "$TAX" != "NULL" ] && echo NOTNULL || echo NULL)"
PAY1=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d "{\"dueIds\":[\"$D1\"],\"amount\":1000000,\"method\":\"CASH\",\"accountId\":\"$CAISSE\"}")
P1INV=$(echo "$PAY1" | J 'invoiceId'); P1INVNUM=$(echo "$PAY1" | J 'invoiceNumber')
check "E7 paiement simple → quittance émise ($P1INVNUM)" "NOTNULL" "$([ "$P1INV" != "NULL" ] && echo NOTNULL || echo NULL)"
P1TOTAL=$(curl -s -b /tmp/aud_admin "$BASE/api/invoices" | bun -e "const d=await Bun.stdin.json(); console.log(d.invoices.find(i=>i.id==='$P1INV')?.total ?? 'NULL')")
check "E7b quittance total = 1 100 000 (1M + taxe RENT 10%)" "1100000" "$P1TOTAL"
BAL1=$(curl -s -b /tmp/aud_admin "$BASE/api/accounts" | bun -e "const d=await Bun.stdin.json(); console.log(d.accounts.find(a=>a.id==='$CAISSE')?.balance)")
check "E7c caisse créditée du montant HT (1M)" "$((BAL0+1000000))" "$BAL1"
ST1=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.find(x=>x.id==='$D1')?.status)")
check "E7d échéance D1 → PAID" "PAID" "$ST1"
PAY2=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d "{\"dueIds\":[\"$D2v\",\"$D3v\"],\"amount\":2000000,\"method\":\"CASH\",\"accountId\":\"$CAISSE\"}")
P2ALLOC=$(echo "$PAY2" | J 'allocations.length')
check "E8 paiement groupé → 2 allocations" "2" "$P2ALLOC"
ST2=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.find(x=>x.id==='$D2v')?.status+'/'+d.dues.find(x=>x.id==='$D3v')?.status)")
check "E8b D2 et D3 → PAID/PAID" "PAID/PAID" "$ST2"
NQ=$(curl -s -b /tmp/aud_admin "$BASE/api/invoices" | bun -e "const d=await Bun.stdin.json(); console.log(d.invoices.filter(i=>i.type==='RECEIPT'&&i.leaseId==='$LEASE').length)")
check "E8c exactement 2 quittances pour le bail TEST" "2" "$NQ"
PAY3=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d "{\"dueIds\":[\"$D4v\"],\"amount\":1300000,\"method\":\"CASH\",\"accountId\":\"$CAISSE\"}")
P3INV=$(echo "$PAY3" | J 'invoiceId')
P3AV=$(curl -s -b /tmp/aud_admin "$BASE/api/invoices" | bun -e "const d=await Bun.stdin.json(); const inv=d.invoices.find(i=>i.id==='$P3INV'); console.log((inv?.lines??[]).find(l=>l.label.includes('Avance'))?.amount ?? 'NULL')")
check "E9 sur-paiement → ligne Avance 300 000" "300000" "$P3AV"
CH=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/charges" -H 'Content-Type: application/json' -d "{\"propertyId\":\"$PROP\",\"label\":\"TEST-AUDIT Réparation\",\"category\":\"REPAIRS\",\"amount\":500000,\"rebillable\":true,\"status\":\"PAID\",\"date\":\"2026-09-15\"}" | J 'id')
check "E10 charge TEST rebillable créée" "NOTNULL" "$([ "$CH" != "NULL" ] && echo NOTNULL || echo NULL)"
REB=$(curl -s -b /tmp/aud_admin "$BASE/api/charges?rebillable=1" | bun -e "const d=await Bun.stdin.json(); console.log(d.charges.some(c=>c.id==='$CH')?'OUI':'NON')")
check "E10b charge dans la liste refacturable" "OUI" "$REB"
INV=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/invoices" -H 'Content-Type: application/json' -d "{\"type\":\"CHARGES\",\"chargeIds\":[\"$CH\"],\"propertyId\":\"$PROP\",\"clientName\":\"TEST-AUDIT Locataire\"}")
INVNUM=$(echo "$INV" | J 'number')
check "E11 facture charges émise ($INVNUM)" "NOTNULL" "$([ "$INVNUM" != "NULL" ] && echo NOTNULL || echo NULL)"
REB2=$(curl -s -b /tmp/aud_admin "$BASE/api/charges?rebillable=1" | bun -e "const d=await Bun.stdin.json(); console.log(d.charges.some(c=>c.id==='$CH')?'OUI':'NON')")
check "E11b charge exclue des refacturables après émission" "NON" "$REB2"
PROF=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/invoices" -H 'Content-Type: application/json' -d "{\"type\":\"PROFORMA\",\"propertyId\":\"$PROP\",\"clientName\":\"TEST-AUDIT Client\",\"lines\":[{\"label\":\"Prestation TEST\",\"amount\":750000}]}")
PID=$(echo "$PROF" | J 'id'); PST=$(curl -s -b /tmp/aud_admin "$BASE/api/invoices" | bun -e "const d=await Bun.stdin.json(); console.log(d.invoices.find(i=>i.id==='$PID')?.status ?? 'NULL')")
check "E12 proforma créée en DRAFT" "DRAFT" "$PST"
CONV=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/invoices/$PID" -H 'Content-Type: application/json' -d '{"action":"convert"}')
CNNUM=$(echo "$CONV" | J 'number')
CST=$(curl -s -b /tmp/aud_admin "$BASE/api/invoices" | bun -e "const d=await Bun.stdin.json(); const i=d.invoices.find(x=>x.number==='$CNNUM'); console.log((i?.type??'NULL')+'/'+(i?.status??'NULL'))")
check "E12b conversion proforma → nouvelle facture INVOICE/ISSUED ($CNNUM)" "INVOICE/ISSUED" "$CST"
RET1=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/leases/$LEASE" -H 'Content-Type: application/json' -d '{"action":"return_deposit"}' -o /dev/null -w "%{http_code}")
check "E13 restitution caution → 200" "200" "$RET1"
BAL2=$(curl -s -b /tmp/aud_admin "$BASE/api/accounts" | bun -e "const d=await Bun.stdin.json(); console.log(d.accounts.find(a=>a.id==='$CAISSE')?.balance)")
check "E13b caisse débitée de la caution (1M)" "$((BAL0+1000000+2000000+1300000-1000000))" "$BAL2"
RET2=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/leases/$LEASE" -H 'Content-Type: application/json' -d '{"action":"return_deposit"}' -o /dev/null -w "%{http_code}")
check "E13c 2e restitution → 409" "409" "$RET2"
LK=$(curl -s -b /tmp/aud_admin -X PUT "$BASE/api/settings" -H 'Content-Type: application/json' -d '{"lockedUntil":"2024-01-01"}' | J 'ok')
check "E14 verrou posé" "true" "$LK"
LOCKPAY=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d "{\"label\":\"TEST\",\"amount\":50000,\"date\":\"2023-06-15\",\"accountId\":\"$CAISSE\"}")
check "E14b écriture rétroactive → 409 PERIOD_LOCKED" "409/PERIOD_LOCKED" "$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d '{"label":"TEST","amount":50000,"date":"2023-06-15","accountId":"'"$CAISSE"'"}' -o /dev/null -w "%{http_code}")/$(echo "$LOCKPAY" | J 'code')"
UNLK=$(curl -s -b /tmp/aud_admin -X PUT "$BASE/api/settings" -H 'Content-Type: application/json' -d '{"lockedUntil":null}' | J 'ok'); check "E14d verrou levé" "true" "$UNLK"
BK=$(curl -s -b /tmp/aud_admin "$BASE/api/backup")
BKC=$(echo "$BK" | rg -c '"passwordHash"|"password"' || echo 0)
check "E15 backup sans mot de passe" "0" "$BKC"
BKCD=$(curl -s -b /tmp/aud_admin -D - -o /dev/null "$BASE/api/backup" | rg -i "content-disposition" | rg -c attachment || echo 0)
check "E15b backup en attachment" "1" "$BKCD"
AUD=$(curl -s -b /tmp/aud_admin "$BASE/api/audit?action=PAYMENT" | bun -e "const d=await Bun.stdin.json(); console.log(d.logs.length>0?'OUI':'NON')")
check "E16 journal : entrées PAYMENT présentes" "OUI" "$AUD"
AUDL=$(curl -s -b /tmp/aud_admin "$BASE/api/audit" | J 'total'); note "E16b journal total=$AUDL"
S1=$(curl -s -b /tmp/aud_admin "$BASE/api/search?q=TEST-AUDIT" | bun -e "const d=await Bun.stdin.json(); console.log(d.hits.some(h=>h.kind==='property'&&h.title.includes('TEST-AUDIT'))?'OUI':'NON')")
check "E17 recherche trouve la propriété TEST" "OUI" "$S1"
S2=$(curl -s -b /tmp/aud_admin "$BASE/api/search?q=TEST-AUDIT" | bun -e "const d=await Bun.stdin.json(); console.log(d.hits.some(h=>h.kind==='tenant'&&h.title.includes('TEST-AUDIT'))?'OUI':'NON')")
check "E17b recherche trouve le locataire TEST" "OUI" "$S2"
# Cloisonnement recherche : le OWNER ne trouve pas les locataires des autres
S3=$(curl -s -b /tmp/aud_owner "$BASE/api/search?q=TEST-AUDIT" | bun -e "const d=await Bun.stdin.json(); console.log(d.hits.some(h=>h.kind==='tenant')?'OUI':'NON')")
check "E17c OWNER : locataire TEST (à lui via son bien) trouvé" "OUI" "$S3"
NPROP2=$(curl -s -b /tmp/aud_owner "$BASE/api/properties" | J 'properties.length')
check "E18 OWNER voit son périmètre + TEST (SCOPE_N+1 biens)" "$((SCOPE_N+1))" "$NPROP2"
DELP=$(curl -s -b /tmp/aud_admin -X DELETE "$BASE/api/properties/$PROP" -o /dev/null -w "%{http_code}")
check "E19 suppression propriété TEST → 200" "200" "$DELP"
DELT=$(curl -s -b /tmp/aud_admin -X DELETE "$BASE/api/tenants/$TEN" -o /dev/null -w "%{http_code}")
check "E19b suppression locataire TEST" "200" "$DELT"
DELTAX=$(curl -s -b /tmp/aud_admin -X DELETE "$BASE/api/settings?kind=tax&id=$TAX" -o /dev/null -w "%{http_code}")
check "E19c suppression taxe TEST" "200" "$DELTAX"
BAL3=$(curl -s -b /tmp/aud_admin "$BASE/api/accounts" | bun -e "const d=await Bun.stdin.json(); console.log(d.accounts.find(a=>a.id==='$CAISSE')?.balance)")
check "E20 solde caisse restauré après purge (=$BAL0)" "$BAL0" "$BAL3"
NTX1=$(curl -s -b /tmp/aud_admin "$BASE/api/tx" | J 'txs.length')
check "E20b nb tx restauré (=$NTX0)" "$NTX0" "$NTX1"
NDUES2=$(curl -s -b /tmp/aud_admin "$BASE/api/dues" | bun -e "const d=await Bun.stdin.json(); console.log(d.dues.filter(x=>x.leaseId==='$LEASE').length)")
check "E20d échéances TEST supprimées (cascade)" "0" "$NDUES2"

section "F. CRUD UTILISATEURS (admin)"
# Pré-nettoyage : supprimer un éventuel résidu des rounds précédents
OLDID=$(curl -s -b /tmp/aud_admin "$BASE/api/users" | bun -e "const d=await Bun.stdin.json(); console.log(d.users.find(u=>u.email==='test-audit@kagna.gn')?.id ?? 'NONE')")
[ "$OLDID" != "NONE" ] && curl -s -b /tmp/aud_admin -X DELETE "$BASE/api/users/$OLDID" -o /dev/null && note "F0 résidu round précédent supprimé"
F1=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/users" -H 'Content-Type: application/json' -d '{"name":"TEST Court","email":"tc@x.gn","password":"123","role":"MANAGER"}' -o /dev/null -w "%{http_code}")
check "F1 mdp court → 400" "400" "$F1"
F2=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/users" -H 'Content-Type: application/json' -d '{"name":"TEST Rôle","email":"tr@x.gn","password":"secret123","role":"PATRON"}' -o /dev/null -w "%{http_code}")
check "F2 rôle invalide → 400" "400" "$F2"
F3=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/users" -H 'Content-Type: application/json' -d '{"name":"TEST Dup","email":"admin@kagna.gn","password":"secret123","role":"MANAGER"}' -o /dev/null -w "%{http_code}")
check "F3 email dupliqué → 409" "409" "$F3"
TUID=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/users" -H 'Content-Type: application/json' -d '{"name":"TEST-AUDIT Manager","email":"test-audit@kagna.gn","password":"secret123","role":"MANAGER"}' | J 'user.id')
check "F4 création MANAGER TEST" "NOTNULL" "$([ "$TUID" != "NULL" ] && echo NOTNULL || echo NULL)"
F5=$(login test-audit@kagna.gn secret123 /tmp/aud_test); check "F5 login user TEST → 200 (hash OK)" "200" "$F5"
F6=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/users/$TUID" -H 'Content-Type: application/json' -d '{"active":false}' -o /dev/null -w "%{http_code}")
check "F6 désactivation par admin → 200" "200" "$F6"
F7=$(login test-audit@kagna.gn secret123 /tmp/aud_x2); check "F7 login désactivé → 403" "403" "$F7"
F9=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/users/$TUID" -H 'Content-Type: application/json' -d '{"active":true}' -o /dev/null -w "%{http_code}")
check "F9 réactivation → 200" "200" "$F9"
F12=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/users/$TUID" -H 'Content-Type: application/json' -d '{"password":"nouveausecret1"}' -o /dev/null -w "%{http_code}")
check "F12 reset mdp → 200" "200" "$F12"
F13=$(login test-audit@kagna.gn nouveausecret1 /tmp/aud_x3); check "F13 login avec nouveau mdp → 200" "200" "$F13"
F14=$(curl -s -b /tmp/aud_admin -X DELETE "$BASE/api/users/$TUID" -o /dev/null -w "%{http_code}")
check "F14 suppression user TEST → 200" "200" "$F14"
F15=$(login test-audit@kagna.gn nouveausecret1 /tmp/aud_x4); check "F15 login supprimé → 401" "401" "$F15"
F16=$(curl -s -b /tmp/aud_admin -X PATCH "$BASE/api/users/$OWNID" -H 'Content-Type: application/json' -d '{"active":false}' -o /dev/null -w "%{http_code}"); note "F16 PATCH sur un id Owner (pas User) → $F16 (attendu 404, pas de confusion d'ids)"

section "G. ÉCRITURE STAFF & VALIDATIONS"
G1=$(curl -s -b /tmp/aud_compta -X POST "$BASE/api/tx" -H 'Content-Type: application/json' -d "{\"accountId\":\"$CAISSE\",\"type\":\"IN\",\"category\":\"AUTRE\",\"label\":\"TEST-AUDIT tx\",\"amount\":1000,\"date\":\"2026-10-01\"}" | J 'id')
check "G1 compta crée un mouvement" "NOTNULL" "$([ "$G1" != "NULL" ] && echo NOTNULL || echo NULL)"
G2=$(curl -s -b /tmp/aud_compta -X DELETE "$BASE/api/tx/$G1" -o /dev/null -w "%{http_code}")
check "G2 suppression mouvement TEST" "200" "$G2"
G3=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/tenants" -H 'Content-Type: application/json' -d '{}' -o /dev/null -w "%{http_code}")
check "G3 locataire sans nom → 400" "400" "$G3"
G4=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/leases" -H 'Content-Type: application/json' -d '{}' -o /dev/null -w "%{http_code}")
check "G4 bail incomplet → 400" "400" "$G4"
G5=$(curl -s -b /tmp/aud_admin -X POST "$BASE/api/payments" -H 'Content-Type: application/json' -d '{"amount":-5}' -o /dev/null -w "%{http_code}")
check "G5 montant négatif → 400" "400" "$G5"
G6=$(curl -s -b /tmp/aud_owner -X POST "$BASE/api/leases" -H 'Content-Type: application/json' -d '{}' -o /dev/null -w "%{http_code}")
check "G6 OWNER POST lease → 403" "403" "$G6"

section "RÉSULTATS"
echo "──────────────────────────────"
echo "PASS: $PASS   FAIL: $FAIL   NOTES: $NOTES"
if [ $FAIL -gt 0 ]; then echo; echo "Échecs :"; for l in "${FAILED_LABELS[@]}"; do echo "  - $l"; done; fi
echo "$PASS/$((PASS+FAIL))" > "$D/score.txt"
