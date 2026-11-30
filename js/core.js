import { createEmpireState } from './empire.js';
import {
  START_MONEY, BATCH_WEIGHT,
  MATERIALS, MUSHROOM_TYPES, BASE_RECIPE_COST, BATCH_YIELD_AVG,
  PHASES, METHODS, CONTAINER_LEVELS,
  STAR_SPEED, STAR_PRICE, MASTER_TYPES,
  MALE_NAMES, SURNAMES
} from './data.js';
import { START_PLOT, getProvince } from './plots.js';
import { firebaseConfig } from './config.js';
import { getFirebaseApp, getFirebaseAuth } from './firebase.js';

/* ---------- YARDIMCI: BOŞ DURUM ---------- */
function freshInventory() {
  const inv = { mushroom: 0 };
  Object.keys(MATERIALS).forEach(k => { inv[k] = 0; });
  return inv;
}
function freshStock() {
  const st = {};
  Object.keys(MUSHROOM_TYPES).forEach(k => { st[k] = 0; });
  return st;
}
function freshDemand() {
  const d = {};
  Object.keys(MUSHROOM_TYPES).forEach(k => { d[k] = 1; });
  return d;
}
function makeFreshState() {
  return {
    schemaVersion: 2,
    tutorial: { active: true, completed: false, step: 0 },
    money: START_MONEY,
    empire: createEmpireState(),
    day: 1,
    tickCount: 0,
    speed: 1,
    inventory: freshInventory(),   // malzemeler (+ mushroom = toplam kg, stok ile senkron)
    stock: freshStock(),           // türe göre mantar stoku (kg)
    batches: [],
    plots: [],   // İlk mantar döneminde gerçek arsa sahipliği yoktur.
    containers: [{ id: 1, level: 1, plotId: START_PLOT }], // Başlangıç üretim alanı; satın alınmış arsa değildir.
    masters: [],
    availableMasters: [],
    masterRestart: 'stop',
    masterMethod: 'hot',
    lastMasterRefreshDay: 0,
    market: { profitPerFlush: 174, materialMult: 1, mushroomPrice: 165, demand: freshDemand() },
    cart: {},
    lastTick: Date.now()
  };
}

export const state = makeFreshState();

/* ---------- KAYIT ---------- */
let activeSaveUid = null;
let activeSaveResetAt = 0;
let remoteSaveTimer = null;
let retrySaveTimer = null;
let saveInFlight = null;
let saveRevision = 0;
let persistedRevision = 0;
let unsavedChanges = false;
let lastConfirmedSave = null;
let retryDelay = 1500;

function cloneSave(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}
function stableSaveValue(value) {
  if (Array.isArray(value)) return value.map(stableSaveValue);
  if (value && typeof value === "object") {
    return Object.keys(value).sort().reduce((out, key) => {
      if (value[key] !== undefined) out[key] = stableSaveValue(value[key]);
      return out;
    }, {});
  }
  return value;
}
function sameSaveValue(a, b) {
  return JSON.stringify(stableSaveValue(a)) === JSON.stringify(stableSaveValue(b));
}
function isPlainSaveObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Üç yönlü birleştirme: aynı hesabın başka sekme/cihazındaki değişiklikleri,
// bu cihazdaki değişmemiş alanları ezmeden korur. Para değişiklikleri delta olarak birleşir.
function mergeConcurrentSave(base, local, remote, path = "") {
  if (sameSaveValue(local, base)) return cloneSave(remote);
  if (sameSaveValue(remote, base)) return cloneSave(local);

  if (path === "money" && Number.isFinite(Number(base)) &&
      Number.isFinite(Number(local)) && Number.isFinite(Number(remote))) {
    return Number(remote) + (Number(local) - Number(base));
  }
  if (path === "lastTick" && Number.isFinite(Number(local)) && Number.isFinite(Number(remote))) {
    return Math.max(Number(local), Number(remote));
  }

  if (isPlainSaveObject(local) && isPlainSaveObject(remote) &&
      (base == null || isPlainSaveObject(base))) {
    const out = {};
    const keys = new Set([
      ...Object.keys(base || {}),
      ...Object.keys(local),
      ...Object.keys(remote)
    ]);
    for (const key of keys) {
      const baseHas = Object.prototype.hasOwnProperty.call(base || {}, key);
      const localHas = Object.prototype.hasOwnProperty.call(local, key);
      const remoteHas = Object.prototype.hasOwnProperty.call(remote, key);
      const nextPath = path ? path + "." + key : key;
      if (!localHas && !remoteHas) continue;
      if (!localHas) {
        if (!baseHas || sameSaveValue(remote[key], base[key])) continue;
        out[key] = cloneSave(remote[key]);
        continue;
      }
      if (!remoteHas) {
        if (!baseHas || sameSaveValue(local[key], base[key])) continue;
        out[key] = cloneSave(local[key]);
        continue;
      }
      out[key] = mergeConcurrentSave(baseHas ? base[key] : undefined, local[key], remote[key], nextPath);
    }
    return out;
  }

  // Dizi gibi eşzamanlı yapısal değişikliklerde son yerel snapshot korunur.
  // Değişmemiş diziler yukarıdaki karşılaştırmalar sayesinde uzak sürümden alınır.
  return cloneSave(local);
}

function isValidSave(parsed) {
  return parsed && typeof parsed === "object" &&
    !Array.isArray(parsed) && typeof parsed.money === "number";
}

function applySave(parsed) {
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, parsed);
  if (!Array.isArray(state.batches)) {
    state.batches = state.batches && typeof state.batches === "object"
      ? Object.keys(state.batches).sort((a, b) => Number(a) - Number(b)).map(k => state.batches[k])
      : [];
  }
  normalizeState();
}

// Bu istemcinin buluta yazdığı son bakiyeler; canlı bakiye dinleyicisi kendi yazımızın
// yankısını "yönetici değişikliği" sanıp yerel bakiyenin üzerine yazmasın diye tutulur.
const recentWrittenMoney = [];
const MONEY_ECHO_TTL_MS = 10000;
let lastLeaderboardSyncAt = 0;
let lastLeaderboardSyncMoney = null;
let lastLeaderboardSyncName = null;
let lastPublicProfileSyncAt = 0;
let lastPublicProfileName = null;
function pruneRecentMoney() {
  const cutoff = Date.now() - MONEY_ECHO_TTL_MS;
  while (recentWrittenMoney.length && recentWrittenMoney[0].at < cutoff) recentWrittenMoney.shift();
}
function rememberMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  pruneRecentMoney();
  recentWrittenMoney.push({ value: n, at: Date.now() });
  if (recentWrittenMoney.length > 12) recentWrittenMoney.shift();
}
export function isOwnMoneyEcho(value) {
  pruneRecentMoney();
  return recentWrittenMoney.some(entry => entry.value === Number(value));
}

function cloudSaveUrl(uid, token) {
  const base = firebaseConfig.databaseURL.replace(/\/$/, "");
  return `${base}/users/${encodeURIComponent(uid)}/gameSave.json?auth=${encodeURIComponent(token)}`;
}

// Kayıt teşhisi: yalnızca en güncel revizyon tamamlandığında "kaydedildi" göster.
function reportSaveStatus(status, detail = '') {
  const diagnostic = { status, detail: String(detail || ''), uid: activeSaveUid ? activeSaveUid.slice(0, 8) : null, at: new Date().toISOString() };
  if (typeof window !== 'undefined') {
    window.florodSaveDiagnostics = diagnostic;
    window.dispatchEvent(new CustomEvent('florod-save-status', { detail: diagnostic }));
    let box = document.getElementById('florodSaveDiagnostic');
    if (!box) {
      box = document.createElement('div');
      box.id = 'florodSaveDiagnostic';
      box.style.cssText = 'position:fixed;z-index:99999;left:10px;right:10px;bottom:10px;padding:12px 14px;border-radius:9px;font:13px/1.45 Arial,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 3px 18px #0008;display:none';
      document.body.appendChild(box);
    }
    if (status === 'saved' || status === 'loaded') box.style.display = 'none';
    else {
      box.style.display = 'block';
      box.style.background = status === 'error' ? '#5b211d' : '#243b25';
      box.style.color = '#fff';
      box.textContent = (status === 'error' ? 'Firebase kayıt hatası' : 'Firebase kayıt durumu') +
        '\n' + detail + (diagnostic.uid ? '\nHesap UID: ' + diagnostic.uid + '…' : '');
    }
  }
  if (status === 'error') console.error('[FloRod Firebase Save Diagnostic]', diagnostic);
  else console.info('[FloRod Firebase Save Diagnostic]', diagnostic);
}

async function syncSaveSideEffects(uid, token, app, savedSnapshot) {
  const { getDatabase, ref, get, set } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
  const db = getDatabase(app);
  if (Date.now() - lastPublicProfileSyncAt >= 60000) {
    try {
      const profileSnap = await get(ref(db, `users/${uid}/profile`));
      const profile = profileSnap.val() || {};
      lastPublicProfileName = String(profile.name || savedSnapshot.playerName || 'Oyuncu').trim().slice(0, 20) || 'Oyuncu';
      await set(ref(db, `publicProfiles/${uid}`), {
        uid,
        name: lastPublicProfileName,
        avatarDataUrl: typeof profile.avatarDataUrl === 'string' ? profile.avatarDataUrl : '',
        updatedAt: Date.now()
      });
      lastPublicProfileSyncAt = Date.now();
    } catch (error) {
      console.warn('Firebase herkese açık profil özeti güncellenemedi:', error);
    }
  }

  const currentMoney = Number(savedSnapshot.money) || 0;
  const publicName = lastPublicProfileName || String(savedSnapshot.playerName || 'Oyuncu').trim().slice(0, 20) || 'Oyuncu';
  if ((currentMoney !== lastLeaderboardSyncMoney || publicName !== lastLeaderboardSyncName) &&
      Date.now() - lastLeaderboardSyncAt >= 60000) {
    try {
      const syncResponse = await fetch('https://email.akar4dogukan.workers.dev/game/leaderboard-sync', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      });
      const syncResult = await syncResponse.json().catch(() => ({}));
      if (!syncResponse.ok) throw new Error(syncResult.error || `HTTP ${syncResponse.status}`);
      lastLeaderboardSyncAt = Date.now();
      lastLeaderboardSyncMoney = currentMoney;
      lastLeaderboardSyncName = publicName;
    } catch (error) {
      console.warn('Liderlik para indeksi güncellenemedi:', error);
    }
  }
}

async function writeCloudSave(saveSnapshot) {
  const uid = activeSaveUid;
  if (!uid) return null;
  const auth = await getFirebaseAuth();
  const user = auth.currentUser;
  if (!user) throw new Error('Firebase oturumu bulunamadı (auth/current-user-null).');
  if (user.uid !== uid) {
    throw new Error('Hesap UID uyuşmazlığı (auth/uid-mismatch). Kayıt UID: ' +
      uid.slice(0, 8) + '…, oturum UID: ' + user.uid.slice(0, 8) + '….');
  }
  const token = await user.getIdToken();
  const app = await getFirebaseApp();
  // Firebase JS SDK runTransaction, ETag çakışması sürerse dahili 25 denemeden
  // sonra "maxretry" ile kesiliyor. REST koşullu PUT ile çakışmayı kendimiz yönetiyoruz.
  // Her turda sunucunun güncel ETag'ini ve kaydını alıp yerel değişikliklerle birleştir.
  const saveUrl = cloudSaveUrl(uid, token);
  let committedSave = null;
  let resetDetected = false;
  let lastConflictStatus = null;

  for (let attempt = 1; attempt <= 12; attempt++) {
    const readResponse = await fetch(saveUrl, {
      method: 'GET',
      headers: { 'X-Firebase-ETag': 'true' },
      cache: 'no-store'
    });
    if (!readResponse.ok) {
      const detail = await readResponse.text().catch(() => '');
      throw new Error('Firebase kayıt ön okuması başarısız (HTTP ' + readResponse.status + '): ' + detail);
    }

    const etag = readResponse.headers.get('ETag');
    if (!etag) {
      throw new Error('Firebase ETag başlığını döndürmedi; güvenli kayıt yazımı durduruldu.');
    }

    const remoteSave = await readResponse.json();
    if (remoteSave && remoteSave.schemaVersion === 0 &&
        Number(remoteSave.resetAt) !== activeSaveResetAt) {
      resetDetected = true;
      break;
    }

    const nextSave = mergeConcurrentSave(lastConfirmedSave, saveSnapshot, remoteSave);
    if (!isValidSave(nextSave) || nextSave.schemaVersion !== 2) {
      throw new Error('Birleştirilen oyun kaydı geçersiz; Firebase üzerine yazılmadı.');
    }

    const writeResponse = await fetch(saveUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'If-Match': etag
      },
      body: JSON.stringify(nextSave),
      cache: 'no-store'
    });

    if (writeResponse.status === 412) {
      lastConflictStatus = 412;
      // Başka sekme/cihaz aynı anda yazdı; sonraki turda güncel kaydı yeniden oku.
      await new Promise(resolve => setTimeout(resolve, Math.min(800, 80 * attempt)));
      continue;
    }
    if (!writeResponse.ok) {
      const detail = await writeResponse.text().catch(() => '');
      throw new Error('Firebase koşullu yazma başarısız (HTTP ' + writeResponse.status + '): ' + detail);
    }

    committedSave = await writeResponse.json();
    break;
  }

  if (resetDetected) {
    activeSaveUid = null;
    lastConfirmedSave = null;
    alert('Oyun kaydın yönetici tarafından sıfırlandı. Yeni kayıtla devam etmek için sayfa yenilenecek.');
    setTimeout(() => window.location.reload(), 500);
    return null;
  }
  if (!committedSave) {
    throw new Error('Firebase kaydı 12 kez çakıştı; güvenli yazım tamamlanamadı. Son HTTP durumu: ' +
      (lastConflictStatus || 'bilinmiyor'));
  }
  if (!isValidSave(committedSave) || committedSave.schemaVersion !== 2) {
    throw new Error('Firebase yazma yanıtı geçerli bir oyun kaydı içermiyor.');
  }

  // Koşullu PUT başarılı: aynı para farkının tekrar uygulanmasını önlemek için
  // doğrulama isteğinden önce son onaylı temel kaydı güncelle.
  lastConfirmedSave = cloneSave(committedSave);

  // Sunucuya yazılan transaction sonucunu aynı oturumla tekrar okuyup doğrula.
  const verifyResponse = await fetch(cloudSaveUrl(uid, token), { cache: 'no-store' });
  if (!verifyResponse.ok) {
    const verifyError = await verifyResponse.text();
    throw new Error('Firebase yazdıktan sonra kayıt doğrulanamadı (HTTP ' + verifyResponse.status + '): ' + verifyError);
  }
  const verifiedSave = await verifyResponse.json();
  if (!sameSaveValue(verifiedSave, committedSave)) {
    throw new Error('Firebase transaction sonucu ile sunucudan geri okunan kayıt eşleşmiyor. UID: ' + uid.slice(0, 8) + '…');
  }

  lastConfirmedSave = cloneSave(verifiedSave);
  const persistedMoney = Number(verifiedSave.money);
  const snapshotMoney = Number(saveSnapshot.money);
  const liveMoney = Number(state.money);
  if (Number.isFinite(persistedMoney) && Number.isFinite(snapshotMoney) && Number.isFinite(liveMoney)) {
    // Yazma sürerken oluşan yerel para hareketlerini de koru.
    state.money = persistedMoney + (liveMoney - snapshotMoney);
  }
  rememberMoney(persistedMoney);
  return { uid, token, app, savedSnapshot: cloneSave(verifiedSave) };
}

function clearSaveTimers() {
  if (remoteSaveTimer) clearTimeout(remoteSaveTimer);
  if (retrySaveTimer) clearTimeout(retrySaveTimer);
  remoteSaveTimer = null;
  retrySaveTimer = null;
}
function scheduleSave(delay = 150) {
  if (!activeSaveUid) return;
  if (remoteSaveTimer) clearTimeout(remoteSaveTimer);
  remoteSaveTimer = setTimeout(() => {
    remoteSaveTimer = null;
    startSaveDrain();
  }, delay);
}
function scheduleSaveRetry() {
  if (!activeSaveUid || retrySaveTimer) return;
  const delay = retryDelay;
  retryDelay = Math.min(30000, Math.round(retryDelay * 1.8));
  retrySaveTimer = setTimeout(() => {
    retrySaveTimer = null;
    startSaveDrain();
  }, delay);
}

function startSaveDrain() {
  if (!activeSaveUid) return Promise.resolve();
  if (saveInFlight) return saveInFlight;

  const task = (async () => {
    while (activeSaveUid && persistedRevision < saveRevision) {
      const revisionBeingWritten = saveRevision;
      const snapshot = cloneSave(state);
      reportSaveStatus('saving',
        'Firebase\'e yazılıyor. Değişiklik paketi: ' + revisionBeingWritten +
        (revisionBeingWritten < saveRevision ? ' (yeni değişiklikler bekliyor)' : '') +
        '. UID: ' + activeSaveUid.slice(0, 8) + '…');
      const sideEffects = await writeCloudSave(snapshot);
      if (!sideEffects) return;
      persistedRevision = revisionBeingWritten;
      unsavedChanges = persistedRevision < saveRevision;
      retryDelay = 1500;
      if (unsavedChanges) {
        reportSaveStatus('saving', 'Son değişiklikler de Firebase\'e aktarılıyor…');
      } else {
        reportSaveStatus('saved', 'Güncel oyun kaydı Firebase\'e yazıldı ve sunucudan doğrulandı. UID: ' + activeSaveUid.slice(0, 8) + '…');
      }
      // Profil ve liderlik işlemleri ana kayıt kuyruğunu yavaşlatmasın.
      syncSaveSideEffects(sideEffects.uid, sideEffects.token, sideEffects.app, sideEffects.savedSnapshot)
        .catch(error => console.warn('Kayıt sonrası yardımcı senkronizasyon başarısız:', error));
    }
  })();

  saveInFlight = task;
  task.then(() => {
    if (saveInFlight === task) saveInFlight = null;
    if (activeSaveUid && persistedRevision < saveRevision && !remoteSaveTimer && !retrySaveTimer) scheduleSave(0);
  }, error => {
    if (saveInFlight === task) saveInFlight = null;
    unsavedChanges = true;
    reportSaveStatus('error', error?.message || String(error));
    scheduleSaveRetry();
  });
  return task;
}

export function save() {
  if (!activeSaveUid) return;
  state.lastTick = Date.now();
  saveRevision++;
  unsavedChanges = true;
  if (retrySaveTimer) {
    clearTimeout(retrySaveTimer);
    retrySaveTimer = null;
    retryDelay = 1500;
  }
  scheduleSave(150);
}

// Sayfa kapanırken/arka plana geçerken bekleyen tüm revizyonları sırayla tamamlamayı dene.
export async function flushSave() {
  if (!activeSaveUid) return;
  if (remoteSaveTimer) {
    clearTimeout(remoteSaveTimer);
    remoteSaveTimer = null;
  }
  if (retrySaveTimer) {
    clearTimeout(retrySaveTimer);
    retrySaveTimer = null;
  }
  if (!unsavedChanges || persistedRevision >= saveRevision) {
    state.lastTick = Date.now();
    saveRevision++;
    unsavedChanges = true;
  }
  while (activeSaveUid && (persistedRevision < saveRevision || saveInFlight)) {
    const pending = saveInFlight || startSaveDrain();
    await pending;
  }
}

if (typeof window !== 'undefined') {
  const flushOnLeave = () => {
    if (!activeSaveUid || (!unsavedChanges && !remoteSaveTimer && !saveInFlight)) return;
    flushSave().catch(error => console.error('Firebase kayıt gönderimi tamamlanamadı:', error));
  };
  window.addEventListener('pagehide', flushOnLeave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnLeave();
  });
}

// Eski/eksik alanları tamamlar
function normalizeState() {
  if (!state.empire || typeof state.empire !== 'object') state.empire = createEmpireState();
  if (!state.empire.transitionOffer) state.empire.transitionOffer = { available: false, purchased: false, price: null };
  if (!state.empire.world) state.empire.world = { cityId: null, cityName: null, districtId: null, districtName: null, neighborhoodId: null, neighborhoodName: null, propertyId: null, setupComplete: false };
  if (state.empire.world.cityId && state.empire.world.districtId) state.empire.world.setupComplete = true;
  else if (typeof state.empire.world.setupComplete !== 'boolean') state.empire.world.setupComplete = false;
  if (state.empire.world.cityName == null) state.empire.world.cityName = null;
  if (state.empire.world.districtName == null) state.empire.world.districtName = null;
  if (state.empire.world.neighborhoodId == null) state.empire.world.neighborhoodId = null;
  if (state.empire.world.neighborhoodName == null) state.empire.world.neighborhoodName = null;
  if (!state.empire.estate) state.empire.estate = { cash: 0, bank: 0, properties: [], vehicles: [], businesses: [], otherAssets: [] };
  if (!state.empire.history) state.empire.history = { generation: 0, previousCharacters: [] };
  if (!state.inventory || typeof state.inventory !== 'object') state.inventory = {};
  Object.keys(MATERIALS).forEach(k => {
    if (typeof state.inventory[k] !== 'number' || isNaN(state.inventory[k])) state.inventory[k] = 0;
  });
  if (typeof state.inventory.mushroom !== 'number') state.inventory.mushroom = 0;

  if (!state.stock || typeof state.stock !== 'object') {
    state.stock = {};
    if (state.inventory.mushroom > 0) state.stock.oyster = state.inventory.mushroom;
  }
  Object.keys(MUSHROOM_TYPES).forEach(k => {
    if (typeof state.stock[k] !== 'number' || isNaN(state.stock[k])) state.stock[k] = 0;
  });
  syncMushroomTotal();

  if (!state.cart) state.cart = {};
  if (!Array.isArray(state.containers) || !state.containers.length) state.containers = [{ id: 1, level: 1 }];

  // Üretim konteynerleri bir başlangıç alanında bulunabilir; bu alan gerçek arsa
  // sahipliği değildir. Konteyner var diye otomatik olarak arsa ekleme.
  if (!Array.isArray(state.plots)) state.plots = [];
  state.plots = state.plots.filter(p => p && getProvince(p.id));
  // Özel fırsat satın alınana kadar oyuncunun hiçbir şehir arsası yoktur.
  // Eski sürümde otomatik eklenen Aksaray arsası da bu aşamada temizlenir.
  if (!state.empire.unlocked) state.plots = [];
  state.containers.forEach(c => {
    if (!state.empire.unlocked || !c.plotId || !getProvince(c.plotId)) c.plotId = START_PLOT;
  });

  if (!Array.isArray(state.masters)) state.masters = [];
  // Eski kayıtlardaki konteyner ataması olmayan ustaları ilk konteynere bağla.
  state.masters.forEach(m => {
    if (!state.containers.some(c => Number(c.id) === Number(m.containerId))) {
      m.containerId = state.containers[0].id;
    }
  });
  if (!Array.isArray(state.availableMasters)) state.availableMasters = [];
  // Eski kayıtlardaki adayları yeni tek seferlik satın alma fiyatına geçir.
  state.availableMasters.forEach(m => { m.price = STAR_PRICE[m.stars] || STAR_PRICE[1]; delete m.salary; });
  state.masters.forEach(m => { delete m.salary; });
  // Her konteyner için her uzmanlıkta yeterli kiralık aday bulunsun.
  const candidatesNeeded = Math.max(1, state.containers.length) * 2;
  for (const type of ['inoculate', 'harvest']) {
    let count = state.availableMasters.filter(m => m.type === type).length;
    while (count < candidatesNeeded) {
      state.availableMasters.push(generateMaster(type));
      count++;
    }
  }
  if (!state.masterRestart) state.masterRestart = 'stop';
  if (!state.masterMethod) state.masterMethod = 'hot';
  if (!state.speed) state.speed = 1;

  if (!state.market || typeof state.market !== 'object') refreshMarket();
  if (!state.market.demand || typeof state.market.demand !== 'object') state.market.demand = freshDemand();
  Object.keys(MUSHROOM_TYPES).forEach(k => {
    if (typeof state.market.demand[k] !== 'number') state.market.demand[k] = 1;
  });
  if (!state.market.mushroomPrice) state.market.mushroomPrice = 165;

  state.batches.forEach(b => {
    if (!b.containerId) b.containerId = 1;
    if (!MUSHROOM_TYPES[b.mushroomType]) b.mushroomType = 'oyster';
    if (!METHODS[b.method]) b.method = 'hot';
    if (!Array.isArray(b.logs)) b.logs = [];
    if (!b.flush) b.flush = 1;
  });
}

export async function load(uid, timeSettings = {}) {
  if (!uid) throw new Error("Hesap kimliği bulunamadı.");

  // Hesap değişiminde önce önceki hesabın devam eden yazımını bitir;
  // aksi halde eski istek yeni hesabın kayıt durumunu/UID'sini etkileyebilir.
  if (activeSaveUid && (unsavedChanges || remoteSaveTimer || saveInFlight)) {
    // Önceki hesabın kaydı tamamlanamıyorsa yeni hesabı yükleyip eski veriyi ezme.
    await flushSave();
  } else if (saveInFlight) {
    await saveInFlight;
  }
  // Bulut kaydı başarıyla okunup doğrulanana kadar otomatik bulut yazımını kapalı tut.
  // Böylece başka cihazdaki boş başlangıç durumu mevcut kaydın üzerine yazamaz.
  activeSaveUid = null;
  clearSaveTimers();
  saveInFlight = null;
  saveRevision = 0;
  persistedRevision = 0;
  unsavedChanges = false;
  lastConfirmedSave = null;

  const auth = await getFirebaseAuth();
  const user = auth.currentUser;
  if (!user || user.uid !== uid) {
    throw new Error("Oturum ile kayıt hesabı eşleşmiyor. Yeniden giriş yap.");
  }

  const token = await user.getIdToken(true);
  console.info('[FloRod Firebase Save Diagnostic] Hesap doğrulandı:', { uid: uid.slice(0, 8) + '…', authUid: user.uid.slice(0, 8) + '…', emailVerified: user.emailVerified === true, databaseURL: firebaseConfig.databaseURL });
  activeSaveResetAt = 0;
  const response = await fetch(cloudSaveUrl(uid, token));

  if (!response.ok) {
    const detail = await response.text();
    const error = new Error(`Bulut kayıtları okunamadı (${response.status}): ${detail}`);
    reportSaveStatus('error', error.message);
    throw error;
  }

  const cloudSave = await response.json();

  if (isValidSave(cloudSave) && cloudSave.schemaVersion === 2) {
    // Oyun yalnızca Firebase'deki doğrulanmış güncel kayıttan yüklenir.
    applySave(cloudSave);
    lastConfirmedSave = cloneSave(cloudSave);
    activeSaveUid = uid;
  } else if (cloudSave && cloudSave.schemaVersion === 0 && Number.isFinite(Number(cloudSave.resetAt)) && Number(cloudSave.resetAt) >= activeSaveResetAt) {
    // A reset may land between reading gameResetAt and gameSave; trust the atomic reset marker.
    activeSaveResetAt = Number(cloudSave.resetAt);
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, makeFreshState());
    refreshMasterPool();
    refreshMarket();
    lastConfirmedSave = null;
    activeSaveUid = uid;
  } else if (cloudSave === null || isValidSave(cloudSave)) {
    // Yayına çıkış öncesi eski kayıt şemaları temiz başlangıca yükseltilir.
    // Yeni şema ilk kayıtta Firebase'e yazılır.
    Object.keys(state).forEach(k => delete state[k]);
    Object.assign(state, makeFreshState());
    refreshMasterPool();
    refreshMarket();
    lastConfirmedSave = null;
    // Firebase'de henüz kayıt yoksa yeni oyun durumu oluşturulur ve Firebase'e yazılır.
    activeSaveUid = uid;
  } else {
    throw new Error("Firebase'deki oyun kaydı okunamadı. Kayıt korunuyor ve buluta yazım kapalı.");
  }

  // Buluttan yüklenen bakiye bu istemcinin bildiği değerdir; ilk dinleyici bildirimi
  // çevrimdışı ilerlemeyi (ör. maaş düşüşü) eski değerle ezmesin.
  rememberMoney(state.money);
  reportSaveStatus('loaded', 'Firebase kaydı yüklendi. UID: ' + uid.slice(0, 8) + '…');
  if (cloudSave === null || (isValidSave(cloudSave) && cloudSave.schemaVersion !== 2)) {
    save();
  }

  // Çevrimdışı ilerleme oyuncu başına hesaplanır ve en fazla 30 dakika sayılır.
  // Moderatörün ortak hız/durdurma ayarı çevrimdışı süreye de uygulanır.
  // Bir hız/durdurma ayarı değiştiyse önceki dönemi sayma; özellikle duraklatılıp
  // yeniden açılan süre çevrimdışı ilerlemeye yanlışlıkla eklenmesin.
  const offlineStart = Math.max(Number(state.lastTick) || Date.now(), Number(timeSettings.updatedAt) || 0);
  const elapsedSeconds = Math.min(30 * 60, Math.max(0, (Date.now() - offlineStart) / 1000));
  const selectedSpeed = [1, 2, 5, 10].includes(Number(timeSettings.speed)) ? Number(timeSettings.speed) : 1;
  const offlineTicks = timeSettings.paused === true ? 0 : Math.floor(elapsedSeconds * selectedSpeed);
  state.lastTick = Date.now();
  return offlineTicks;
}

export function resetState() {
  Object.keys(state).forEach(k => delete state[k]);
  Object.assign(state, makeFreshState());
  refreshMarket();
  refreshMasterPool();
  save();
}

/* ---------- PİYASA ---------- */
export function refreshMarket() {
  // Mantar satış fiyatları sabittir; yalnızca malzeme piyasası değişebilir.
  const materialMult = 0.8 + Math.random() * 0.4;
  const demand = {};
  Object.keys(MUSHROOM_TYPES).forEach(k => { demand[k] = 1; });

  state.market = {
    profitPerFlush: 330,
    materialMult: +materialMult.toFixed(3),
    mushroomPrice: 165,
    demand
  };
}

export function getMaterialPrice(key) {
  return Math.round(MATERIALS[key].price * (state.market?.materialMult || 1));
}

export function getMushroomBasePrice() {
  return state.market?.mushroomPrice || 165;
}

function containerPriceBonus() {
  return Math.max(0, ...state.containers.map(c => CONTAINER_LEVELS[c.level].priceBonus));
}

// Bir türün (konteyner bonusu hariç) kg fiyatı
export function getTypeBasePrice(type) {
  const t = MUSHROOM_TYPES[type] || MUSHROOM_TYPES.oyster;
  // Türün kilogram satış fiyatı sabittir; iklim seviyesi yükseldikçe
  // yetiştirilen türlerin birim değeri de belirgin biçimde artar.
  return Number(t.fixedPrice) || getMushroomBasePrice() * t.priceMult;
}

// Bir türün satış fiyatı (konteyner bonusu dahil)
export function getTypeSalePrice(type) {
  return getTypeBasePrice(type) * (1 + containerPriceBonus());
}

// Depodaki mantarların ağırlıklı ortalama kg fiyatı (depo boşsa istiridye referansı)
export function getMushroomSalePrice() {
  const total = totalStock();
  if (total <= 0) return getTypeSalePrice('oyster');
  let value = 0;
  Object.keys(state.stock).forEach(t => { value += state.stock[t] * getTypeSalePrice(t); });
  return value / total;
}

/* ---------- DEPO / STOK ---------- */
export function totalStock() {
  return Object.values(state.stock || {}).reduce((s, v) => s + v, 0);
}
function syncMushroomTotal() {
  state.inventory.mushroom = +totalStock().toFixed(4);
}
export function addMushroom(type, kg) {
  if (!MUSHROOM_TYPES[type]) type = 'oyster';
  state.stock[type] = (state.stock[type] || 0) + kg;
  syncMushroomTotal();
}
// Depodan "amount" kg satar (türlere orantılı dağıtır). Kazancı döndürür.
export function sellFromStock(amount) {
  const total = totalStock();
  const kg = Math.min(amount, total);
  if (kg <= 0) return 0;
  const f = kg / total;
  let revenue = 0;
  Object.keys(state.stock).forEach(t => {
    const sold = state.stock[t] * f;
    revenue += sold * getTypeSalePrice(t);
    state.stock[t] = f >= 1 ? 0 : state.stock[t] - sold;
  });
  syncMushroomTotal();
  state.money += revenue;
  return revenue;
}

/* ---------- ARSA ---------- */
export function ownsPlot(plate) {
  return state.plots.some(p => p.id === Number(plate));
}
export function plotContainers(plate) {
  return state.containers.filter(c => c.plotId === Number(plate));
}

/* ---------- KONTEYNER / HESAP ---------- */
export function containerById(id) {
  const c = state.containers.find(x => x.id === id);
  return CONTAINER_LEVELS[(c && c.level) || 1];
}
export function totalStorageCap() {
  return state.containers.reduce((s, c) => s + CONTAINER_LEVELS[c.level].storage, 0);
}
export function storageUsed() { return totalStock(); }
export function activeSubstrateIn(containerId) {
  return state.batches
    .filter(b => b.containerId === containerId && !['spent', 'contaminated'].includes(b.phase))
    .reduce((s) => s + BATCH_WEIGHT, 0);
}
export function totalActiveSubstrate() {
  return state.containers.reduce((s, c) => s + activeSubstrateIn(c.id), 0);
}
export function findContainerWithSpace() {
  return state.containers.find(c =>
    activeSubstrateIn(c.id) + BATCH_WEIGHT <= CONTAINER_LEVELS[c.level].capacity
  );
}

/* ---------- MALZEME / REÇETE ---------- */
export function getRecipeForType(type) {
  const t = MUSHROOM_TYPES[type] || MUSHROOM_TYPES.oyster;
  return { ...t.recipe };
}
export function hasMaterialsForType(type) {
  const recipe = getRecipeForType(type);
  return Object.entries(recipe).every(([mat, qty]) => (state.inventory[mat] || 0) >= qty - 1e-9);
}
export function consumeMaterialsForType(type) {
  const recipe = getRecipeForType(type);
  Object.entries(recipe).forEach(([mat, qty]) => {
    state.inventory[mat] = (state.inventory[mat] || 0) - qty;
  });
}

/* ---------- FORMAT ---------- */
export function fmt(n) {
  const value = Number(n) || 0;
  const compact = (amount, suffix) => `${(amount).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} ${suffix}`;
  if (Math.abs(value) >= 1e12) return compact(value / 1e12, 'Tn');
  if (Math.abs(value) >= 1e9) return compact(value / 1e9, 'Mr');
  if (Math.abs(value) >= 1e6) return compact(value / 1e6, 'Mn');
  if (Math.abs(value) >= 1e3) return compact(value / 1e3, 'B');
  return Math.floor(value).toLocaleString('tr-TR');
}
export function fmtMoney(n) { return '₺' + fmt(n); }

/* ---------- USTA YARDIMCILARI ---------- */
export function pickRandom(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

export function generateMaster(type) {
  const stars = 1 + Math.floor(Math.random() * 5);
  return {
    id: Date.now() + Math.random(),
    name: pickRandom(MALE_NAMES),
    surname: pickRandom(SURNAMES),
    stars, type,
    price: STAR_PRICE[stars]
  };
}

export function refreshMasterPool() {
  const choicesPerContainer = Math.max(1, state.containers.length) * 2;
  state.availableMasters = [
    ...Array.from({ length: choicesPerContainer }, () => generateMaster('inoculate')),
    ...Array.from({ length: choicesPerContainer }, () => generateMaster('harvest'))
  ];
}

/* ---------- USTA HIZ ---------- */
export function getSpeedMultiplier(phase, containerId) {
  let mult = 1;
  const assignedToContainer = m => containerId == null ||
    Number(m.containerId) === Number(containerId);
  if (phase === 'incubating') {
    const m = state.masters.find(x => x.type === 'inoculate' && assignedToContainer(x));
    if (m) mult *= STAR_SPEED[m.stars];
  }
  if (phase === 'pinning' || phase === 'fruiting') {
    const m = state.masters.find(x => x.type === 'harvest' && assignedToContainer(x));
    if (m) mult *= STAR_SPEED[m.stars];
  }
  return mult;
}

/* ---------- SÜRE (türe ve yönteme göre) ---------- */
export function computeDuration(b) {
  const t = MUSHROOM_TYPES[b.mushroomType] || MUSHROOM_TYPES.oyster;
  switch (b.phase) {
    case 'pasteurizing': {
      const m = METHODS[b.method] || METHODS.hot;
      return m.duration * t.prepMult;
    }
    case 'cooling':    return PHASES.cooling.duration * t.coolMult;
    case 'incubating': return t.incubation / getSpeedMultiplier('incubating', b.containerId);
    case 'pinning':    return t.pinning    / getSpeedMultiplier('pinning', b.containerId);
    case 'fruiting':   return t.fruiting   / getSpeedMultiplier('fruiting', b.containerId);
    case 'resting':    return t.rest;
    default:           return 0;
  }
}

/* ---------- KONTAMİNASYON RİSKİ ---------- */
export function contamRiskFor(typeKey, method, level, containerId) {
  const t = MUSHROOM_TYPES[typeKey] || MUSHROOM_TYPES.oyster;
  const m = METHODS[method] || METHODS.hot;
  const climate = CONTAINER_LEVELS[level || 1].climate;
  const methodFit = (t.methodMult && t.methodMult[method]) || 1;
  // Genel kontaminasyon riski azaltıldı; yöntem, tür ve iklim farkları korunur.
  let risk = m.risk * 0.48 * methodFit * t.contamMult * (1.3 - climate);
  const master = state.masters.find(x =>
    x.type === 'inoculate' &&
    (containerId == null || Number(x.containerId) === Number(containerId))
  );
  // Usta yıldız başına kontaminasyon riskini %12 azaltır.
  if (master) risk *= 1 - (master.stars - 1) * 0.12;
  // Gerçek olasılığı dört basamakta sakla; ekranda yuvarlayıp sahte %0 göstermeyelim.
  return Math.min(0.9, Math.max(0, +risk.toFixed(4)));
}

export function currentContamRisk(b) {
  const cont = state.containers.find(c => c.id === b.containerId);
  return contamRiskFor(b.mushroomType, b.method, cont ? cont.level : 1, b.containerId);
}

// Yeni parti ekranında gösterilen tahmini risk
export function estimateContamRisk(typeKey, method, containerId) {
  const cont = state.containers.find(c => c.id === containerId);
  return contamRiskFor(typeKey, method, cont ? cont.level : 1, containerId);
}

/* ---------- İKLİM → VERİM ---------- */
// Konteyner iklimi türün gereksiniminin altındaysa verim hızla düşer.
export function climateYieldMult(typeKey, climate) {
  const t = MUSHROOM_TYPES[typeKey] || MUSHROOM_TYPES.oyster;
  const base = 0.6 + climate * 0.6;
  const fit = climate >= t.climateMin ? 1 : Math.pow(climate / t.climateMin, 1.5);
  return base * fit;
}

/* ---------- OFFLINE ---------- */
export function advanceOffline(seconds) {
  state.batches.forEach(b => {
    let remaining = seconds;
    let guard = 0;
    while (remaining > 0 && !['cooled', 'ready', 'spent', 'contaminated'].includes(b.phase) && guard++ < 1000) {
      const dur = computeDuration(b);
      if (dur <= 0) break;
      const needed = (100 - b.progress) / 100 * dur;
      if (remaining >= needed) {
        remaining -= needed;
        b.progress = 100;
        nextPhaseInternal(b);
      } else {
        b.progress += (remaining / dur) * 100;
        remaining = 0;
      }
    }
  });
}

// game.js içindeki nextPhase ile aynı akış (log'suz)
function nextPhaseInternal(b) {
  switch (b.phase) {
    case 'pasteurizing': b.phase = 'cooling'; b.progress = 0; break;
    case 'cooling': b.phase = 'cooled'; b.progress = 100; break;
    case 'incubating':
      b.contamRisk = currentContamRisk(b);
      if (Math.random() < b.contamRisk) {
        b.phase = 'contaminated'; b.progress = 0;
        b.contamTick = state.tickCount;
        if (Array.isArray(b.logs)) b.logs.push('❌ Kontaminasyon! Parti kaybedildi.');
      } else { b.phase = 'pinning'; b.progress = 0; }
      break;
    case 'pinning': b.phase = 'fruiting'; b.progress = 0; break;
    case 'fruiting': b.phase = 'ready'; b.progress = 100; break;
    case 'resting': b.phase = 'pinning'; b.progress = 0; break;
  }
}
