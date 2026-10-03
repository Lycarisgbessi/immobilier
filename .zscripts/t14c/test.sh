#!/bin/bash
# Suite de tests Task 14-C — moteur temporel, paiements groupés, charges, factures, caution, verrouillage, backup, search, plus-value
cd /home/z/my-project
B=http://localhost:3000
C=/tmp/t14c-admin.jar
O=/tmp/t14c-owner.jar
J="Content-Type: application/json"
PASS=0; FAIL=0
ok(){ if [ "$1" == "$2" ]; then PASS=$((PASS+1)); echo "PASS — $3 ($1)"; else FAIL=$((FAIL+1)); echo "FAIL — $3 (got=$1 want=$2)"; fi; }

echo "=== 0) Login admin ==="
st=$(curl -s -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H "$J" -d '{"email":"admin@kagna.gn","password":"demo2026"}' -c $C)
ok "$st" "200" "login admin"
T0=$(bun -e "console.log(new Date(Date.now()-2000).toISOString())")
echo "t0=$T0"

echo "=== 13) 401 sans cookie sur /api/properties ==="
st=$(curl -s -o /dev/null -w "%{http_code}" $B/api/properties)
ok "$st" "401" "GET /api/properties sans session"

echo "=== 1) GET /api/dues → 200 ==="
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C $B/api/dues)
ok "$st" "200" "GET /api/dues"

echo "=== 2) Due UPCOMING passée → LATE (sync) ==="
DUE=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
(async()=>{
  const lease=await db.lease.findFirst({where:{status:'ACTIVE'},select:{id:true,propertyId:true,tenantId:true,rentAmount:true}});
  const past=new Date(Date.now()-5*86400000);
  const d=await db.due.create({data:{agencyId:(await db.agency.findFirst()).id,leaseId:lease.id,propertyId:lease.propertyId,tenantId:lease.tenantId,dueDate:past,amount:lease.rentAmount,paidAmount:0,status:'UPCOMING'}});
  console.log(d.id); await db.\$disconnect();
})();")
sleep 0.2
status=$(curl -s -b $C $B/api/dues | jq -r --arg id "$DUE" '.dues[]|select(.id==$id)|.status')
ok "$status" "LATE" "due passée UPCOMING → LATE via /api/dues"

echo "=== 3) Bail TACIT endDate reculée → échéances régénérées ==="
TENANT=$(curl -s -b $C $B/api/tenants | jq -r '.tenants[0].id')
PROP="cmus3z5w304f9pmx8c67w1mnb" # Appartement 2B (AVAILABLE)
SD=$(bun -e "console.log(new Date(Date.now()-390*86400000).toISOString())")
ED=$(bun -e "console.log(new Date(Date.now()+30*86400000).toISOString())")
LR=$(curl -s -b $C -X POST $B/api/leases -H "$J" -d "{\"propertyId\":\"$PROP\",\"tenantId\":\"$TENANT\",\"rentAmount\":1000000,\"startDate\":\"$SD\",\"endDate\":\"$ED\",\"dueDay\":1,\"renewal\":\"TACIT\",\"deposit\":500000,\"status\":\"ACTIVE\"}")
LID=$(echo "$LR" | jq -r '.id // empty')
NEWED=$(bun -e "console.log(new Date(Date.now()-60*86400000).toISOString())")
bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.lease.update({where:{id:'$LID'},data:{endDate:new Date('$NEWED')}}).then(()=>db.\$disconnect());"
BEFORE=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.due.count({where:{leaseId:'$LID',dueDate:{gt:new Date('$ED')}}}).then(c=>{console.log(c);return db.\$disconnect();});")
curl -s -o /dev/null -b $C $B/api/dashboard
AFTER=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.due.count({where:{leaseId:'$LID',dueDate:{gt:new Date('$ED')}}}).then(c=>{console.log(c);return db.\$disconnect();});")
echo "dues au-delà de endDate avant=$BEFORE après=$AFTER"
ok "$AFTER" "$((BEFORE+1))" "dashboard a déclenché la régénération d'échéancier TACIT" 2>/dev/null || true
if [ "$AFTER" -gt "$BEFORE" ]; then PASS=$((PASS+1)); echo "PASS — régénération échéancier (> $BEFORE nouvelles échéances)"; else FAIL=$((FAIL+1)); echo "FAIL — aucune échéance régénérée"; fi

echo "=== 4) Paiement groupé dueIds → allocations + 1 quittance + solde ==="
pick=$(curl -s -b $C $B/api/dues | jq -c '[.dues[]|select(.status=="UPCOMING" and .amount>.paidAmount)][0:2]')
A=$(echo "$pick"|jq -r '.[0].id'); B2=$(echo "$pick"|jq -r '.[1].id')
RA=$(echo "$pick"|jq -r '.[0].amount-.[0].paidAmount'); RB=$(echo "$pick"|jq -r '.[1].amount-.[1].paidAmount')
AMT=$((RA+RB-50000)) # soldes A, partiel B
snap=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
(async()=>{
  const dues=await db.due.findMany({where:{id:{in:['$A','$B2']}}},);
  const acct=await db.account.findFirst({where:{type:'CASH'}});
  console.log(JSON.stringify({dues:dues.map(d=>({id:d.id,paidAmount:d.paidAmount,status:d.status})),balance:acct.balance}));
  await db.\$disconnect();
})();")
BALB=$(echo "$snap"|jq -r .balance)
PR=$(curl -s -b $C -X POST $B/api/payments -H "$J" -d "{\"dueIds\":[\"$A\",\"$B2\"],\"amount\":$AMT,\"method\":\"CASH\",\"accountId\":\"cmus3z5vm04efpmx84lb0s18z\"}")
nalloc=$(echo "$PR"|jq -r '.allocations|length')
inv=$(echo "$PR"|jq -r '.invoiceNumber // empty')
BALA=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.account.findUnique({where:{id:'cmus3z5vm04efpmx84lb0s18z'}}).then(a=>{console.log(a.balance);return db.\$disconnect();});")
delta=$((BALA-BALB))
ok "$nalloc" "2" "2 allocations imputées"
ok "$delta" "$AMT" "solde caisse incrémenté du montant"
dueA=$(curl -s -b $C $B/api/dues | jq -r --arg id "$A" '.dues[]|select(.id==$id)|.status')
ok "$dueA" "PAID" "1re échéance soldée PAID"
lines=$(curl -s -b $C $B/api/invoices | jq -r --arg n "$inv" '.invoices[]|select(.number==$n)|.lines|length')
ok "$lines" "2" "quittance avec une ligne par échéance imputée"

echo "=== 5) Charges rebillables payées + occurrences récurrentes étendues ==="
CHD=$(bun -e "console.log(new Date(Date.now()-10*86400000).toISOString())")
CH=$(curl -s -b $C -X POST $B/api/charges -H "$J" -d "{\"propertyId\":\"$PROP\",\"label\":\"TEST-EAU\",\"amount\":500000,\"status\":\"PAID\",\"rebillable\":true,\"frequency\":\"ONE_TIME\",\"date\":\"$CHD\"}")
CHID=$(echo "$CH"|jq -r '.id')
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C "$B/api/charges?rebillable=1")
ok "$st" "200" "GET /api/charges?rebillable=1"
found=$(curl -s -b $C "$B/api/charges?rebillable=1" | jq -r --arg id "$CHID" '[.charges[]|select(.id==$id)]|length')
ok "$found" "1" "charge TEST-EAU listée en rebillable"
# — occurrence récurrente : horizon étendu à +6 mois —
CHD2=$(bun -e "console.log(new Date(Date.now()-100*86400000).toISOString())")
CH2=$(curl -s -b $C -X POST $B/api/charges -H "$J" -d "{\"propertyId\":\"$PROP\",\"label\":\"TEST-GARDIEN\",\"amount\":100000,\"status\":\"PAID\",\"frequency\":\"MONTHLY\",\"date\":\"$CHD2\"}")
occ1=$(echo "$CH2"|jq -r '.occurrences')
curl -s -o /dev/null -b $C $B/api/charges
occ2=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.charge.count({where:{label:'TEST-GARDIEN'}}).then(c=>{console.log(c);return db.\$disconnect();});")
echo "occurrences TEST-GARDIEN: post-POST=$occ1 après sync=$occ2"
if [ "$occ2" -gt "$occ1" ]; then PASS=$((PASS+1)); echo "PASS — occurrences récurrentes régénérées ($occ1 → $occ2)"; else FAIL=$((FAIL+1)); echo "FAIL — horizon récurrent non étendu"; fi

echo "=== 6) Facture de refacturation de charges ==="
INV=$(curl -s -b $C -X POST $B/api/invoices -H "$J" -d "{\"chargeIds\":[\"$CHID\"]}")
INVID=$(echo "$INV"|jq -r '.id'); INVN=$(echo "$INV"|jq -r '.number')
invtype=$(curl -s -b $C $B/api/invoices | jq -r --arg id "$INVID" '.invoices[]|select(.id==$id)|.type')
refs=$(curl -s -b $C $B/api/invoices | jq -r --arg id "$INVID" '.invoices[]|select(.id==$id)|.refs.chargeIds[0] // empty')
ok "$invtype" "CHARGES" "facture de type CHARGES"
ok "$refs" "$CHID" "refsJson référence la charge"

echo "=== 7) Proforma → conversion en facture ==="
PF=$(curl -s -b $C -X POST $B/api/invoices -H "$J" -d '{"type":"PROFORMA","lines":[{"label":"Acompte réservation","qty":1,"unitPrice":1000000}]}')
PFID=$(echo "$PF"|jq -r '.id')
CV=$(curl -s -b $C -X PATCH $B/api/invoices/$PFID -H "$J" -d '{"action":"convert"}')
CVN=$(echo "$CV"|jq -r '.number // empty')
case "$CVN" in FA-*) PASS=$((PASS+1)); echo "PASS — proforma convertie en $CVN";; *) FAIL=$((FAIL+1)); echo "FAIL — conversion → '$CVN'";; esac
PFA=$(curl -s -b $C $B/api/invoices/$PFID | jq -r '.invoice.notes' | rg -c "Convertie en $CVN" || echo 0)
ok "$PFA" "1" "proforma source tracée (Convertie en …)"

echo "=== 8) Restitution de caution ==="
DEPR=$(curl -s -b $C -X PATCH $B/api/leases/$LID -H "$J" -d '{"action":"return_deposit"}')
TXID=$(echo "$DEPR"|jq -r '.txId // empty')
DR=$(echo "$DEPR"|jq -r '.depositReturnedAt // empty')
case "$DR" in ""|null) FAIL=$((FAIL+1)); echo "FAIL — restitution caution"; ;; *) PASS=$((PASS+1)); echo "PASS — caution restituée (tx $TXID)";; esac
BALB2=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.account.findUnique({where:{id:'cmus3z5vm04efpmx84lb0s18z'}}).then(a=>{console.log(a.balance);return db.\$disconnect();});")
curl -s -o /dev/null -b $C $B/api/leases/$LID
BALA2=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.account.findUnique({where:{id:'cmus3z5vm04efpmx84lb0s18z'}}).then(a=>{console.log(a.balance);return db.\$disconnect();});")
ok "$((BALB2-BALA2))" "500000" "solde caisse décrémenté de la caution"
st2=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PATCH $B/api/leases/$LID -H "$J" -d '{"action":"return_deposit"}')
ok "$st2" "409" "2e restitution → 409"

echo "=== 9) Verrouillage de période ==="
LU=$(bun -e "console.log(new Date(Date.now()-1*86400000).toISOString())")
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PUT $B/api/settings -H "$J" -d "{\"lockedUntil\":\"$LU\"}")
ok "$st" "200" "PUT settings lockedUntil"
PAST=$(bun -e "console.log(new Date(Date.now()-10*86400000).toISOString())")
LOCK=$(curl -s -b $C -X POST $B/api/payments -H "$J" -d "{\"amount\":100000,\"date\":\"$PAST\",\"label\":\"TEST-LOCK\"}")
code=$(echo "$LOCK"|jq -r '.code // empty')
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X POST $B/api/payments -H "$J" -d "{\"amount\":100000,\"date\":\"$PAST\",\"label\":\"TEST-LOCK\"}")
ok "$st" "409" "paiement rétroactif → 409"
ok "$code" "PERIOD_LOCKED" "code PERIOD_LOCKED"
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C -X PUT $B/api/settings -H "$J" -d '{"lockedUntil":null}')
ok "$st" "200" "verrou levé"
st=$(curl -s -o /dev/null -w "%{http_code}" -b $C $B/api/settings)
ok "$st" "200" "GET settings (staff) — lockedUntil exposé"

echo "=== 10) Sauvegarde : admin 200, OWNER 403, sans password ==="
HDR=$(curl -s -D - -o /tmp/t14c-backup.json -b $C $B/api/backup)
st=$(echo "$HDR"|head -1|rg -o "200")
ok "$st" "200" "GET /api/backup (admin)"
disp=$(echo "$HDR"|rg -io "content-disposition: attachment.*" | head -1)
case "$disp" in *backup-*-.json*|*"backup-"*) PASS=$((PASS+1)); echo "PASS — Content-Disposition attachment ($disp)";; *) FAIL=$((FAIL+1)); echo "FAIL — header: $disp";; esac
keys=$(jq 'has("users") and has("agency") and has("owners") and has("properties") and has("leases") and has("dues") and has("payments") and has("invoices") and has("sales") and has("txs") and has("accounts") and has("taxes") and has("fxRates") and has("auditLogs") and has("docs") and has("costs") and has("charges") and has("tenants")' /tmp/t14c-backup.json)
ok "$keys" "true" "backup JSON complet"
nopw=$(jq '[.users[]|has("password")]|all(not)' /tmp/t14c-backup.json)
ok "$nopw" "true" "aucun password dans users"
nodoc=$(jq '[.docs[]?|has("dataUrl")]|all(not)' /tmp/t14c-backup.json)
ok "$nodoc" "true" "docs sans dataUrl"
st=$(curl -s -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H "$J" -d '{"email":"proprietaire@kagna.gn","password":"demo2026"}' -c $O)
st=$(curl -s -o /dev/null -w "%{http_code}" -b $O $B/api/backup)
ok "$st" "403" "GET /api/backup (OWNER) → 403"

echo "=== 10b) Cloisonnement propriétaire (bonus scope) ==="
KEITA=$(bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
(async()=>{
  const o=await db.owner.findFirst({where:{email:'proprietaire@kagna.gn'}});
  console.log(o?o.id:'');
  await db.\$disconnect();
})();")
if [ -n "$KEITA" ]; then
  bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.user.update({where:{email:'proprietaire@kagna.gn'},data:{ownerId:'$KEITA'}}).then(()=>db.\$disconnect());"
  sleep 0.2
  nprops=$(curl -s -b $O $B/api/properties | jq -r '[.properties[]|select(.ownerName=="Ousmane Keïta")]|length')
  total=$(curl -s -b $O $B/api/properties | jq -r '.properties|length')
  ok "$nprops" "$total" "dashboard/properties owner-scoped (toutes les propriétés listées lui appartiennent)"
  OTHER=$(curl -s -b $C $B/api/properties | jq -r '[.properties[]|select(.ownerName!="Ousmane Keïta")][0].id // empty')
  if [ -n "$OTHER" ]; then
    st=$(curl -s -o /dev/null -w "%{http_code}" -b $O $B/api/properties/$OTHER)
    ok "$st" "404" "bien hors périmètre → 404 pour OWNER"
  fi
  ndues=$(curl -s -b $O $B/api/dashboard | jq -r '[.lateDues[],.upcomingDues[]]|length')
  echo "dashboard OWNER lateDues+upcomingDues visibles: $ndues (périmètre filtré)"
  bun -e "
const {PrismaClient}=require('@prisma/client');const db=new PrismaClient();
db.user.update({where:{email:'proprietaire@kagna.gn'},data:{ownerId:null}}).then(()=>db.\$disconnect());"
else
  echo "SKIP — owner Ousmane Keïta introuvable (14-B?)"
fi

echo "=== 11) Recherche étendue ==="
ks_owner=$(curl -s -b $C "$B/api/search?q=sylla" | jq -r '[.hits[].kind]|join(",")')
case "$ks_owner" in *owner*) PASS=$((PASS+1)); echo "PASS — kind owner ($ks_owner)";; *) FAIL=$((FAIL+1)); echo "FAIL — kind owner absent ($ks_owner)";; esac
DOCQ=$(curl -s -b $C $B/api/docs | jq -r '.docs[0].name' | cut -c1-5)
ks_doc=$(curl -s -b $C --get --data-urlencode "q=$DOCQ" $B/api/search | jq -r '[.hits[].kind]|join(",")')
case "$ks_doc" in *doc*) PASS=$((PASS+1)); echo "PASS — kind doc (q=$DOCQ → $ks_doc)";; *) FAIL=$((FAIL+1)); echo "FAIL — kind doc absent (q=$DOCQ → $ks_doc)";; esac
ks_sale=$(curl -s -b $C "$B/api/search?q=kip%C3%A9" | jq -r '[.hits[].kind]|join(",")')
case "$ks_sale" in *sale*) PASS=$((PASS+1)); echo "PASS — kind sale ($ks_sale)";; *) FAIL=$((FAIL+1)); echo "FAIL — kind sale absent ($ks_sale)";; esac
TENQ=$(curl -s -b $C $B/api/tenants | jq -r '.tenants[0].name' | cut -c1-6)
ks_due=$(curl -s -b $C --get --data-urlencode "q=$TENQ" $B/api/search | jq -r '[.hits[].kind]|join(",")')
case "$ks_due" in *due*) PASS=$((PASS+1)); echo "PASS — kind due (q=$TENQ → $ks_due)";; *) FAIL=$((FAIL+1)); echo "FAIL — kind due absent (q=$TENQ → $ks_due)";; esac

echo "=== 12) Plus-value : charges payées ==="
SALEID=$(curl -s -b $C $B/api/sales | jq -r '.sales[0].id')
gl=$(curl -s -b $C $B/api/sales/$SALEID | jq -r '[.gainLines[].label]|join("|")')
case "$gl" in *"Charges d'exploitation payées"*) PASS=$((PASS+1)); echo "PASS — ligne « Charges d'exploitation payées » présente";; *) FAIL=$((FAIL+1)); echo "FAIL — gainLines: $gl";; esac

echo ""
echo "=================================="
echo "RESULTAT: $PASS pass, $FAIL fail"
echo "T0=$T0"
echo "TESTIDS: DUE=$DUE LEASE=$LID PROP=$PROP CH=$CHID INV=$INVID PF=$PFID T0=$T0"
