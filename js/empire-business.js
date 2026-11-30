import { state, save, climateYieldMult } from './core.js';
import { PROVINCES } from './provinces.js';
import { BATCH_WEIGHT, CONTAINER_LEVELS, MUSHROOM_TYPES } from './data.js';

const SHELTER_COST = 280000;
const FULL_SHELTER_POWDER_KG = 8 * 2 * 2 * 0.1 * 0.4;
function getTucoPowderPrice() {
  const maxLevel = CONTAINER_LEVELS[CONTAINER_LEVELS.length - 1];
  const enoki = MUSHROOM_TYPES.enoki;
  const batches = Math.floor(maxLevel.capacity / BATCH_WEIGHT);
  const enokiYield = enoki.flushYield.reduce((sum, kg) => sum + Number(kg || 0), 0) * climateYieldMult('enoki', maxLevel.climate);
  const fullContainerRevenue = batches * enokiYield * Number(enoki.fixedPrice || 0) * (1 + Number(maxLevel.priceBonus || 0));
  return Math.round(fullContainerRevenue * 2 / FULL_SHELTER_POWDER_KG);
}
const TUCO_CHEMICAL_PRICE=8000;
const TUCO_ITEMS={distillRack:{name:'Damıtma Rafı',icon:'⚗️',price:220000,unit:'adet'},distiller:{name:'Kristal Üretim Tezgâhı',icon:'🧪',price:350000,unit:'adet'},chimney:{name:'Baca',icon:'🏭',price:280000,unit:'adet'},chemical:{name:'Kimyasal',icon:'🧴',price:TUCO_CHEMICAL_PRICE,unit:'litre'}};
let activeShelterPageId = null;
let activeShelterSubpage = 'shelter';
const ORDERS = [
  {
    name: 'İstiridye Mantarı Siparişi',
    type: 'oyster',
    mushroom: 'İstiridye Mantarı',
    kg: 270,
    unlocks: ['rack', 'fan']
  },
  {
    name: 'Kral İstiridye Mantarı Siparişi',
    type: 'king',
    mushroom: 'Kral İstiridye',
    kg: 300,
    unlocks: ['workbench', 'botanical']
  }
];

const ITEMS = {
  rack: { name: 'Yetiştirme Rafı', icon: '🗄️', price: 45000, unlockOrder: 1 },
  fan: { name: 'Havalandırma Ünitesi', icon: '🌀', price: 90000, unlockOrder: 1 },
  workbench: { name: 'Hazırlık Tezgâhı', icon: '🛠️', price: 125000, unlockOrder: 2 },
  botanical: { name: 'Özel Botanik Birimi', icon: '🌱', price: 18000, unlockOrder: 2 }
};

function economy() {
  if (!state.empire || typeof state.empire !== 'object') state.empire = {};
  if (!state.empire.economy || typeof state.empire.economy !== 'object') state.empire.economy = {};
  const e = state.empire.economy;
  if (!e.shelters || typeof e.shelters !== 'object' || Array.isArray(e.shelters)) e.shelters = {};
  if (!Number.isInteger(e.mehmetOrderIndex)) e.mehmetOrderIndex = 0;
  if (!e.mehmetInventory || typeof e.mehmetInventory !== 'object') e.mehmetInventory = {};
  if (!e.mehmetCart || typeof e.mehmetCart !== 'object') e.mehmetCart = {};
  if (!e.staffByShelter || typeof e.staffByShelter !== 'object') e.staffByShelter = {};
  if (!e.staffRoster || typeof e.staffRoster !== 'object') e.staffRoster = {offers:[],hired:[],offerDay:null,migrated:false};
  if (!Array.isArray(e.staffRoster.offers)) e.staffRoster.offers=[];
  if (!Array.isArray(e.staffRoster.hired)) e.staffRoster.hired=[];
  if (typeof e.staffRoster.migrated !== 'boolean') e.staffRoster.migrated=false;
  if (!Number.isInteger(e.tucoOrderIndex)) e.tucoOrderIndex=0;
  if (!e.tucoInventory || typeof e.tucoInventory !== 'object') e.tucoInventory={};
  if (!e.tucoCart || typeof e.tucoCart !== 'object') e.tucoCart={};
  if (!Number.isFinite(Number(e.crystalKg))) e.crystalKg=0;
  if (!Array.isArray(e.staffIncidents)) e.staffIncidents = [];
  if (!Number.isFinite(Number(e.sihirliYaprakKg))) e.sihirliYaprakKg=0;
  if (!Number.isFinite(Number(e.sihirliTozKg))) e.sihirliTozKg=0;
  if (typeof e.mehmetSampleDelivered !== 'boolean') e.mehmetSampleDelivered=false;
  if (!e.leafProcessing || typeof e.leafProcessing !== 'object') e.leafProcessing = { remainingKg: 0, lastProcessedDay: Number(state.day || 0) };
  if (!Number.isFinite(Number(e.leafProcessing.remainingKg))) e.leafProcessing.remainingKg = 0;
  if (!Number.isFinite(Number(e.leafProcessing.lastProcessedDay))) e.leafProcessing.lastProcessedDay = Number(state.day || 0);
  delete e.mehmetPendingRewards;
  delete e.reputation;
  ['distillRack','distiller','chimney','chemical'].forEach(key=>{if(!Number.isFinite(Number(e.tucoInventory[key])))e.tucoInventory[key]=0;});
  Object.keys(ITEMS).forEach(key => {
    if (!Number.isFinite(Number(e.mehmetInventory[key]))) e.mehmetInventory[key] = 0;
  });
  return e;
}

function shelterFor(containerId) {
  const container = getContainer(containerId);
  if (!container) return null;

  // Sığınağı doğrudan konteyner kaydında tut; eski kayıtları da koruyup taşı.
  if (container.shelter && typeof container.shelter === 'object') {
    economy().shelters[String(containerId)] = container.shelter;
    return container.shelter;
  }

  const legacyShelter = economy().shelters[String(containerId)];
  if (legacyShelter && typeof legacyShelter === 'object') {
    container.shelter = legacyShelter;
    save();
    return container.shelter;
  }
  return null;
}

function getContainer(containerId) {
  const containers = Array.isArray(state.containers) ? state.containers : [];
  return containers.find(item => item && Number(item.id) === Number(containerId));
}

function ensureShelterLayout(shelter) {
  if (!shelter.installed || typeof shelter.installed !== 'object') shelter.installed = {};
  if (!Array.isArray(shelter.racks)) shelter.racks = [];
  const count = Math.max(0, Number(shelter.installed.rack) || 0);
  while (shelter.racks.length < count) shelter.racks.push({ id: shelter.racks.length + 1, slots: [0, 0] });
  shelter.racks.forEach((rack,i)=>{rack.id=rack.id||i+1;if(!Array.isArray(rack.slots))rack.slots=[0,0];rack.slots=[0,1].map(n=>Math.min(2,Math.max(0,Number(rack.slots[n])||0)));if(!Array.isArray(rack.units))rack.units=[[],[]];for(let si=0;si<2;si++){while(rack.units[si].length<rack.slots[si])rack.units[si].push({nextHarvestDay:null});rack.units[si]=rack.units[si].slice(0,rack.slots[si]);}});
  shelter.installed.rack = shelter.racks.length;
  const savedFans=Math.max(0,Math.floor(Number(shelter.installed.fan)||0));if(savedFans>2){economy().mehmetInventory.fan=(Number(economy().mehmetInventory.fan)||0)+(savedFans-2);shelter.installed.fan=2;save();}else shelter.installed.fan=savedFans;
  shelter.installed.workbench = Math.min(1, Math.max(0, Number(shelter.installed.workbench) || 0));
  shelter.installed.chimney = Math.min(1,Math.max(0,Number(shelter.installed.chimney)||0));
  if(!Array.isArray(shelter.distillationRacks))shelter.distillationRacks=[];
  shelter.distillationRacks=shelter.distillationRacks.slice(0,2).map((r,i)=>({id:Number(r?.id)||i+1,slots:Array.from({length:4},(_,j)=>{const m=Array.isArray(r?.slots)?r.slots[j]:null;return m&&typeof m==='object'?{id:String(m.id||('still-'+i+'-'+j)),autoBuyChemical:m.autoBuyChemical===true,nextTick:m.nextTick!=null&&Number.isFinite(Number(m.nextTick))?(Number(m.cycleVersion)===2?Number(m.nextTick):Number(state.tickCount||0)+168):null,cycleVersion:2}:null;})}));
  return shelter;
}

function initializeShelterTimers(shelter){
  if(Number(shelter?.installed?.fan)<1)return false;
  let changed=false;
  for(const rack of shelter.racks||[])for(const slot of rack.units||[])for(const unit of slot){
    if(unit.nextHarvestTick==null){
      const remaining=unit.nextHarvestDay==null?7:Math.max(0,Number(unit.nextHarvestDay)-Number(state.day||0));
      unit.nextHarvestTick=Number(state.tickCount||0)+remaining*12;
      changed=true;
    }
  }
  return changed;
}

function renderShelterPage(containerId) {
  activeShelterPageId = Number(containerId);
  activeShelterSubpage = 'shelter';
  const root = document.getElementById('tabContent');
  const container = getContainer(containerId);
  if (!root || !container) return;
  if(!state.plots.some(pl=>Number(pl.id)===Number(container.plotId))){root.innerHTML='<div class="section-head"><h2>Konteyner #'+containerId+' · Sığınak</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="'+containerId+'">← Üretime Dön</button></div><div class="container-card"><h3>Bu alan sığınak için uygun değil.</h3><p class="hint">Sığınaklar yalnızca satın alınmış şehir arsalarına kurulabilir. Mantar Üretim Alanı bu sisteme dahil değildir.</p></div>';return;}
  const shelter = shelterFor(containerId);
  if (!shelter) {
    root.innerHTML = `<div class="section-head"><h2>Konteyner #${containerId} · Sığınak</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="${containerId}">← Üretime Dön</button></div><div class="container-card"><h3>Bu konteynerin sığınağı henüz açılmadı.</h3><p class="hint">Her konteynerin altında yalnızca bir sığınak açabilirsin.</p><button class="btn btn-green" data-shelter-action="create" data-container="${containerId}">Sığınağı Aç · ₺${SHELTER_COST.toLocaleString('tr-TR')}</button></div>`;
    return;
  }
  ensureShelterLayout(shelter);
  if(initializeShelterTimers(shelter))save();
  const e=economy(), inventory=e.mehmetInventory, installed=shelter.installed, fans=installed.fan, racks=shelter.racks;
  const materialRow = (key, blocked = false) => {
    const item = ITEMS[key], owned = Number(inventory[key]) || 0;
    const limitReached=key==='fan'&&Number(installed.fan)>=2;
    return `<div class="shelter-material-row"><span>${item.icon} <b>${item.name}</b><small>Yerleştirilen: ${Number(installed[key]) || 0} · Depoda: ${owned}</small></span><button class="btn btn-green" data-shelter-action="place" data-container="${containerId}" data-item="${key}" ${owned > 0 && !blocked && !limitReached ? '' : 'disabled'}>${limitReached?'Limit doldu':'Yerleştir'}</button></div>`;
  };
  const rackHtml=racks.map((rack,ri)=>`<article class="shelter-rack"><h4>🗄️ Yetiştirme Rafı #${ri+1}</h4><div class="shelter-slots">${rack.slots.map((amount,si)=>{const ready=rack.units[si].filter(u=>u.nextHarvestTick!=null&&state.tickCount>=u.nextHarvestTick).length;const growingUnits=rack.units[si].filter(u=>u.nextHarvestTick!=null&&state.tickCount<u.nextHarvestTick);const growing=growingUnits.length;const ticksLeft=growing?Math.min(...growingUnits.map(u=>u.nextHarvestTick-state.tickCount)):0;const daysLeft=growing?Math.ceil(ticksLeft/12):0;const progress=growing?Math.max(0,Math.min(100,((84-ticksLeft)/84)*100)):ready?100:0;return `<div class="shelter-slot" data-shelter-slot data-container="${containerId}" data-rack="${ri}" data-slot="${si}"><b>Slot ${si+1}</b><strong>🌱 ${amount}/2 Özel Botanik Birimi</strong><small data-harvest-label>${fans===0?'Havalandırma gerekli':ready?`HASADA HAZIR: ${ready} · ${(ready*.1).toFixed(1)} kg yaprak${growing?` · Diğer ${growing} birim: ${daysLeft} oyun günü`:''}`:growing?`${growing} birim büyüyor · HASADA ${daysLeft} OYUN GÜNÜ KALDI`:'Birim bekleniyor'}</small><div class="botanical-progress"><i data-harvest-progress style="width:${progress}%"></i></div><button class="btn btn-green" data-shelter-action="harvest" data-container="${containerId}" data-rack="${ri}" data-slot="${si}" ${ready?'':'disabled'}>Hasat Et</button><button class="btn btn-ghost" data-shelter-action="place-botanical" data-container="${containerId}" data-rack="${ri}" data-slot="${si}" ${Number(inventory.botanical)>0&&amount<2?'':'disabled'}>Botanik Birimi Yerleştir</button></div>`;}).join('')}</div></article>`).join('');
  const processing=e.leafProcessing||{remainingKg:0};
  const prep=installed.workbench>0?`<div class="container-card shelter-materials"><h3>🛠️ Hazırlık Masası</h3><p>Sihirli Yaprak: ${Number(e.sihirliYaprakKg).toFixed(2)} kg · Sihirli Toz: ${Number(e.sihirliTozKg).toFixed(2)} kg</p><p class="hint">1 kg yaprak = 0,4 kg toz. Her oyun gününde en fazla 1 kg işlenir.</p><p class="hint">${Number(processing.remainingKg)>0?`İşlem kuyruğunda: ${Number(processing.remainingKg).toFixed(2)} kg yaprak · Sonraki işlem bir sonraki oyun gününde.`:'Şu anda devam eden işlem yok.'}</p><button class="btn btn-green" data-shelter-action="process-leaves" data-container="${containerId}" ${Number(e.sihirliYaprakKg)>=.01?'':'disabled'}>Tüm Yaprakları İşle</button></div>`:'';
  const tuco=e.mehmetSampleDelivered?`<div class="container-card shelter-goto"><h3>Tuco Salamanca</h3><button class="btn btn-green" data-shelter-action="visit-tuco" data-container="${containerId}">Tuco'ya Git →</button></div>`:'';
  root.innerHTML=`<div class="section-head"><h2>Konteyner #${containerId} · Sığınak</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="${containerId}">← Üretime Dön</button></div><div class="container-card shelter-goto"><h3>Mehmet Reis</h3><p class="hint">Siparişleri tamamladıkça Mehmet Reis'in malzeme kataloğu açılır.</p><button class="btn btn-green" data-shelter-action="visit-mehmet" data-container="${containerId}">Mehmet Reis'e Git →</button></div>${tuco}${prep}<div class="container-card shelter-materials"><h3>Sığınak Ekipmanları</h3>${materialRow('rack',racks.length>=8)}${materialRow('fan')}${materialRow('workbench',installed.workbench>=1)}<p class="hint">Raf: ${racks.length}/8 · Havalandırma: ${fans}/2 · Hazırlık tezgâhı: ${installed.workbench}/1</p>${fans===0?'<p class="shelter-warning">Havalandırma olmadan büyüme başlamaz.</p>':'<p class="shelter-ready">Havalandırma aktif.</p>'}</div><details class="container-card shelter-materials shelter-racks-section"><summary><h3>Yetiştirme Rafları · ${racks.length}/8</h3></summary><div class="shelter-racks-content"><button class="btn btn-green" data-shelter-action="harvest-all" data-container="${containerId}">Tümünü Hasat Et</button>${racks.length?rackHtml:'<p class="hint">Henüz raf yerleştirmedin.</p>'}<button class="btn btn-green shelter-fill-all" data-shelter-action="fill-all" data-container="${containerId}" ${racks.length===0||Number(inventory.botanical)<1?'disabled':''}>Tüm Slotları Doldur</button></div></details>${distillationHtml(containerId,shelter,e)}`;
}
function renderMehmetPage(containerId) {
  activeShelterPageId = Number(containerId);
  activeShelterSubpage = 'mehmet';
  const root = document.getElementById('tabContent');
  if (!root) return;
  const e = economy();
  const orderIndex = Math.min(ORDERS.length, e.mehmetOrderIndex);
  const currentOrder = ORDERS[orderIndex];
  const orderHtml = currentOrder ? (() => {
    const available = Number(state.stock?.[currentOrder.type]) || 0;
    return `<article class="container-card shelter-order"><span class="lvl">Sipariş ${orderIndex + 1}/${ORDERS.length}</span><h3>${currentOrder.name}</h3><p><b>${currentOrder.kg} kg</b> ${currentOrder.mushroom} teslim etmen gerekiyor.</p><p class="hint">Depoda: ${available.toFixed(1)} / ${currentOrder.kg} kg</p><div class="eb-actions"><button class="btn btn-green" data-shelter-action="complete-order" data-container="${containerId}" ${available < currentOrder.kg ? 'disabled' : ''}>Depodan Teslim Et</button>${window.florodIsModerator===true?'<button class="btn btn-ghost" data-shelter-action="bypass-order" data-container="'+containerId+'">Bypass</button>':''}</div></article>`;
  })() : '<div class="container-card"><h3>Mehmet Reis: Şimdilik başka siparişim yok.</h3><p class="hint">Bütün mevcut siparişleri tamamladın.</p></div>';
  const sampleHtml=!e.mehmetSampleDelivered?`<article class="container-card shelter-order"><h3>Numune Talebi</h3><p>Mehmet Reis 0,1 kg Sihirli Toz istiyor.</p><p class="hint">Stok: ${Number(e.sihirliTozKg).toFixed(2)} kg</p><button class="btn btn-green" data-shelter-action="deliver-sample" data-container="${containerId}" ${Number(e.sihirliTozKg)>=.1?'':'disabled'}>0,1 kg Numuneyi Teslim Et</button></article>`:`<article class="container-card shelter-order"><h3>Numune teslim edildi!</h3><p>Mehmet Reis seni Tuco Salamanca ile tanıştırdı.</p></article>`;
  const cartEntries = Object.entries(e.mehmetCart).filter(([key, qty]) => ITEMS[key] && Number(qty) > 0);
  const cartTotal = cartEntries.reduce((sum, [key, qty]) => sum + ITEMS[key].price * Number(qty), 0);
  const cartHtml = cartEntries.length ? cartEntries.map(([key, qty]) => `<div class="shelter-material-row"><span><b>${ITEMS[key].icon} ${ITEMS[key].name}</b><small>${qty} adet × ₺${ITEMS[key].price.toLocaleString('tr-TR')} = ₺${(Number(qty) * ITEMS[key].price).toLocaleString('tr-TR')}</small></span><button class="btn btn-ghost" data-shelter-action="remove-cart" data-item="${key}">Kaldır</button></div>`).join('') : '<p class="hint">Sepetin boş.</p>';
  root.innerHTML = `<div class="section-head"><h2>Mehmet Reis · Siparişler</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="${containerId}">← Üretime Dön</button></div><p class="hint">Siparişler tüm konteynerlerin için ortaktır. Bir kez tamamlaman yeterli.</p>${orderHtml}${sampleHtml}<div class="container-card shelter-materials"><h3>Mehmet Reis</h3><button class="btn btn-green" data-shelter-action="visit-staff" data-container="${containerId}">👥 Elemanlar</button></div><div class="container-card shelter-materials"><h3>Mehmet Reis'in Malzeme Kataloğu</h3>${Object.entries(ITEMS).map(([key,item]) => { const unlocked = e.mehmetOrderIndex >= item.unlockOrder; const owned = Number(e.mehmetInventory[key]) || 0; return `<div class="shelter-material-row"><span>${item.icon} <b>${item.name}</b><small>Depoda: ${owned} · Birim fiyat: ₺${item.price.toLocaleString('tr-TR')}</small></span><div class="shelter-buy-controls"><input class="shelter-qty" type="number" min="1" step="1" value="1" data-cart-qty="${key}" aria-label="${item.name} adedi"><button class="btn btn-green" data-shelter-action="add-cart" data-item="${key}" ${!unlocked ? 'disabled' : ''}>Sepete Ekle</button></div></div>`; }).join('')}</div><div class="container-card shelter-materials"><h3>🛒 Alışveriş Sepeti</h3>${cartHtml}<div class="shelter-cart-total">Toplam: ₺${cartTotal.toLocaleString('tr-TR')}</div><button class="btn btn-green shelter-checkout" data-shelter-action="checkout" data-container="${containerId}" ${!cartEntries.length || state.money < cartTotal ? 'disabled' : ''}>Sepeti Satın Al</button><p class="hint">Mevcut paran: ₺${Number(state.money).toLocaleString('tr-TR')}</p></div>`;
}

const STAFF_NAMES=['Ali','Mehmet','Can','Emre','Burak','Yusuf','Mert','Efe','Kerem','Onur','Kaan','Arda','Serkan','Umut','Tolga','Deniz','Baran','Berk','Furkan','Oğuz'],STAFF_SURNAMES=['Yılmaz','Kaya','Demir','Şahin','Çelik','Yıldız','Aydın','Öztürk','Arslan','Doğan','Kılıç','Aslan'],STAFF_LOYALTY={1:50,2:70,3:80,4:90,5:100};
const staffHirePrice = loyalty => Math.max(0, Math.round(Number(loyalty) * 10000));
function shelterStaffData(id){
 const e=economy(),d=e.staffRoster;
 if(!d.migrated){
  const offers=new Set(d.offers.map(p=>String(p?.id||''))),hired=new Set(d.hired.map(p=>String(p?.id||'')));
  for(const [key,g] of Object.entries(e.staffByShelter)){
   if(!g||typeof g!=='object')continue;
   for(const [i,p] of (Array.isArray(g.offers)?g.offers:[]).entries()){if(!p||typeof p!=='object')continue;const x={...p,id:String(p.id??('legacy-offer-'+key+'-'+i))};if(!offers.has(x.id)){d.offers.push(x);offers.add(x.id);}}
   for(const [i,p] of (Array.isArray(g.hired)?g.hired:[]).entries()){if(!p||typeof p!=='object')continue;const x={...p,id:String(p.id??('legacy-hired-'+key+'-'+i))};if(!hired.has(x.id)){d.hired.push(x);hired.add(x.id);}}
   if(g.offerDay!=null)d.offerDay=Math.max(Number(d.offerDay)||0,Number(g.offerDay)||0);
   g.offers=[];g.hired=[];
  }
  d.migrated=true;
 }
 const norm=p=>({...p,id:String(p.id??('staff-'+Math.random().toString(36).slice(2))),name:String(p.name||'İsimsiz'),surname:String(p.surname||'Eleman'),stars:Math.max(1,Math.min(5,Number(p.stars)||1)),loyalty:Math.max(0,Math.min(100,Number(p.loyalty)||50)),hirePrice:staffHirePrice(Math.max(0,Math.min(100,Number(p.loyalty)||50))),job:p.job==='crystal'?'crystal':'powder'});
 d.offers=d.offers.filter(p=>p&&typeof p==='object'&&!Array.isArray(p)).map(norm);
 d.hired=d.hired.filter(p=>p&&typeof p==='object'&&!Array.isArray(p)).map(norm);
 return d;
}
function refreshStaffOffers(id){
 const d=shelterStaffData(id),day=Number(state.day||0);
 if(d.offerDay!=null&&day-Number(d.offerDay)<3&&(d.offers.length||d.hired.length))return false;
 d.offers=Array.from({length:5},(_,i)=>{const stars=1+Math.floor(Math.random()*5);return{id:String(Date.now())+'-global-'+i+'-'+Math.floor(Math.random()*1e6),name:STAFF_NAMES[Math.floor(Math.random()*STAFF_NAMES.length)],surname:STAFF_SURNAMES[Math.floor(Math.random()*STAFF_SURNAMES.length)],stars,loyalty:STAFF_LOYALTY[stars],hirePrice:staffHirePrice(STAFF_LOYALTY[stars])};});
 d.offerDay=day;return true;
}
function staffTargetContainers(exclude=''){
 const d=shelterStaffData(),containers=Array.isArray(state.containers)?state.containers:[],plots=Array.isArray(state.plots)?state.plots:[];
 return containers.filter(c=>c&&shelterFor(c.id)&&plots.some(pl=>pl&&Number(pl.id)===Number(c.plotId))&&d.hired.filter(p=>String(p.id)!==String(exclude)&&Number(p.targetContainerId)===Number(c.id)).length<2);
}
function staffCityName(plate){return PROVINCES.find(p=>Number(p.plate)===Number(plate))?.name||'Bilinmeyen şehir';}
function staffOffersHtml(d,id){const offers=(Array.isArray(d?.offers)?d.offers:[]).filter(p=>p&&typeof p==='object');return offers.map(p=>'<div class="shelter-material-row"><span><b>'+p.name+' '+p.surname+'</b><small>'+('⭐'.repeat(Math.max(1,Math.min(5,Number(p.stars)||1))))+' · Sadakat '+p.loyalty+'% · İşe alım ₺'+staffHirePrice(p.loyalty).toLocaleString('tr-TR')+'</small></span><button type="button" class="btn btn-green" data-shelter-action="hire-staff" data-container="'+id+'" data-staff-id="'+p.id+'">İşe Al</button></div>').join('')||'<p class="hint">Yeni eleman teklifi bekleniyor.</p>';}
function staffTravelLabel(p){const containers=Array.isArray(state.containers)?state.containers:[];const assigned=containers.find(c=>c&&Number(c.id)===Number(p.targetContainerId));return p.targetContainerId!=null&&!p.arrived?'Yolda · '+Math.max(0,Number(p.arrivalDay||state.day)-Number(state.day||0))+' oyun günü kaldı':assigned?'Görevde: '+staffCityName(assigned.plotId)+' / '+(assigned.districtName||'Konteyner #'+assigned.id):'İstanbul’da bekliyor';}
function updateStaffTravelLabels(id){const d=shelterStaffData(id);document.querySelectorAll('.staff-person[data-staff-row]').forEach(node=>{const p=d.hired.find(x=>x.id===node.dataset.staffRow),label=node.querySelector('summary small');if(p&&label)label.textContent=staffTravelLabel(p);});}
function renderMehmetStaffPage(id){activeShelterPageId=Number(id);activeShelterSubpage='mehmet-staff';const root=document.getElementById('tabContent');if(!root)return;const d=shelterStaffData(id);const containers=Array.isArray(state.containers)?state.containers:[];if(refreshStaffOffers(id))save();const hired=d.hired.length?d.hired.map(p=>{const assigned=containers.find(c=>c&&Number(c.id)===Number(p.targetContainerId)),available=staffTargetContainers(p.id),cities=[...new Set(available.map(c=>Number(c.plotId)))],city=assigned?Number(assigned.plotId):(cities[0]||0),targets=available.filter(c=>Number(c.plotId)===city),cityOptions='<option value="">Şehir seç...</option>'+cities.map(v=>'<option value="'+v+'" '+(v===city?'selected':'')+'>'+staffCityName(v)+'</option>').join(''),containerOptions='<option value="">Konteyner seç...</option>'+targets.map(c=>'<option value="'+c.id+'" '+(assigned&&Number(assigned.id)===Number(c.id)?'selected':'')+'>Konteyner #'+c.id+' · '+(c.districtName||'İlçe belirtilmemiş')+'</option>').join(''),travel=staffTravelLabel(p),loyaltyDays=Math.max(0,Number(p.nextCheckDay||Number(state.day||0)+90)-Number(state.day||0));return '<details class="staff-person" data-staff-row="'+p.id+'"><summary><b>'+p.name+' '+p.surname+'</b><span>'+('⭐'.repeat(p.stars))+' · '+p.loyalty+'% sadakat</span><small>'+travel+'</small><small>Görev: '+(p.job==='crystal'?'Kristal':'Toz')+' · Sadakat kontrolüne '+loyaltyDays+' oyun günü kaldı</small></summary><div class="staff-person-body"><label>Şehir <select class="setting-select" data-staff-city>'+cityOptions+'</select></label><label>Konteyner <select class="setting-select" data-staff-container><option value="">Konteyner seç...</option>'+containerOptions+'</select></label><label>Yapacağı iş <select class="setting-select" data-staff-job><option value="powder" '+(p.job!=='crystal'?'selected':'')+'>Toz</option><option value="crystal" '+(p.job==='crystal'?'selected':'')+'>Kristal</option></select></label><button class="btn btn-green" data-shelter-action="assign-staff" data-container="'+id+'" data-staff-id="'+p.id+'">Görevlendir / Yolculuğa Çıkar</button><button class="btn btn-ghost" data-shelter-action="fire-staff" data-container="'+id+'" data-staff-id="'+p.id+'">İşten Çıkar</button></div></details>';}).join(''):'<p class="hint">Henüz emrinde eleman yok.</p>';const offers=staffOffersHtml(d,id);const incidentHtml=economy().staffIncidents.length?'<div class="container-card"><b>Son eleman olayları</b>'+economy().staffIncidents.slice(0,5).map(x=>'<p class="hint">'+String(x.name||'Bir eleman')+' kaçtı ve ₺'+Number(x.amount||0).toLocaleString('tr-TR')+' (%2) çaldı. · Oyun günü '+Number(x.day||0)+'</p>').join('')+'</div>':'';root.innerHTML='<div class="section-head"><h2>Mehmet Reis · Elemanlar</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="'+id+'">← Mehmet Reis</button></div><p class="hint">Elemanlar İstanbul’dan yola çıkar. İstanbul–Aksaray yolculuğu 12 oyun günü sürer. Diğer şehirler için yaklaşık sürüş süresi uygulanır. Teklifler her 3 oyun gününde bir yenilenir.</p>'+incidentHtml+'<details class="container-card" open><summary><b>Emrinde Olanlar ('+d.hired.length+')</b></summary><div class="staff-list">'+hired+'</div></details><details class="container-card"><summary><b>Emrinde Olmayanlar ('+d.offers.length+')</b><small> · Yenileme günü: '+(d.offerDay??state.day)+'</small></summary><div class="staff-offers" data-staff-offers>'+offers+'</div></details>';}
function hireShelterStaff(id,staffId){const d=shelterStaffData(id),i=d.offers.findIndex(p=>String(p.id)===String(staffId));if(i<0){alert('Bu eleman teklifi artık geçerli değil.');return;}const p=d.offers[i],price=staffHirePrice(p.loyalty);if(Number(state.money)<price){alert('Bu elemanı işe almak için ₺'+price.toLocaleString('tr-TR')+' gerekiyor.');return;}if(!confirm(p.name+' '+p.surname+' ('+p.stars+' yıldız, '+p.loyalty+'% sadakat) ₺'+price.toLocaleString('tr-TR')+' karşılığında işe alınsın mı?'))return;state.money-=price;d.hired.push({...p,hirePrice:price,hiredAtDay:Number(state.day||0),nextCheckDay:Number(state.day||0)+90,targetContainerId:null,arrived:false,arrivalDay:null});d.offers.splice(i,1);save();renderMehmetStaffPage(id);}
function fireShelterStaff(id,staffId){const d=shelterStaffData(id),i=d.hired.findIndex(p=>String(p.id)===String(staffId));if(i<0)return;const p=d.hired[i];if(!confirm(p.name+' '+p.surname+' işten çıkarılsın mı?'))return;d.hired.splice(i,1);save();renderMehmetStaffPage(id);}
function staffTravelDays(plate){const origin=PROVINCES.find(p=>Number(p.plate)===34),dest=PROVINCES.find(p=>Number(p.plate)===Number(plate));if(!origin||!dest)return 1;const px=Math.hypot(Number(origin.cx)-Number(dest.cx),Number(origin.cy)-Number(dest.cy));return Math.max(1,Math.ceil((px*2/90)*1.5));}
function assignShelterStaff(id,staffId,targetId,job){const d=shelterStaffData(id),p=d.hired.find(x=>String(x.id)===String(staffId));if(!p)return;const target=state.containers.find(c=>Number(c.id)===Number(targetId));if(!target||!shelterFor(target.id)||!state.plots.some(pl=>Number(pl.id)===Number(target.plotId))){alert('Elemanlar yalnızca satın alınmış arsalardaki sığınaklara atanabilir.');return;}const selectedJob=job==='crystal'?'crystal':'powder',currentTarget=state.containers.find(c=>Number(c.id)===Number(p.targetContainerId)),sameLocation=currentTarget&&Number(currentTarget.plotId)===Number(target.plotId)&&String(currentTarget.districtId??currentTarget.id)===String(target.districtId??target.id);if(Number(p.targetContainerId)===Number(target.id)||sameLocation){if(p.job!==selectedJob){p.job=selectedJob;save();renderMehmetStaffPage(id);return;}alert('Bu eleman zaten bu konumda ve bu görevde çalışıyor.');return;}const occupied=d.hired.filter(x=>String(x.id)!==String(staffId)&&Number(x.targetContainerId)===Number(target.id));if(occupied.length>=2){alert('Bir konteynerde en fazla 2 eleman görev yapabilir.');return;}const days=staffTravelDays(target.plotId);p.targetContainerId=Number(target.id);p.job=selectedJob;p.originPlate=34;p.arrived=false;p.travelDays=days;p.departDay=Number(state.day||0);p.arrivalDay=Number(state.day||0)+days;save();renderMehmetStaffPage(id);}
function processCrystalMachines(){
 const e=economy(),d=shelterStaffData();let changed=false;
 for(const c of state.containers||[]){
  const workers=d.hired.filter(p=>Number(p.targetContainerId)===Number(c.id)&&p.arrived&&p.job==='crystal');
  const s=shelterFor(c.id);if(!s)continue;ensureShelterLayout(s);if(Number(s.installed.chimney)<1)continue;
  for(const r of s.distillationRacks||[])for(const m of r.slots||[]){if(!m)continue;
   if(!workers.length){
    if(m.nextTick!=null){m.pausedRemainingTicks=Math.max(1,Number(m.nextTick)-Number(state.tickCount||0));m.nextTick=null;changed=true;}
    continue;
   }
   if(m.nextTick==null&&Number(m.pausedRemainingTicks)>0){m.nextTick=Number(state.tickCount||0)+Number(m.pausedRemainingTicks);m.pausedRemainingTicks=null;changed=true;}
   if(m.nextTick!=null&&Number(state.tickCount)>=Number(m.nextTick)){
    e.crystalKg=+(Number(e.crystalKg)+.5).toFixed(3);m.nextTick=null;changed=true;
    if(m.autoBuyChemical&&Number(e.tucoInventory.chemical)<4&&Number(state.money)>=TUCO_CHEMICAL_PRICE*4){state.money-=TUCO_CHEMICAL_PRICE*4;e.tucoInventory.chemical=Number(e.tucoInventory.chemical)+4;changed=true;}
   }
   if(m.nextTick==null&&!(Number(m.pausedRemainingTicks)>0)&&Number(e.tucoInventory.chemical)>=4){e.tucoInventory.chemical=+(Number(e.tucoInventory.chemical)-4).toFixed(2);m.nextTick=Number(state.tickCount||0)+168;m.cycleVersion=2;changed=true;}
   else if(m.nextTick==null&&!(Number(m.pausedRemainingTicks)>0)&&m.autoBuyChemical&&Number(state.money)>=TUCO_CHEMICAL_PRICE*4){state.money-=TUCO_CHEMICAL_PRICE*4;e.tucoInventory.chemical=Number(e.tucoInventory.chemical)+4;e.tucoInventory.chemical=+(Number(e.tucoInventory.chemical)-4).toFixed(2);m.nextTick=Number(state.tickCount||0)+168;m.cycleVersion=2;changed=true;}
  }
 }
 return changed;
}
function processShelterStaff(){
 const e=economy(),d=shelterStaffData();let changed=false;const day=Number(state.day||0);
 for(let i=d.hired.length-1;i>=0;i--){
  const p=d.hired[i];if(!p||typeof p!=='object')continue;
  if(!Number.isFinite(Number(p.hiredAtDay))){p.hiredAtDay=day;p.nextCheckDay=day+90;changed=true;}
  if(!Number.isFinite(Number(p.nextCheckDay))){p.nextCheckDay=Number(p.hiredAtDay)+90;changed=true;}
  let escaped=false;
  while(day>=Number(p.nextCheckDay)){
   const loyalty=Math.max(0,Math.min(100,Number(p.loyalty)||0));p.nextCheckDay=Number(p.nextCheckDay)+90;changed=true;
   if(Math.random()*100>=loyalty){
    const balance=Math.max(0,Number(state.money)||0),stolen=Math.min(balance,Math.round(balance*.02));state.money=+(balance-stolen).toFixed(2);
    e.staffIncidents.unshift({id:String(Date.now())+'-'+String(p.id),name:String(p.name||'Eleman')+' '+String(p.surname||''),amount:stolen,day,loyalty});e.staffIncidents=e.staffIncidents.slice(0,10);
    d.hired.splice(i,1);changed=true;escaped=true;break;
   }
  }
  if(escaped||p.targetContainerId==null)continue;
  if(!p.arrived&&day>=Number(p.arrivalDay||Infinity)){p.arrived=true;changed=true;}
  if(!p.arrived||p.job==='crystal')continue;
  const shelter=shelterFor(p.targetContainerId);if(!shelter||Number(shelter.installed?.fan)<1)continue;
  ensureShelterLayout(shelter);let count=0;
  for(const rack of shelter.racks)for(const slot of rack.units)for(const unit of slot)if(unit.nextHarvestTick!=null&&Number(state.tickCount)>=Number(unit.nextHarvestTick)){count++;unit.nextHarvestDay=day+7;unit.nextHarvestTick=Number(state.tickCount||0)+84;}
  if(count){e.sihirliYaprakKg=+(Number(e.sihirliYaprakKg)+count*.1).toFixed(2);changed=true;}
 }
 return changed;
}
function createShelter(containerId) {
  const targetContainer=getContainer(containerId);
  if (!targetContainer || shelterFor(containerId)) return;
  if(!state.plots.some(pl=>Number(pl.id)===Number(targetContainer.plotId))){alert('Sığınak yalnızca satın aldığın şehir arsalarındaki konteynerlere açılabilir.');return;}
  if (state.money < SHELTER_COST) {
    alert('Sığınak açmak için ₺280.000 gerekiyor.');
    return;
  }
  state.money -= SHELTER_COST;
  const shelter = {
    containerId: Number(containerId),
    installed: {},
    openedAtDay: state.day
  };
  // Tek kaynak: konteynerin kendi Firebase oyun kaydındaki sığınak alanı.
  const container = getContainer(containerId);
  container.shelter = shelter;
  economy().shelters[String(containerId)] = shelter;
  save();
  renderShelterPage(containerId);
}

function completeOrder(containerId, bypass = false) {
  if (bypass && window.florodIsModerator !== true) { alert("Bypass yalnızca moderatörlere açıktır."); return; }
  const e = economy();
  const order = ORDERS[e.mehmetOrderIndex];
  if (!order) return;
  const available = Number(state.stock?.[order.type]) || 0;
  if (!bypass && available < order.kg) {
    alert('Depoda bu sipariş için yeterli türde mantar yok.');
    return;
  }

  if (!bypass) {
    state.stock[order.type] = Math.max(0, available - order.kg);
    state.inventory.mushroom = Math.max(0, (Number(state.inventory.mushroom) || 0) - order.kg);
  }
  e.mehmetOrderIndex += 1;
  save();
  renderMehmetPage(containerId);
}

function addToMehmetCart(itemKey, containerId) {
  const item = ITEMS[itemKey]; if (!item) return;
  const input = document.querySelector(`[data-cart-qty="${itemKey}"]`);
  const qty = Math.floor(Number(input?.value));
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000000) { alert('1 ile 1.000.000 arasında geçerli bir adet gir.'); return; }
  const e = economy();
  if (e.mehmetOrderIndex < item.unlockOrder) { alert('Bu malzeme için önce gerekli siparişi tamamlamalısın.'); return; }
  e.mehmetCart[itemKey] = Math.min(1000000, (Number(e.mehmetCart[itemKey]) || 0) + qty);
  save();
  const activeId = Number(containerId || activeShelterPageId || 0);
  if (activeId) renderMehmetPage(activeId);
}
function removeFromMehmetCart(itemKey, containerId) {
  delete economy().mehmetCart[itemKey]; save(); renderMehmetPage(containerId);
}
function checkoutMehmetCart(containerId) {
  const e = economy(), entries = Object.entries(e.mehmetCart).filter(([key, qty]) => ITEMS[key] && Number(qty) > 0);
  if (!entries.length) return;
  let total = 0;
  for (const [key, rawQty] of entries) { const qty = Math.floor(Number(rawQty)); if (!Number.isSafeInteger(qty) || qty < 1 || e.mehmetOrderIndex < ITEMS[key].unlockOrder) { alert('Sepette geçersiz veya kilitli bir ürün var.'); return; } total += qty * ITEMS[key].price; }
  if (!Number.isSafeInteger(total) || state.money < total) { alert('Sepet toplamı için paran yetersiz.'); return; }
  state.money -= total;
  entries.forEach(([key, qty]) => { e.mehmetInventory[key] = (Number(e.mehmetInventory[key]) || 0) + Number(qty); });
  e.mehmetCart = {}; save(); renderMehmetPage(containerId);
}
function placeMaterial(containerId, itemKey) {
  const shelter = shelterFor(containerId);
  if (!shelter || !ITEMS[itemKey]) return;
  ensureShelterLayout(shelter);
  const e = economy(), available = Number(e.mehmetInventory[itemKey]) || 0;
  if (available < 1) { alert('Depoda bu malzemeden yok. Önce Mehmet Reis ile konuş.'); return; }
  if (itemKey === 'rack' && shelter.racks.length >= 8) { alert('Bir sığınağa en fazla 8 yetiştirme rafı yerleştirebilirsin.'); return; }
  if (itemKey === 'fan' && Number(shelter.installed.fan)>=2) { alert('Bir sığınağa en fazla 2 havalandırma ünitesi yerleştirebilirsin.'); return; }
  if (itemKey === 'workbench' && shelter.installed.workbench >= 1) { alert('Bir sığınağa yalnızca 1 hazırlık tezgâhı yerleştirilebilir.'); return; }
  e.mehmetInventory[itemKey] = available - 1;
  if (itemKey === 'rack') { shelter.racks.push({ id: shelter.racks.length + 1, slots: [0, 0], units:[[],[]] }); shelter.installed.rack = shelter.racks.length; }
  else { shelter.installed[itemKey]=(Number(shelter.installed[itemKey])||0)+1; if(itemKey==='fan')shelter.racks.forEach(r=>r.units?.forEach(slot=>slot.forEach(u=>{if(u.nextHarvestTick==null){const remaining=u.nextHarvestDay==null?7:Math.max(0,Number(u.nextHarvestDay)-state.day);u.nextHarvestTick=state.tickCount+remaining*12;}}))); }
  save(); renderShelterPage(containerId);
}

function placeDistillationRack(id){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const e=economy();if(s.distillationRacks.length>=2){alert('Bir sığınağa en fazla 2 damıtma rafı yerleştirebilirsin.');return;}if(Number(e.tucoInventory.distillRack)<1){alert('Depoda damıtma rafı yok. Tuco’dan satın al.');return;}e.tucoInventory.distillRack--;s.distillationRacks.push({id:s.distillationRacks.length+1,slots:[null,null,null,null]});save();renderShelterPage(id);}
function placeChimney(id){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const e=economy();if(s.installed.chimney>=1||Number(e.tucoInventory.chimney)<1)return;e.tucoInventory.chimney--;s.installed.chimney=1;save();renderShelterPage(id);}
function placeDistiller(id,ri,si){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const e=economy(),r=s.distillationRacks[Number(ri)],slot=Number(si);if(!r||slot<0||slot>3||r.slots[slot])return;if(Number(e.tucoInventory.distiller)<1){alert('Depoda üretim tezgâhı yok. Tuco’dan satın al.');return;}e.tucoInventory.distiller--;r.slots[slot]={id:'still-'+Date.now()+'-'+slot,autoBuyChemical:false,nextTick:null};save();renderShelterPage(id);}
function toggleDistillerAutoBuy(id,ri,si,enabled){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const m=s.distillationRacks[Number(ri)]?.slots?.[Number(si)];if(!m)return;m.autoBuyChemical=enabled===true;save();}
function distillationHtml(id,s,e){
 const inv=e.tucoInventory,racks=s.distillationRacks||[],chimney=Number(s.installed.chimney)||0;
 const cards=racks.map((r,ri)=>'<article class="shelter-rack distill-rack"><h4>⚗️ Damıtma Rafı #'+(ri+1)+'</h4><div class="shelter-slots distill-slots">'+r.slots.map((m,si)=>'<div class="shelter-slot"><b>Slot '+(si+1)+'</b>'+(m?'<strong>🧪 Kristal Üretim Tezgâhı</strong><small>'+(m.nextTick!=null?'Üretimde · '+Math.ceil(Math.max(0,m.nextTick-Number(state.tickCount||0))/12)+' oyun günü kaldı':'Tezgâh beklemede')+'</small><label class="distill-autobuy"><input type="checkbox" data-shelter-action="toggle-distill-auto" data-container="'+id+'" data-rack="'+ri+'" data-slot="'+si+'" '+(m.autoBuyChemical?'checked':'')+'> Üretim bitince 4 L kimyasalı otomatik satın al</label>':'<strong>Boş üretim slotu</strong><small>Depoda '+Number(inv.distiller||0)+' tezgâh var.</small><button class="btn btn-green" data-shelter-action="place-distiller" data-container="'+id+'" data-rack="'+ri+'" data-slot="'+si+'" '+(Number(inv.distiller)>0?'':'disabled')+'>Tezgâh Yerleştir</button>')+'</div>').join('')+'</div></article>').join('');
 return '<section class="container-card distillation-section"><h3>⚗️ Damıtma Rafları · '+racks.length+'/2</h3><p class="hint">Her raf 4 slot açar. Her tezgâh 4 litre kimyasal tüketerek 0,5 kg kristal üretir.</p><div class="shelter-material-row"><span>🏭 <b>Baca</b><small>Yerleştirilen: '+chimney+'/1 · Depoda: '+Number(inv.chimney||0)+'</small></span><button class="btn btn-green" data-shelter-action="place-chimney" data-container="'+id+'" '+(chimney||Number(inv.chimney)<1?'disabled':'')+'>'+(chimney?'Yerleştirildi':'Baca Yerleştir')+'</button></div><div class="shelter-material-row"><span>⚗️ <b>Damıtma Rafı</b><small>Depoda: '+Number(inv.distillRack||0)+'</small></span><button class="btn btn-green" data-shelter-action="place-distill-rack" data-container="'+id+'" '+(racks.length>=2||Number(inv.distillRack)<1?'disabled':'')+'>Raf Yerleştir</button></div><p class="hint">Kristal stoğu: <b>'+Number(e.crystalKg).toFixed(2)+' kg</b> · Kimyasal stoğu: <b>'+Number(inv.chemical||0)+' L</b></p>'+(chimney?'':'<p class="shelter-warning">Baca olmadan üretim başlamaz.</p>')+(cards||'<p class="hint">Henüz damıtma rafı yerleştirmedin.</p>')+'</section>';
}
function fillAllBotanicalSlots(id){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const e=economy();let left=Math.max(0,Math.floor(Number(e.mehmetInventory.botanical)||0)),placed=0;for(const r of s.racks)for(let i=0;i<2&&left>0;i++){const n=Math.min(2-r.slots[i],left);for(let j=0;j<n;j++)r.units[i].push({nextHarvestDay:s.installed.fan>0?state.day+7:null,nextHarvestTick:s.installed.fan>0?state.tickCount+84:null});r.slots[i]+=n;left-=n;placed+=n;}if(!placed){alert('Boş slot yok veya botanik birimi yok.');return;}e.mehmetInventory.botanical-=placed;save();renderShelterPage(id);}
function placeBotanical(containerId, rackIndex, slotIndex) {
  const shelter = shelterFor(containerId);
  if (!shelter) return;
  ensureShelterLayout(shelter);
  const rack = shelter.racks[Number(rackIndex)], slot = Number(slotIndex);
  if (!rack || ![0, 1].includes(slot)) return;
  const e = economy();
  if ((Number(e.mehmetInventory.botanical) || 0) < 1) { alert('Depoda Özel Botanik Birimi yok. Önce Mehmet Reis ile konuş.'); return; }
  if (rack.slots[slot] >= 2) { alert('Bu slotta en fazla 2 Özel Botanik Birimi bulunabilir.'); return; }
  e.mehmetInventory.botanical -= 1; rack.slots[slot] += 1; rack.units[slot].push({nextHarvestDay:shelter.installed.fan>0?state.day+7:null,nextHarvestTick:shelter.installed.fan>0?state.tickCount+84:null});
  save(); renderShelterPage(containerId);
}
function processMagicLeaves(id){const s=shelterFor(id),e=economy();if(!s||s.installed.workbench<1)return;const kg=Math.max(0,Number(e.sihirliYaprakKg)||0);if(kg<=0){alert('İşlenecek yaprak yok.');return;}e.leafProcessing=e.leafProcessing||{remainingKg:0,lastProcessedDay:Number(state.day||0)};e.leafProcessing.remainingKg=+(Number(e.leafProcessing.remainingKg||0)+kg).toFixed(2);e.leafProcessing.lastProcessedDay=Number(state.day||0);e.sihirliYaprakKg=0;save();renderShelterPage(id);}
function deliverSample(id){const e=economy();if(e.mehmetSampleDelivered||Number(e.sihirliTozKg)<.1)return;e.sihirliTozKg=+(Number(e.sihirliTozKg)-.1).toFixed(3);e.mehmetSampleDelivered=true;save();renderMehmetPage(id);}
function sellToTuco(id){
 const e=economy(),kg=Math.round(Number(String(document.getElementById('tucoSellKg')?.value||'').replace(',','.'))*1000)/1000;
 if(!Number.isFinite(kg)||kg<=0||kg>Number(e.sihirliTozKg)+1e-9){alert('Geçerli bir toz miktarı gir.');return;}
 e.sihirliTozKg=+Math.max(0,Number(e.sihirliTozKg)-kg).toFixed(3);state.money+=Math.round(kg*getTucoPowderPrice());e.tucoSales=(Number(e.tucoSales)||0)+kg;save();visitTuco(id);
}
function completeTucoOrder(id,bypass=false){
 if(bypass&&window.florodIsModerator!==true){alert("Bypass yalnızca moderatörlere açıktır.");return;}
 const e=economy(),orders=[{kg:80,money:0},{kg:100,money:10000000}],o=orders[e.tucoOrderIndex];if(!o)return;
 if(!bypass&&Number(e.sihirliTozKg)<o.kg){alert('Tuco bu sipariş için '+o.kg+' kg toz istiyor.');return;}
 if(!bypass&&Number(state.money)<o.money){alert('Bu sipariş için ₺'+o.money.toLocaleString('tr-TR')+' gerekiyor.');return;}
 if(!bypass){e.sihirliTozKg=+(Number(e.sihirliTozKg)-o.kg).toFixed(3);state.money-=o.money;}
 e.tucoOrderIndex++;save();visitTuco(id);
}
function buyTucoItem(id,key){
 const item=TUCO_ITEMS[key],e=economy();if(!item||e.tucoOrderIndex<2)return;
 const qty=Math.floor(Number(document.querySelector('[data-tuco-qty="'+key+'"]')?.value||1));
 if(!Number.isSafeInteger(qty)||qty<1||qty>100000){alert('Geçerli miktar gir.');return;}
 const total=item.price*qty;if(!Number.isSafeInteger(total)||state.money<total){alert('Satın almak için paran yetersiz.');return;}
 state.money-=total;e.tucoInventory[key]=(Number(e.tucoInventory[key])||0)+qty;save();visitTuco(id);
}
function visitTuco(id){
 const e=economy(),root=document.getElementById('tabContent');if(!root)return;activeShelterPageId=Number(id);activeShelterSubpage='tuco';
 if(!e.mehmetSampleDelivered){renderMehmetPage(id);return;}
 const max=Number(e.sihirliTozKg)||0,initial=Math.min(1,max),orders=[{kg:80,money:0},{kg:100,money:10000000}],o=orders[e.tucoOrderIndex];
 const order=o?'<article class="container-card shelter-order"><span class="lvl">Tuco Siparişi '+(e.tucoOrderIndex+1)+'/2</span><h3>'+(e.tucoOrderIndex===0?'İlk Anlaşma':'Büyük Anlaşma')+'</h3><p>Tuco senden <b>'+o.kg+' kg toz</b>'+(o.money?' ve <b>₺'+o.money.toLocaleString('tr-TR')+'</b> istiyor.':' istiyor.')+'</p><p class="hint">Toz: '+Number(e.sihirliTozKg).toFixed(2)+' / '+o.kg+' kg · Para: ₺'+Number(state.money).toLocaleString('tr-TR')+'</p><div class="eb-actions"><button class="btn btn-green" data-shelter-action="tuco-order" data-container="'+id+'" '+(Number(e.sihirliTozKg)>=o.kg&&Number(state.money)>=o.money?'':'disabled')+'>Siparişi Teslim Et</button>'+(window.florodIsModerator===true?'<button class="btn btn-ghost" data-shelter-action="tuco-bypass" data-container="'+id+'">Bypass</button>':'')+'</div></article>':'<article class="container-card shelter-order"><h3>🤝 Anlaşma tamamlandı</h3><p>Tuco’nun özel malzeme kataloğu açıldı.</p></article>';
 const shop=e.tucoOrderIndex>=2?'<div class="container-card shelter-materials"><h3>Tuco · Özel Malzeme Pazarı</h3><p class="hint">Satın aldıkların bütün sığınaklarda ortak depoya eklenir.</p>'+Object.entries(TUCO_ITEMS).map(([key,item])=>'<div class="shelter-material-row"><span>'+item.icon+' <b>'+item.name+'</b><small>Depoda: '+Number(e.tucoInventory[key]||0)+' '+item.unit+' · Birim fiyat: ₺'+item.price.toLocaleString('tr-TR')+'</small></span><div class="shelter-buy-controls"><input class="shelter-qty" type="number" min="1" step="1" value="1" data-tuco-qty="'+key+'"><button class="btn btn-green" data-shelter-action="buy-tuco" data-item="'+key+'" data-container="'+id+'">Satın Al</button></div></div>').join('')+'</div>':'<div class="container-card"><h3>🔒 Özel katalog kilitli</h3><p class="hint">İki siparişi tamamlayınca damıtma rafı, üretim tezgâhı, baca ve kimyasal satın alabileceksin.</p></div>';
 root.innerHTML='<div class="section-head"><h2>Tuco Salamanca</h2><button class="btn btn-ghost" data-action="exitShelter" data-container="'+id+'">← Sığınağa Dön</button></div><div class="container-card"><h3>Toz Satışı</h3><p>Tozun kilosunu ₺'+getTucoPowderPrice().toLocaleString('tr-TR')+' üzerinden alıyorum. Tam dolu bir sığınaktan elde edilen tozun toplam geliri, son seviye Enoki konteynerinin tam dolu satış gelirinin 1,5 katına göre hesaplanır.</p><p>Satışa hazır Sihirli Toz: <b>'+max.toFixed(3)+' kg</b></p><label>Satılacak miktar (kg)<input class="shelter-qty" id="tucoSellKg" type="number" min="0.001" max="'+max.toFixed(3)+'" step="0.001" value="'+initial.toFixed(3)+'"></label><p class="hint">Tahmini ödeme: <b id="tucoSellTotal">₺'+Math.round(initial*getTucoPowderPrice()).toLocaleString('tr-TR')+'</b></p><button class="btn btn-green" data-shelter-action="sell-tuco" data-container="'+id+'" '+(max>=.001?'':'disabled')+'>Tuco’ya Sat</button></div>'+order+shop;
}
export function updateShelterLive(){
 const root=document.getElementById('tabContent');if(!root||!root.querySelector('[data-shelter-slot]'))return;
 for(const node of root.querySelectorAll('[data-shelter-slot]')){
  const shelter=shelterFor(node.dataset.container);if(!shelter)continue;ensureShelterLayout(shelter);
  const rack=shelter.racks[Number(node.dataset.rack)],slot=rack?.units?.[Number(node.dataset.slot)]||[];
  const ready=slot.filter(u=>u.nextHarvestTick!=null&&Number(state.tickCount)>=Number(u.nextHarvestTick)).length;
  const growing=slot.filter(u=>u.nextHarvestTick!=null&&Number(state.tickCount)<Number(u.nextHarvestTick));
  const left=growing.length?Math.max(0,Math.min(...growing.map(u=>Number(u.nextHarvestTick)-Number(state.tickCount)))):0;
  const days=Math.ceil(left/12),progress=growing.length?Math.max(0,Math.min(100,((84-left)/84)*100)):ready?100:0;
  const label=node.querySelector('[data-harvest-label]'),bar=node.querySelector('[data-harvest-progress]');
  if(label)label.textContent=Number(shelter.installed?.fan)<1?'Havalandırma gerekli':ready?'HASADA HAZIR: '+ready+' · '+(ready*.1).toFixed(1)+' kg yaprak'+(growing.length?' · Diğer '+growing.length+' birim: '+days+' oyun günü':''):growing.length?growing.length+' birim büyüyor · HASADA '+days+' OYUN GÜNÜ KALDI':'Birim bekleniyor';
  if(bar)bar.style.width=progress+'%';
  const button=node.querySelector('[data-shelter-action="harvest"]');if(button)button.disabled=ready===0;
 }
}

export function advanceShelterGrowth(){
  let changed=false;
  const e=economy(), job=e.leafProcessing;
  if(Number(job.remainingKg)>0&&Number(state.day||0)>Number(job.lastProcessedDay||0)){
    const processed=Math.min(1,Number(job.remainingKg));
    job.remainingKg=+Math.max(0,Number(job.remainingKg)-processed).toFixed(2);
    job.lastProcessedDay=Number(state.day||0);
    e.sihirliTozKg=+(Number(e.sihirliTozKg)+processed*.4).toFixed(3);
    changed=true;
  }
  let offersChanged=false;
  const visibleStaffPage=activeShelterPageId!=null&&activeShelterSubpage==='mehmet-staff';
  for(const container of state.containers||[]){const shelter=shelterFor(container.id);if(!shelter)continue;ensureShelterLayout(shelter);if(initializeShelterTimers(shelter))changed=true;}if(refreshStaffOffers(activeShelterPageId||0)){changed=true;offersChanged=visibleStaffPage;}
  if(processShelterStaff())changed=true;if(processCrystalMachines())changed=true;if(changed)save();
  if(visibleStaffPage){updateStaffTravelLabels(activeShelterPageId);if(offersChanged){const panel=document.querySelector('[data-staff-offers]');if(panel)panel.innerHTML=staffOffersHtml(shelterStaffData(activeShelterPageId),activeShelterPageId);const summary=panel?.closest('details')?.querySelector('summary');if(summary)summary.innerHTML='<b>Emrinde Olmayanlar ('+shelterStaffData(activeShelterPageId).offers.length+')</b><small> · Yenileme günü: '+state.day+'</small>';}}
  // Oyun günü ilerlediğinde sığınak ekranını baştan çizme; oyuncunun açık alt bölümü ve konumu korunsun.

}
export function handleShelterBack(){
  if(activeShelterPageId==null)return false;
  if(activeShelterSubpage==='mehmet-staff'){renderMehmetPage(activeShelterPageId);return true;}
  if(activeShelterSubpage==='mehmet'||activeShelterSubpage==='tuco'){
    renderShelterPage(activeShelterPageId);
    return true;
  }
  activeShelterPageId=null;
  return false;
}
export function leaveShelterPage(){activeShelterPageId=null;activeShelterSubpage='shelter';}
export function isShelterPageOpen(){return activeShelterPageId!=null;}

function harvestBotanicals(id,ri,si){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);const r=s.racks[Number(ri)],slot=Number(si);if(!r||![0,1].includes(slot))return;const ready=r.units[slot].filter(u=>u.nextHarvestTick!=null&&state.tickCount>=u.nextHarvestTick);if(!ready.length)return;const e=economy();e.sihirliYaprakKg=+(Number(e.sihirliYaprakKg)+ready.length*.1).toFixed(2);ready.forEach(u=>{u.nextHarvestDay=state.day+7;u.nextHarvestTick=state.tickCount+84;});save();renderShelterPage(id);}
function harvestAllBotanicals(id){const s=shelterFor(id);if(!s)return;ensureShelterLayout(s);let count=0;for(const rack of s.racks)for(const slot of rack.units){for(const unit of slot){if(unit.nextHarvestTick!=null&&state.tickCount>=unit.nextHarvestTick){count++;unit.nextHarvestDay=state.day+7;unit.nextHarvestTick=state.tickCount+84;}}}if(!count){alert('Hasada hazır botanik birimi yok.');return;}const e=economy();e.sihirliYaprakKg=+(Number(e.sihirliYaprakKg)+count*.1).toFixed(2);save();renderShelterPage(id);}
export function openShelterStaffPage(containerId){
  const id=Number(containerId),root=document.getElementById('tabContent');
  if(!root)return;
  if(!getContainer(id)){root.innerHTML='<div class="container-card"><h3>Konteyner bulunamadı.</h3><p class="hint">Sayfayı yenileyip tekrar dene.</p></div>';return;}
  try{
    if(!shelterFor(id)){renderShelterPage(id);return;}
    renderMehmetStaffPage(id);
    if(activeShelterSubpage!=='mehmet-staff')throw new Error('Eleman ekranı oluşturulamadı.');
  }catch(error){
    console.error('Elemanlar ekranı açılamadı:',error);
    const detail=String(error?.message||error||'Bilinmeyen hata').slice(0,240);root.innerHTML='<div class="section-head"><h2>Mehmet Reis · Elemanlar</h2><button class="btn btn-ghost" data-shelter-action="visit-mehmet" data-container="'+id+'">← Mehmet Reis</button></div><div class="container-card"><h3>Elemanlar yüklenemedi.</h3><p class="hint">Hata ayrıntısı: '+detail.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))+'</p><button class="btn btn-green" data-shelter-action="visit-staff" data-container="'+id+'">Tekrar Dene</button></div>';
  }
}

export function openShelterPage(containerId) {
  const target=getContainer(containerId);
  if(!target||!state.plots.some(pl=>Number(pl.id)===Number(target.plotId))){alert('Sığınak yalnızca satın aldığın şehir arsalarındaki konteynerlerde açılabilir.');return;}
  renderShelterPage(containerId);
}

let shelterEventsInitialized = false;
export function initEmpireBusiness() {
  if (!document.getElementById('shelterPageStyles')) {
  const style = document.createElement('style');
  style.id = 'shelterPageStyles';
  style.textContent = `
    .distillation-section{margin-top:14px;border-color:rgba(205,165,82,.35)}.distill-rack{padding:10px;border:1px solid var(--border);border-radius:10px;background:rgba(10,14,10,.35)}.distill-slots{grid-template-columns:repeat(2,minmax(0,1fr))}.distill-autobuy{display:flex;align-items:flex-start;gap:8px;font-size:.68rem;line-height:1.4;color:var(--muted)}.distill-autobuy input{accent-color:#c99b48;min-width:18px;min-height:18px}@media(max-width:420px){.distill-slots{grid-template-columns:1fr}}
    .shelter-order{margin-top:14px}.staff-person{border:1px solid var(--border);border-radius:10px;padding:9px 11px;margin:7px 0}.staff-person summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:pointer;list-style:none;font-size:.78rem}.staff-person summary small{flex-basis:100%;font-size:.67rem;color:var(--muted)}.staff-person-body{display:grid;gap:7px;padding-top:10px}.staff-person-body .btn{width:100%;min-height:34px}.staff-list{display:grid;gap:5px}.shelter-rack>summary{cursor:pointer;font-weight:700;padding:4px 0}
    .shelter-order h3{font:800 1rem var(--font-head);margin:8px 0}
    .shelter-order p{font-size:.78rem;line-height:1.55;margin:8px 0}
    .shelter-order .btn{width:100%;min-height:42px;margin-top:12px}
    .shelter-order .eb-actions{display:flex;gap:8px}
    .shelter-order .eb-actions .btn{flex:1}
    .shelter-order .btn:disabled,.shelter-material-row .btn:disabled{opacity:.45;cursor:not-allowed}
    .shelter-goto,.shelter-materials{margin-top:12px}
    .botanical-progress{height:6px;border-radius:99px;background:var(--border);overflow:hidden}.botanical-progress i{display:block;height:100%;background:#36a66a;transition:width .2s}.shelter-rack{margin-top:10px}.shelter-rack>h4{font-size:.78rem;font-weight:700;padding:8px 4px;color:var(--gold)}.shelter-racks-section>summary{cursor:pointer;list-style:none}.shelter-racks-section>summary h3{display:inline;font-size:.9rem}.shelter-racks-content{padding-top:10px}.shelter-slots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:10px}.shelter-slot{display:grid;gap:8px;padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2,transparent)}.shelter-slot strong{font-size:.8rem}.shelter-slot small,.shelter-warning,.shelter-ready{font-size:.7rem;color:var(--muted)}.shelter-warning{color:#d98b32}.shelter-ready{color:#36a66a}.shelter-slot .btn{width:100%;white-space:normal}
    .shelter-goto .btn{width:100%;margin-top:12px}
    .shelter-buy-controls{display:grid;grid-template-columns:minmax(64px,90px) minmax(0,1fr);width:min(100%,230px);gap:8px}.shelter-qty{width:100%;min-width:0;min-height:42px;font-size:16px;text-align:center;touch-action:manipulation;padding:9px;background:#090c08;border:1px solid var(--border);color:var(--text);border-radius:6px}.shelter-cart-total{font-weight:800;text-align:right;padding:12px 0}.shelter-checkout,.shelter-fill-all{width:100%;margin-top:10px}
    .shelter-material-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 0;border-bottom:1px solid var(--border)}
    .shelter-material-row:last-child{border-bottom:0}
    .shelter-material-row>span{display:grid;gap:4px;font-size:.78rem}
    .shelter-material-row small{font-size:.65rem;color:var(--muted)}
    .shelter-material-row .btn{flex:0 0 auto}.shelter-buy-controls .btn{min-width:0;white-space:normal;letter-spacing:.3px;padding:10px 8px;min-height:42px}
    @media(max-width:420px){.shelter-material-row{align-items:flex-start;flex-direction:column}.shelter-material-row .btn{width:100%}.shelter-buy-controls{grid-template-columns:78px minmax(0,1fr);width:100%}.shelter-buy-controls .btn{width:100%;font-size:.64rem;padding:9px 5px}.shelter-slots{grid-template-columns:1fr}}
  `;
  document.head.appendChild(style);
  }
  if (shelterEventsInitialized) return;
  shelterEventsInitialized = true;

  document.addEventListener('input',event=>{if(event.target.id==='tucoSellKg'){const kg=Math.max(0,Number(String(event.target.value).replace(',','.'))||0),total=document.getElementById('tucoSellTotal');if(total)total.textContent='₺'+Math.round(kg*getTucoPowderPrice()).toLocaleString('tr-TR');}});
  document.addEventListener('change',event=>{const city=event.target.closest('[data-staff-city]');if(!city)return;const row=city.closest('[data-staff-row]'),select=row?.querySelector('[data-staff-container]');if(!select)return;const options=staffTargetContainers(row.querySelector('[data-shelter-action="assign-staff"]')?.dataset.staffId||'').filter(c=>Number(c.plotId)===Number(city.value));select.innerHTML='<option value="">Konteyner seç...</option>'+options.map(c=>'<option value="'+c.id+'">Konteyner #'+c.id+' · '+(c.districtName||'İlçe belirtilmemiş')+'</option>').join('');});
  document.addEventListener('change',event=>{const b=event.target.closest('[data-shelter-action="toggle-distill-auto"]');if(b)toggleDistillerAutoBuy(Number(b.dataset.container),b.dataset.rack,b.dataset.slot,b.checked);});
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-shelter-action]');
    if (!button) return;
    const containerId = Number(button.dataset.container);
    const action = button.dataset.shelterAction;
    if (action === 'create') createShelter(containerId);
    else if (action === 'visit-mehmet') renderMehmetPage(containerId);
    else if (action === 'visit-staff') openShelterStaffPage(containerId);
    else if (action === 'hire-staff') { event.preventDefault(); event.stopPropagation(); hireShelterStaff(containerId,button.dataset.staffId); }
    else if (action === 'fire-staff') { event.preventDefault(); event.stopPropagation(); fireShelterStaff(containerId,button.dataset.staffId); }
    else if (action === 'assign-staff') assignShelterStaff(containerId,button.dataset.staffId,button.closest('[data-staff-row]')?.querySelector('[data-staff-container]')?.value,button.closest('[data-staff-row]')?.querySelector('[data-staff-job]')?.value);
    else if (action === 'visit-tuco') visitTuco(containerId);
    else if (action === 'sell-tuco') sellToTuco(containerId);
    else if (action === 'tuco-order') completeTucoOrder(containerId,false);
    else if (action === 'tuco-bypass') completeTucoOrder(containerId,true);
    else if (action === 'buy-tuco') buyTucoItem(containerId,button.dataset.item);
    else if (action === 'place-distill-rack') placeDistillationRack(containerId);
    else if (action === 'place-chimney') placeChimney(containerId);
    else if (action === 'place-distiller') placeDistiller(containerId,button.dataset.rack,button.dataset.slot);
    else if (action === 'process-leaves') processMagicLeaves(containerId);
    else if (action === 'deliver-sample') deliverSample(containerId);
    else if (action === 'harvest') harvestBotanicals(containerId,button.dataset.rack,button.dataset.slot);
    else if (action === 'harvest-all') harvestAllBotanicals(containerId);
    else if (action === 'complete-order') completeOrder(containerId, false);
    else if (action === 'bypass-order') completeOrder(containerId, true);
    else if (action === 'buy-material') buyMaterial(containerId, button.dataset.item);
    else if (action === 'add-cart') { event.preventDefault(); event.stopPropagation(); addToMehmetCart(button.dataset.item, containerId); }
    else if (action === 'remove-cart') removeFromMehmetCart(button.dataset.item, containerId);
    else if (action === 'checkout') checkoutMehmetCart(containerId);
    else if (action === 'fill-all') fillAllBotanicalSlots(containerId);
    else if (action === 'place') placeMaterial(containerId, button.dataset.item);
    else if (action === 'place-botanical') placeBotanical(containerId, button.dataset.rack, button.dataset.slot);
  });
}
