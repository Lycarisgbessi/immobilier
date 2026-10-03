#!/bin/bash
# ————————————————————————————————————————————————————————————
# Suite étendue — 17 nouvelles fonctionnalités (Task 14)
# Exit 0 = tout passe. Crée ses données ZZ-TEST puis les purge.
# ————————————————————————————————————————————————————————————
B="http://localhost:3000"
C=/tmp/ck14.txt; CO=/tmp/ck14o.txt
PASS=0; FAIL=0; FAILED=""
ck() { if [ "$2" = "0" ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED\n  ✗ $1"; fi; }
eq() { if [ "$2" = "$3" ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED\n  ✗ $1 (attendu=$3, obtenu=$2)"; fi; }
has() { if echo "$2" | grep -q "$3"; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED\n  ✗ $1 ('"$3"' introuvable)"; fi; }

# 0. Logins
eq "login admin 200" "$(curl -s -o /dev/null -w '%{http_code}' -c $C -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@kagna.gn","password":"demo2026"}')" "200"
eq "login proprietaire 200" "$(curl -s -o /dev/null -w '%{http_code}' -c $CO -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"proprietaire@kagna.gn","password":"demo2026"}')" "200"

# 1. Middleware : 401 sans cookie
eq "401 sans cookie (dues)" "$(curl -s -o /dev/null -w '%{http_code}' $B/api/dues)" "401"
eq "401 sans cookie (payments POST)" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $B/api/payments -H 'Content-Type: application/json' -d '{}')" "401"

# 2. Bootstrap public = agency seule
bk=$(curl -s $B/api/bootstrap | jq -r 'keys | length')
eq "bootstrap ne renvoie que agency" "$bk" "1"

# 3. Cloisonnement propriétaire : le compte OWNER ne voit que ses biens
o_n=$(curl -s -b $CO $B/api/properties | jq '[.properties[] | select(.parentId == null)] | length')
eq "propriétaire voit 2 biens racines" "$o_n" "2"
o_g=$(curl -s -b $CO $B/api/properties | jq -r '[.properties[] | select(.parentId == null) | .ownerName] | unique | join(",")')
eq "propriétaire sees uniquement son nom" "$o_g" "Ousmane Keïta"
# écriture interdite au OWNER
o_p=$(curl -s -b $CO -o /dev/null -w '%{http_code}' -X POST $B/api/payments -H 'Content-Type: application/json' -d '{"amount":1,"date":"2026-01-01"}')
eq "OWNER ne peut pas encaisser (403)" "$o_p" "403"
o_s=$(curl -s -b $CO -o /dev/null -w '%{http_code}' -X PUT $B/api/settings -H 'Content-Type: application/json' -d '{}')
eq "OWNER ne peut pas changer les paramètres (403)" "$o_s" "403"
eq "OWNER ne lit pas le journal d'audit (403)" "$(curl -s -b $CO -o /dev/null -w '%{http_code}' $B/api/audit)" "403"

# 4. Gestion utilisateurs (admin)
u=$(curl -s -b $C -X POST $B/api/users -H 'Content-Type: application/json' -d '{"name":"ZZ-Testeur","email":"zz-test@kagna.gn","password":"secret123","role":"MANAGER"}')
uid=$(echo "$u" | jq -r .user.id)
has "création user renvoie un id" "$u" '"id"'
eq "409 email déjà pris" "$(curl -s -b $C -o /dev/null -w '%{http_code}' -X POST $B/api/users -H 'Content-Type: application/json' -d '{"name":"x","email":"zz-test@kagna.gn","password":"secret123","role":"MANAGER"}')" "409"
curl -s -c /tmp/ckm.txt -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"gestion@kagna.gn","password":"demo2026"}' -o /dev/null
eq "MANAGER ne crée pas d'utilisateur (403)" "$(curl -s -b /tmp/ckm.txt -o /dev/null -w '%{http_code}' -X POST $B/api/users -H 'Content-Type: application/json' -d '{"name":"x","email":"zz2@kagna.gn","password":"secret123","role":"MANAGER"}')" "403"
# hash vérifié en base
hashlen=$(bun -e "const{PrismaClient}=require('@prisma/client');const db=new PrismaClient();db.user.findUnique({where:{email:'zz-test@kagna.gn'}}).then(u=>{console.log(u.password.includes(':')?'hashed':'plain');db.\$disconnect()})")
eq "mot de passe hashé scrypt" "$hashlen" "hashed"

# 5. Ticker : échéance UPCOMING passée → LATE
P=$(curl -s -b $C -X POST $B/api/properties -H 'Content-Type: application/json' -d '{"name":"ZZ-TEST-UNIT","type":"APARTMENT","status":"AVAILABLE","purpose":"RENTAL"}' | jq -r .id)
T=$(curl -s -b $C -X POST $B/api/tenants -H 'Content-Type: application/json' -d '{"name":"ZZ-TEST-TENANT","phone":"622000000"}' | jq -r .id)
S14=$(date -d "-14 months" +%Y-%m-%d 2>/dev/null || date -v-14m +%Y-%m-%d); E2=$(date -d "-2 months" +%Y-%m-%d 2>/dev/null || date -v-2m +%Y-%m-%d)
L=$(curl -s -b $C -X POST $B/api/leases -H 'Content-Type: application/json' -d "{\"propertyId\":\"$P\",\"tenantId\":\"$T\",\"startDate\":\"$S14\",\"endDate\":\"$E2\",\"rentAmount\":1000000,\"dueDay\":5,\"renewal\":\"TACIT\",\"deposit\":500000,\"frequency\":\"MONTHLY\"}")
LID=$(echo "$L" | jq -r .id)
n1=$(echo "$L" | jq '.duesCreated // .dues // 0')
# échéancier initial : 13 échéances (14 mois, générées jusqu'à endDate inclus) toutes LATE (passées)
n_late=$(curl -s -b $C "$B/api/dues?status=LATE" | jq '[.dues[] | select(.leaseId=="'$LID'")] | length')
has "échéances passées marquées LATE (ticker)" "$n_late" "[1-9]"

# 6. Régénération échéancier TACIT au-delà de endDate
# endDate = il y a 2 mois → regen doit créer endDate+1mois et endDate+2mois (jusqu'à endDate+12m)
bun -e "const{PrismaClient}=require('@prisma/client');const db=new PrismaClient();db.due.findMany({where:{leaseId:'$LID'},orderBy:{dueDate:'asc'}}).then(ds=>{console.log('DUES_TOTAL='+ds.length);db.\$disconnect()})" > /tmp/duesregen.txt
D1=$(cat /tmp/duesregen.txt | grep DUES_TOTAL | cut -d= -f2)
if [ "$D1" -gt "$n1" ] 2>/dev/null || [ "$D1" -ge 14 ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED\n  ✗ régénération TACIT au-delà de endDate (initial=$n1, total=$D1)"; fi

# 7. Taxes appliesTo
bun -e "const{PrismaClient}=require('@prisma/client');const db=new PrismaClient();db.tax.deleteMany({where:{name:{contains:'ZZ'}}}).then(()=>db.\$disconnect())" > /dev/null 2>&1
TAXR=$(curl -s -b $C -X POST $B/api/settings -H 'Content-Type: application/json' -d '{"kind":"tax","name":"ZZ-TAX-RENT","rate":10,"appliesTo":"RENT","active":true}' | jq -r '.tax.id? // .id?')
TAXC=$(curl -s -b $C -X POST $B/api/settings -H 'Content-Type: application/json' -d '{"kind":"tax","name":"ZZ-TAX-CHG","rate":5,"appliesTo":"CHARGES","active":true}' | jq -r '.tax.id? // .id?')
# group payment sur 2 échéances (1 000 000 x2) → total = 2 000 000 + 10% = 2 200 000 (pas 5%)
D2=$(curl -s -b $C "$B/api/dues?status=LATE" | jq -r '[.dues[] | select(.leaseId=="'$LID'")] | sort_by(.dueDate) | .[0:2] | map(.id) | join(",")')
DIDA=$(echo $D2 | cut -d, -f1); DIDB=$(echo $D2 | cut -d, -f2)
CA=$(curl -s -b $C $B/api/accounts | jq -r '.accounts[] | select(.type=="CASH") | .id')
bal_before=$(curl -s -b $C $B/api/accounts | jq -r --arg a "$CA" '.accounts[] | select(.id==$a) | .balance')
GP=$(curl -s -b $C -X POST $B/api/payments -H 'Content-Type: application/json' -d "{\"dueIds\":[\"$DIDA\",\"$DIDB\"],\"amount\":2000000,\"method\":\"CASH\",\"date\":\"$(date +%Y-%m-%d)\",\"accountId\":\"$CA\"}")
has "paiement groupé → quittance" "$GP" "invoiceNumber"
alloc_n=$(echo "$GP" | jq '.allocations | length')
eq "2 échéances imputées" "$alloc_n" "2"
GPID=$(echo "$GP" | jq -r .invoiceId)
inv_tot=$(curl -s -b $C "$B/api/invoices" | jq --arg id "$GPID" '[.invoices[] | select(.id==$id)][0].total')
eq "taxe RENT appliquée (2 200 000)" "$inv_tot" "2200000"
bal_after=$(curl -s -b $C $B/api/accounts | jq -r --arg a "$CA" '.accounts[] | select(.id==$a) | .balance')
eq "solde caisse +2 000 000" "$bal_after" "$((bal_before + 2000000))"

# 8. Charge refacturable → facture CHARGES (avec taxe CHARGES 5%)
CH=$(curl -s -b $C -X POST $B/api/charges -H 'Content-Type: application/json' -d "{\"propertyId\":\"$P\",\"label\":\"ZZ-CHG-REF\",\"amount\":100000,\"category\":\"WATER\",\"status\":\"PAID\",\"rebillable\":true,\"paidBy\":\"OWNER\",\"date\":\"$(date +%Y-%m-%d)\"}" | jq -r '.id? // .charge.id?')
has "charge refacturable listée" "$(curl -s -b $C "$B/api/charges?rebillable=1")" "$CH"
INV=$(curl -s -b $C -X POST $B/api/invoices -H 'Content-Type: application/json' -d "{\"type\":\"CHARGES\",\"chargeIds\":[\"$CH\"],\"clientName\":\"ZZ-TEST-TENANT\"}")
INVCH=$(echo "$INV" | jq -r .id)
has "facture CHARGES créée" "$INV" '"number"'
invch_tot=$(curl -s -b $C "$B/api/invoices" | jq --arg id "$INVCH" '[.invoices[] | select(.id==$id)][0].total')
eq "taxe CHARGES seule appliquée (105 000)" "$invch_tot" "105000"
has "refsJson trace les charges" "$(curl -s -b $C "$B/api/invoices" | jq -c --arg id "$INVCH" '[.invoices[] | select(.id==$id)][0].refs')" "$CH"
still=$(curl -s -b $C "$B/api/charges?rebillable=1" | grep -c "$CH" || true)
eq "charge facturée exclue de la liste" "$still" "0"

# 9. Conversion proforma → facture
PF=$(curl -s -b $C -X POST $B/api/invoices -H 'Content-Type: application/json' -d '{"type":"PROFORMA","linesJson":[],"clientName":"ZZ-TEST","lines":[{"label":"ZZ-LIGNE","qty":1,"unitPrice":50000,"amount":50000}]}')
PFID=$(echo "$PF" | jq -r .id)
CONV=$(curl -s -b $C -X PATCH $B/api/invoices/$PFID -H 'Content-Type: application/json' -d '{"action":"convert"}')
has "conversion renvoie un numéro FA" "$CONV" '"FA-'

# 10. Restitution de caution
RD=$(curl -s -b $C -X PATCH $B/api/leases/$LID -H 'Content-Type: application/json' -d '{"action":"return_deposit"}')
has "caution restituée (date)" "$RD" "depositReturnedAt"
eq "2e restitution → 409" "$(curl -s -b $C -o /dev/null -w '%{http_code}' -X PATCH $B/api/leases/$LID -H 'Content-Type: application/json' -d '{"action":"return_deposit"}')" "409"
bal_rd=$(curl -s -b $C $B/api/accounts | jq -r --arg a "$CA" '.accounts[] | select(.id==$a) | .balance')
eq "solde caisse −500 000 (caution)" "$bal_rd" "$((bal_before + 2000000 - 500000))"

# 11. Verrouillage de période
LK=$(date -d "-5 days" +%Y-%m-%d 2>/dev/null || date -v-5d +%Y-%m-%d)
curl -s -b $C -X PUT $B/api/settings -H 'Content-Type: application/json' -d "{\"lockedUntil\":\"$LK\"}" > /dev/null
P409=$(curl -s -b $C -X POST $B/api/payments -H 'Content-Type: application/json' -d "{\"dueId\":\"$DIDA\",\"dueIds\":[\"$DIDA\"],\"amount\":1000,\"date\":\"$(date -d '-10 days' +%Y-%m-%d 2>/dev/null || date -v-10d +%Y-%m-%d)\"}")
has "409 PERIOD_LOCKED sur écriture rétroactive" "$P409" "PERIOD_LOCKED"
curl -s -b $C -X PUT $B/api/settings -H 'Content-Type: application/json' -d '{"lockedUntil":null}' > /dev/null
eq "verrou levé" "$(curl -s -b $C $B/api/settings | jq -r '.agency.lockedUntil')" "null"

# 12. Backup complet sans mots de passe
BK=$(curl -s -b $C $B/api/backup)
has "backup contient properties" "$BK" '"properties"'
n_pw=$(echo "$BK" | jq '[.users[]? | select(.password != null)] | length')
eq "aucun password dans le backup" "$n_pw" "0"

# 13. Journal d'audit
AUD=$(curl -s -b $C "$B/api/audit?pageSize=100")
has "audit contient PAYMENT" "$AUD" '"PAYMENT"'
has "audit contient CREATE" "$AUD" '"CREATE"'
aud_n=$(echo "$AUD" | jq .total)
if [ "$aud_n" -ge 5 ] 2>/dev/null; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED\n  ✗ journal d'audit peuplé (total=$aud_n)"; fi

# 14. Recherche étendue
SK1=$(curl -s -b $C "$B/api/search?q=riviera" | jq -r '[.hits[].kind] | unique | join(",")')
SK2=$(curl -s -b $C "$B/api/search?q=ousmane" | jq -r '[.hits[].kind] | unique | join(",")')
SK="$SK1,$SK2"
has "search: kind due" "$SK" "due"; has "search: kind owner" "$SK" "owner"; has "search: kind doc" "$SK" "doc"; has "search: kind lease" "$SK" "lease"

# 15. PURGE — suppression cascade du bien test (revert soldes) + nettoyage
curl -s -b $C -X DELETE $B/api/invoices/$INVCH -o /dev/null 2>/dev/null
del=$(curl -s -b $C -o /dev/null -w '%{http_code}' -X DELETE $B/api/properties/$P)
eq "suppression cascade du bien test (200)" "$del" "200"
curl -s -b $C -X DELETE $B/api/tenants/$T -o /dev/null
curl -s -b $C -X DELETE $B/api/users/$uid -o /dev/null
curl -s -b $C -X DELETE "$B/api/settings?kind=tax&id=$TAXR" -o /dev/null
curl -s -b $C -X DELETE "$B/api/settings?kind=tax&id=$TAXC" -o /dev/null
# factures tests annulées (pas de DELETE garanti) → marquées CANCELLED
curl -s -b $C -X PATCH $B/api/invoices/$GPID -H 'Content-Type: application/json' -d '{"status":"CANCELLED"}' -o /dev/null
curl -s -b $C -X PATCH $B/api/invoices/$PFID -H 'Content-Type: application/json' -d '{"status":"CANCELLED"}' -o /dev/null
[ -n "$INVCH" ] && curl -s -b $C -X PATCH $B/api/invoices/$INVCH -H 'Content-Type: application/json' -d '{"status":"CANCELLED"}' -o /dev/null

# 16. Invariants trésorerie après purge
INV1=$(bun -e "
const{PrismaClient}=require('@prisma/client');const db=new PrismaClient();
(async()=>{
  const accts=await db.account.findMany();
  let bad=0;
  for(const a of accts){
    const sum=await db.tx.aggregate({where:{accountId:a.id},_sum:{amount:true}});
    const expected=a.balance;
    // recalcule via types IN/OUT
    const inn=await db.tx.aggregate({where:{accountId:a.id,type:'IN'},_sum:{amount:true}});
    const out=await db.tx.aggregate({where:{accountId:a.id,type:'OUT'},_sum:{amount:true}});
    const calc=(inn._sum.amount||0)-(out._sum.amount||0);
    if(Math.abs(calc-expected)>0.5) bad++;
  }
  console.log('BAD='+bad);
  await db.\$disconnect();
})()" | grep BAD | cut -d= -f2)
eq "invariant soldes = somme mouvements" "$INV1" "0"

# purge audit de test
bun -e "const{PrismaClient}=require('@prisma/client');const db=new PrismaClient();db.auditLog.deleteMany({where:{OR:[{label:{contains:'ZZ'}},{details:{contains:'ZZ-TEST'}},{entity:'User',userName:null}}]}).then(r=>{console.log('purged');db.\$disconnect()})" > /dev/null 2>&1

echo "———————————————————————————"
if [ $FAIL -eq 0 ]; then echo "PASS: $PASS  FAIL: 0"; exit 0; else echo "PASS: $PASS  FAIL: $FAIL"; echo -e "$FAILED"; exit 1; fi
