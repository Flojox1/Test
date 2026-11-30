const json = (data, status = 200, origin = "*") => new Response(JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Cache-Control": "no-store"
  }
});

let cachedAccessToken = null;
let cachedAccessTokenUntil = 0;

function base64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

async function verifyFirebaseToken(idToken, env) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken })
  });
  const body = await response.json().catch(() => ({}));
  const user = body.users?.[0];
  if (!response.ok || !user?.localId) {
    throw new Error("Oturum geçersiz. Tekrar giriş yap.");
  }
  return { uid: user.localId, email: user.email || "", emailVerified: !!user.emailVerified };
}

function pemToArrayBuffer(pem) {
  const base64 = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getGoogleAccessToken(env) {
  if (cachedAccessToken && Date.now() < cachedAccessTokenUntil) return cachedAccessToken;
  const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." +
    base64url(JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/identitytoolkit",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + "." + base64url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error("Firebase yönetici yetkisi alınamadı.");
  cachedAccessToken = body.access_token;
  cachedAccessTokenUntil = Date.now() + Math.max(60, Number(body.expires_in || 3600) - 120) * 1000;
  return cachedAccessToken;
}

async function markEmailVerified(uid, env) {
  const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const accessToken = await getGoogleAccessToken(env);
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/projects/${serviceAccount.project_id}/accounts:update`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ localId: uid, emailVerified: true })
    }
  );
  if (!response.ok) {
    console.error("Firebase account update failed", await response.text());
    throw new Error("Firebase hesabı doğrulanamadı. Servis hesabı yetkisini kontrol et.");
  }
}

async function sendBrevoEmail(email, code, env) {
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": env.BREVO_API_KEY,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      sender: { name: "FloRod", email: env.BREVO_SENDER_EMAIL },
      to: [{ email }],
      subject: "FloRod e-posta doğrulama kodun",
      textContent: `FloRod hesabını doğrulamak için kodun: ${code}. Bu kod 5 dakika geçerlidir.`,
      htmlContent: `<div style="font-family:Arial;background:#101014;color:#eee;padding:28px"><h2>FloRod</h2><p>Doğrulama kodun:</p><div style="font-size:32px;letter-spacing:8px;font-weight:bold;padding:18px;background:#08080a">${code}</div><p>Bu kod 5 dakika geçerlidir.</p></div>`
    })
  });
  if (!response.ok) {
    console.error("Brevo send failed", await response.text());
    throw new Error("E-posta gönderilemedi. Brevo gönderici/API ayarlarını kontrol et.");
  }
}

async function handleSendCode(request, env) {
  const idToken = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!idToken) return json({ error: "Oturum bulunamadı. Tekrar giriş yap." }, 401);
  const user = await verifyFirebaseToken(idToken, env);
  if (user.emailVerified) return json({ error: "E-posta zaten doğrulanmış." }, 409);

  const key = `email-code:${user.uid}`;
  const previous = await env.EMAIL_CODES.get(key, "json");
  const now = Date.now();
  if (previous?.sentAt && now - previous.sentAt < 60_000) {
    return json({ error: "Yeni kod istemeden önce 60 saniye bekle." }, 429);
  }

  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  const code = String(random[0] % 1_000_000).padStart(6, "0");
  const hash = await sha256(`${env.CODE_PEPPER}:${user.uid}:${code}`);
  await env.EMAIL_CODES.put(key, JSON.stringify({
    hash,
    expiresAt: now + 300_000,
    sentAt: now,
    attempts: 0
  }), { expirationTtl: 300 });

  try {
    await sendBrevoEmail(user.email, code, env);
  } catch (error) {
    await env.EMAIL_CODES.delete(key);
    throw error;
  }
  return json({ success: true, expiresInSeconds: 300 });
}

async function handleVerifyCode(request, env) {
  const idToken = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!idToken) return json({ error: "Oturum bulunamadı. Tekrar giriş yap." }, 401);
  const user = await verifyFirebaseToken(idToken, env);
  if (user.emailVerified) return json({ success: true, verified: true });

  const key = `email-code:${user.uid}`;
  const record = await env.EMAIL_CODES.get(key, "json");
  if (!record || record.expiresAt < Date.now()) {
    await env.EMAIL_CODES.delete(key);
    return json({ error: "Kodun süresi dolmuş. Yeni kod iste." }, 400);
  }
  if (record.attempts >= 5) return json({ error: "Çok fazla yanlış deneme. Yeni kod iste." }, 429);

  const body = await request.json().catch(() => ({}));
  const code = String(body.code || "").trim();
  if (!/^\d{6}$/.test(code)) return json({ error: "6 haneli kodu gir." }, 400);

  const submittedHash = await sha256(`${env.CODE_PEPPER}:${user.uid}:${code}`);
  if (submittedHash !== record.hash) {
    record.attempts += 1;
    const ttl = Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));
    await env.EMAIL_CODES.put(key, JSON.stringify(record), { expirationTtl: ttl });
    return json({ error: record.attempts >= 5 ? "Çok fazla yanlış deneme. Yeni kod iste." : "Kod hatalı." }, 400);
  }

  await markEmailVerified(user.uid, env);
  await env.EMAIL_CODES.delete(key);
  return json({ success: true, verified: true });
}


const ADMIN_UID = "florod-admin";
const DATABASE_URL = "https://chat-f3082-default-rtdb.europe-west1.firebasedatabase.app";

async function signAdminCustomToken(env) {
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." +
    base64url(JSON.stringify({
      iss: sa.client_email, sub: sa.client_email,
      aud: "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit",
      iat: now, exp: now + 3600,
      uid: ADMIN_UID, claims: { admin: true }
    }));
  const key = await crypto.subtle.importKey("pkcs8", pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  return unsigned + "." + base64url(signature);
}

async function requireAdmin(request, env) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Admin oturumu gerekli.");
  const user = await verifyFirebaseToken(token, env);
  if (user.uid !== ADMIN_UID) throw new Error("Bu işlem için yönetici yetkisi gerekli.");
  return user;
}
async function requireModerator(request,env){
 const token=request.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");if(!token)throw new Error("Oturum gerekli.");
 const user=await verifyFirebaseToken(token,env);
 if(user.uid!==ADMIN_UID&&(await dbRequest(`moderators/${encodeURIComponent(user.uid)}`,env))!==true)throw new Error("Moderatör yetkisi gerekli.");
 return user;
}
function restrictionActive(record){if(record===true)return true;if(!record||typeof record!=="object")return false;return !Number.isFinite(Number(record.until))||Number(record.until)>Date.now();}
async function handleChatSend(request,env){
 const token=request.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");if(!token)return json({error:"Oturum gerekli."},401);
 const user=await verifyFirebaseToken(token,env),body=await request.json().catch(()=>({}));
 const isMod=user.uid===ADMIN_UID||(await dbRequest("moderators/"+encodeURIComponent(user.uid),env))===true;
 if(!user.emailVerified&&!isMod)return json({error:"Doğrulanmış hesap gerekli."},403);
 const text=String(body.text||"").trim().slice(0,200);if(!text)return json({error:"Mesaj boş olamaz."},400);
 const [profileName,chatSetting,banned,muted]=await Promise.all([
  dbRequest("users/"+encodeURIComponent(user.uid)+"/profile/name",env),
  isMod?Promise.resolve(true):dbRequest("settings/chatEnabled",env),
  isMod?Promise.resolve(null):dbRequest("banned/"+encodeURIComponent(user.uid),env),
  isMod?Promise.resolve(null):dbRequest("muted/"+encodeURIComponent(user.uid),env)
 ]);
 const name=typeof profileName==="string"?profileName.trim().slice(0,40):"";
 if(!name)return json({error:"Oyuncu adın bulunamadı. Profilini kontrol et."},400);
 if(!isMod&&chatSetting===false)return json({error:"Sohbet moderatör tarafından kapatıldı."},403);
 for(const [kind,record] of [["banned",banned],["muted",muted]]){
  if(!isMod&&restrictionActive(record)){
   if(record!==true&&Number(record.until)<=Date.now())await dbRequest(kind+"/"+encodeURIComponent(user.uid),env,"DELETE");
   else return json({error:(kind==="banned"?"Sohbetten banlandın. ":"Sohbette susturuldun. ")+String(record.reason||"")},403);
  }
 }
 const result=await dbRequest("chat",env,"POST",{uid:user.uid,name,text,ts:Date.now(),isMod});return json({success:true,id:result?.name||null});
}
async function handleModeratorApi(request,env){
 const token=request.headers.get("Authorization")?.replace(/^Bearer\s+/i,"");if(!token)return json({error:"Oturum gerekli."},401);
 const actor=await verifyFirebaseToken(token,env),body=await request.json().catch(()=>({})),action=String(body.action||""),uid=String(body.uid||"");
 const actorIsMod=actor.uid===ADMIN_UID||(await dbRequest(`moderators/${encodeURIComponent(actor.uid)}`,env))===true;
 // Return only the authenticated player's own active mute record; never expose other players' records here.
 if(action==="status"){const [chatSetting,ownMute,ownBan]=await Promise.all([dbRequest("settings/chatEnabled",env),actorIsMod?Promise.resolve(null):dbRequest("muted/"+encodeURIComponent(actor.uid),env),actorIsMod?Promise.resolve(null):dbRequest("banned/"+encodeURIComponent(actor.uid),env)]);const activeMute=restrictionActive(ownMute)?ownMute:null,activeBan=restrictionActive(ownBan);if(!actorIsMod){if(activeMute)await dbRequest("users/"+encodeURIComponent(actor.uid)+"/chatRestriction",env,"PUT",activeMute);else await dbRequest("users/"+encodeURIComponent(actor.uid)+"/chatRestriction",env,"DELETE");await dbRequest("users/"+encodeURIComponent(actor.uid)+"/chatBan",env,activeBan?"PUT":"DELETE",activeBan?true:undefined);}return json({success:true,isModerator:actorIsMod,chatEnabled:chatSetting!==false,mute:activeMute,banned:activeBan});}
 if(!actorIsMod)return json({error:"Moderatör yetkisi gerekli."},403);
 if(action==="target-restrictions"){
  if(!uid)return json({error:"Oyuncu kimliği gerekli."},400);
  const targetIsMod=uid===ADMIN_UID||(await dbRequest(`moderators/${encodeURIComponent(uid)}`,env))===true;
  if(targetIsMod)return json({success:true,isModerator:true,muted:false,banned:false});
  const [muted,banned]=await Promise.all([dbRequest(`muted/${encodeURIComponent(uid)}`,env),dbRequest(`banned/${encodeURIComponent(uid)}`,env)]);
  return json({success:true,isModerator:false,muted:restrictionActive(muted),banned:restrictionActive(banned)});
 }
 if(action==="target-status"){
  if(!uid)return json({error:"Oyuncu kimliği gerekli."},400);
  const targetIsMod=uid===ADMIN_UID||(await dbRequest(`moderators/${encodeURIComponent(uid)}`,env))===true;
  return json({success:true,isModerator:targetIsMod});
 }
 if(action==="toggle"){await dbRequest("settings/chatEnabled",env,"PUT",!!body.enabled);return json({success:true,chatEnabled:!!body.enabled});}
 if(action==="delete"&&body.id){await dbRequest(`chat/${encodeURIComponent(String(body.id))}`,env,"DELETE");return json({success:true});}
 if(!uid||uid===ADMIN_UID||(await dbRequest(`moderators/${encodeURIComponent(uid)}`,env))===true)return json({error:"Yönetici veya moderatör hesabına bu işlem uygulanamaz."},400);
 if(action==="mute"||action==="ban"){
  const durationMs=Number(body.durationMs),reason=String(body.reason||"").trim().slice(0,300);
  if(!reason)return json({error:"İşlem sebebini yaz."},400);
  if(!Number.isSafeInteger(durationMs)||durationMs<60000||durationMs>315360000000)return json({error:"Süre geçersiz. En az 1 dakika, en fazla 10 yıl."},400);
  const record={reason,by:actor.uid,createdAt:Date.now(),until:Date.now()+durationMs,durationMs};
  await dbRequest(`${action==="mute"?"muted":"banned"}/${encodeURIComponent(uid)}`,env,"PUT",record);if(action==="ban")await dbRequest("users/"+encodeURIComponent(uid)+"/chatBan",env,"PUT",true);if(action==="mute"){await dbRequest(`users/${encodeURIComponent(uid)}/chatRestriction`,env,"PUT",record);
   const [actorProfile,targetProfile]=await Promise.all([dbRequest(`users/${encodeURIComponent(actor.uid)}/profile`,env),dbRequest(`users/${encodeURIComponent(uid)}/profile`,env)]);
   const actorName=String(actorProfile?.name||"Bir moderatör").slice(0,40),targetName=String(targetProfile?.name||"Bir oyuncu").slice(0,40);
   const minutes=Math.ceil(durationMs/60000),days=Math.floor(minutes/1440),hours=Math.floor((minutes%1440)/60),mins=minutes%60;
   const durationLabel=[days?days+" gün":"",hours?hours+" saat":"",mins?mins+" dakika":""].filter(Boolean).join(" ")||"1 dakikadan az";
   await dbRequest("chat",env,"POST",{system:true,name:"⚖️ MODERASYON",text:actorName+", "+targetName+" adlı oyuncuyu susturdu. Sebep: "+reason+" · Süre: "+durationLabel,ts:Date.now(),moderation:{type:"mute",by:actor.uid,target:uid,reason,durationMs,until:record.until}});
  }
 }else if(action==="unmute"||action==="unban"){
  await dbRequest(`${action==="unmute"?"muted":"banned"}/${encodeURIComponent(uid)}`,env,"DELETE");if(action==="unmute"){await dbRequest(`users/${encodeURIComponent(uid)}/chatRestriction`,env,"DELETE");const [actorProfile,targetProfile]=await Promise.all([dbRequest(`users/${encodeURIComponent(actor.uid)}/profile`,env),dbRequest(`users/${encodeURIComponent(uid)}/profile`,env)]);const actorName=String(actorProfile?.name||"Bir moderatör").slice(0,40),targetName=String(targetProfile?.name||"Bir oyuncu").slice(0,40);await dbRequest("chat",env,"POST",{system:true,name:"⚖️ MODERASYON",text:actorName+", "+targetName+" adlı oyuncunun susturmasını kaldırdı. Oyuncu yeniden sohbette mesaj yazabilir.",ts:Date.now(),moderation:{type:"unmute",by:actor.uid,target:uid}});}if(action==="unban")await dbRequest("users/"+encodeURIComponent(uid)+"/chatBan",env,"DELETE");
 }else return json({error:"Bilinmeyen moderatör işlemi."},400);
 return json({success:true,actor:actor.uid,action});
}
async function dbRequest(path, env, method = "GET", value) {
  const accessToken = await getGoogleAccessToken(env);
  const dbUrl = new URL(`${DATABASE_URL}/${path}.json`);
  dbUrl.searchParams.set("access_token", accessToken);
  const response = await fetch(dbUrl.toString(), {
    method, headers: { "Content-Type": "application/json" },
    ...(method === "GET" || method === "DELETE" ? {} : { body: JSON.stringify(value) })
  });
  const rawBody = await response.text().catch(() => "");
  let body = null;
  try { body = rawBody ? JSON.parse(rawBody) : null; } catch { body = rawBody.slice(0, 500); }
  if (!response.ok) {
    const detail = typeof body === "string" ? body : (body?.error || body?.message || JSON.stringify(body));
    throw new Error(`Firebase HTTP ${response.status}: ${String(detail || "Bilinmeyen veritabanı hatası").slice(0, 500)}`);
  }
  return body;
}

// Firebase ETag ile para güncellemesini atomik yap. Aynı anda oyuncu kaydı
// veya başka bir yönetici para işlemi değiştirirse güncel kayıt yeniden okunur.
async function updateGameSaveMoneyAtomic(uid, delta, env) {
  const accessToken = await getGoogleAccessToken(env);
  const url = new URL(DATABASE_URL + "/users/" + encodeURIComponent(uid) + "/gameSave.json");
  url.searchParams.set("access_token", accessToken);

  for (let attempt = 0; attempt < 30; attempt++) {
    const readResponse = await fetch(url.toString(), {
      headers: { "X-Firebase-ETag": "true", "Cache-Control": "no-cache" }
    });
    const raw = await readResponse.text().catch(() => "");
    let save = null;
    try { save = raw ? JSON.parse(raw) : null; } catch { /* invalid save */ }
    if (!readResponse.ok) {
      throw new Error("Firebase oyun kaydı okunamadı (HTTP " + readResponse.status + "): " + raw.slice(0, 300));
    }
    if (!save || save.schemaVersion !== 2 || !Number.isFinite(Number(save.money))) {
      { const error = new Error("Oyuncunun henüz geçerli oyun kaydı yok. Önce oyuna giriş yapıp kaydını oluşturmalı."); error.status = 409; throw error; }
    }

    const currentMoney = Number(save.money);
    if (delta < 0 && -delta > currentMoney) {
      { const error = new Error("Oyuncunun bakiyesi bu miktarı çıkarmak için yetersiz."); error.status = 400; throw error; }
    }
    const newMoney = currentMoney + delta;
    if (!Number.isFinite(newMoney) || newMoney < 0) {
      throw new Error("Oyuncunun yeni para bakiyesi geçerli sayı aralığının dışında.");
    }

    const etag = readResponse.headers.get("ETag");
    if (!etag) { const error = new Error("Firebase güvenli para güncellemesi için ETag döndürmedi."); error.status = 502; throw error; }
    const updatedSave = { ...save, money: newMoney };
    const writeResponse = await fetch(url.toString(), {
      method: "PUT",
      headers: { "Content-Type": "application/json", "If-Match": etag },
      body: JSON.stringify(updatedSave)
    });
    if (writeResponse.status === 412) { await new Promise(resolve => setTimeout(resolve, 35 + Math.min(attempt, 10) * 25)); continue; }
    const writeBody = await writeResponse.text().catch(() => "");
    if (!writeResponse.ok) {
      throw new Error("Firebase para güncellemesi başarısız (HTTP " + writeResponse.status + "): " + writeBody.slice(0, 300));
    }
    return { money: newMoney, save: updatedSave };
  }
  { const error = new Error("Oyun kaydı aynı anda çok sık değişti. Para işlemi uygulanamadı; tekrar dene."); error.status = 409; throw error; }
}

async function writePlayerMoney(uid, money, name, env) {
  const amount = Number(money);
  if (!uid || uid === ADMIN_UID || !Number.isFinite(amount)) return;
  const entry = {
    uid,
    name: String(name || "İsimsiz oyuncu").trim().slice(0, 20) || "İsimsiz oyuncu",
    money: amount,
    updatedAt: Date.now()
  };
  await dbRequest(`playerMoney/${encodeURIComponent(uid)}`, env, "PUT", entry);
}

async function seedPlayerMoneyIndex(env) {
  const migrationPath = "maintenance/playerMoneyIndexV1";
  if (await dbRequest(migrationPath, env) === true) return;

  // One-time migration only: existing balances are copied once. Normal minute
  // refreshes never read the large /users tree or download game saves.
  const users = await dbRequest("users", env) || {};
  const entries = Object.entries(users).filter(([uid, record]) =>
    uid !== ADMIN_UID && record?.gameSave?.schemaVersion === 2 &&
    Number.isFinite(Number(record.gameSave.money))
  );
  for (let offset = 0; offset < entries.length; offset += 20) {
    await Promise.all(entries.slice(offset, offset + 20).map(([uid, record]) =>
      writePlayerMoney(uid, record.gameSave.money,
        record.profile?.name || record.gameSave.playerName || "İsimsiz oyuncu", env)
    ));
  }
  await dbRequest(migrationPath, env, "PUT", true);
}

async function refreshPublicLeaderboard(env) {
  await seedPlayerMoneyIndex(env);
  const [balances, currentRows, bans] = await Promise.all([
    dbRequest("playerMoney", env),
    dbRequest("publicLeaderboard", env),
    dbRequest("banned", env)
  ]);
  const index = balances && typeof balances === "object" ? balances : {};
  const existing = currentRows && typeof currentRows === "object" ? currentRows : {};
  const banned = bans && typeof bans === "object" ? bans : {};
  const desiredIds = new Set();
  const writes = [];
  const deletes = [];

  for (const [uid, balance] of Object.entries(index)) {
    if (!balance || typeof balance !== "object" || uid === ADMIN_UID) continue;
    if (!Number.isFinite(Number(balance.money))) continue;
    if (restrictionActive(banned[uid])) {
      if (existing[uid]) deletes.push(uid);
      continue;
    }
    desiredIds.add(uid);
    const name = String(balance.name || "İsimsiz oyuncu").trim().slice(0, 20) || "İsimsiz oyuncu";
    const money = Number(balance.money);
    const current = existing[uid];
    if (!current || Number(current.money) !== money || String(current.name || "") !== name) {
      writes.push([uid, {
        uid, name, money,
        updatedAt: Number(balance.updatedAt) || Date.now()
      }]);
    }
  }

  for (const uid of Object.keys(existing)) {
    if (!desiredIds.has(uid) && !deletes.includes(uid)) deletes.push(uid);
  }

  for (let offset = 0; offset < writes.length; offset += 20) {
    await Promise.all(writes.slice(offset, offset + 20).map(([uid, row]) =>
      dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "PUT", row)
    ));
  }
  for (let offset = 0; offset < deletes.length; offset += 20) {
    await Promise.all(deletes.slice(offset, offset + 20).map(uid =>
      dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "DELETE")
    ));
  }
}


async function handleGameApi(request, env, pathname) {
  const idToken = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!idToken) return json({ error: "Oturum gerekli." }, 401);
  const user = await verifyFirebaseToken(idToken, env);
  if (!user.emailVerified) return json({ error: "Doğrulanmış hesap gerekli." }, 403);
  if (pathname === "/game/time-settings" && request.method === "GET") {
    const stored = await dbRequest("settings/gameTime", env);
    const speed = [1, 2, 5, 10].includes(Number(stored?.speed)) ? Number(stored.speed) : 1;
    const result = { speed, paused: stored?.paused === true, updatedAt: Number(stored?.updatedAt) || 0 };
    if (new URL(request.url).searchParams.get("role") === "1") {
      const moderatorRecord = await dbRequest("moderators/" + encodeURIComponent(user.uid), env);
      result.isModerator = user.uid === ADMIN_UID || moderatorRecord === true;
    }
    return json(result);
  }
  if (pathname === "/game/time-settings" && request.method === "POST") {
    let moderator;
    try { moderator = await requireModerator(request, env); }
    catch (error) { return json({ error: error.message || "Moderatör yetkisi gerekli." }, 403); }
    const body = await request.json().catch(() => ({}));
    const current = await dbRequest("settings/gameTime", env) || {};
    const speed = body.speed === undefined ? ([1, 2, 5, 10].includes(Number(current.speed)) ? Number(current.speed) : 1) : Number(body.speed);
    const paused = body.paused === undefined ? current.paused === true : body.paused === true;
    if (![1, 2, 5, 10].includes(speed)) return json({ error: "Oyun hızı 1x, 2x, 5x veya 10x olmalı." }, 400);
    const updated = { speed, paused, updatedAt: Date.now(), updatedBy: moderator.uid };
    await dbRequest("settings/gameTime", env, "PUT", updated);
    return json({ ...updated, isModerator: true });
  }
  if (pathname === "/game/presence" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const sessionId = String(body.sessionId || "");
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(sessionId)) return json({ error: "Oturum kimliği geçersiz." }, 400);
    const path = `presence/${encodeURIComponent(user.uid)}/${encodeURIComponent(sessionId)}`;
    if (body.action === "leave") { await dbRequest(path, env, "DELETE"); return json({ success: true }); }
    if (body.action !== "heartbeat") return json({ error: "Bilinmeyen çevrimiçi durumu işlemi." }, 400);
    await dbRequest(path, env, "PUT", { lastSeen: Date.now() });
    return json({ success: true });
  }
  if (pathname === "/game/online" && request.method === "GET") {
    const presence = await dbRequest("presence", env) || {};
    const cutoff = Date.now() - 240000;
    const count = Object.values(presence).filter(sessions =>
      sessions && typeof sessions === "object" &&
      Object.values(sessions).some(session => Number(session?.lastSeen || 0) >= cutoff)
    ).length;
    return json({ count });
  }
  if (pathname === "/game/leaderboard-sync" && request.method === "POST") {
    const banRecord = await dbRequest(`banned/${encodeURIComponent(user.uid)}`, env);
    if (restrictionActive(banRecord)) {
      await dbRequest(`publicLeaderboard/${encodeURIComponent(user.uid)}`, env, "DELETE");
      return json({ error: "Banlı hesap liderlik tablosuna yazılamaz." }, 403);
    }
    const [save, profile] = await Promise.all([
      dbRequest(`users/${encodeURIComponent(user.uid)}/gameSave`, env),
      dbRequest(`users/${encodeURIComponent(user.uid)}/profile`, env)
    ]);
    if (!save || save.schemaVersion !== 2 || !Number.isFinite(Number(save.money))) {
      return json({ error: "Geçerli oyun kaydı bulunamadı." }, 409);
    }
    await writePlayerMoney(user.uid, save.money,
      profile?.name || save.playerName || "İsimsiz oyuncu", env);
    return json({ success: true });
  }
  if (pathname === "/game/leaderboard" && request.method === "GET") {
    const [balances, bans] = await Promise.all([
      dbRequest("playerMoney", env),
      dbRequest("banned", env)
    ]);
    const players = Object.entries(balances || {})
      .filter(([uid, row]) => uid !== ADMIN_UID && row &&
        Number.isFinite(Number(row.money)) && !restrictionActive(bans?.[uid]))
      .map(([uid, row]) => ({
        uid,
        name: String(row.name || "İsimsiz oyuncu").trim().slice(0, 20) || "İsimsiz oyuncu",
        money: Number(row.money)
      }))
      .sort((a, b) => b.money - a.money || a.name.localeCompare(b.name, "tr"));
    const myIndex = players.findIndex(player => player.uid === user.uid);
    return json({ players: players.slice(0, 100).map((player, index) => ({ ...player, rank: index + 1 })),
      myRank: myIndex < 0 ? null : myIndex + 1, totalPlayers: players.length });
  }
  return json({ error: "Oyun servisi bulunamadı." }, 404);
}

const ADMIN_LOGIN_MAX_FAILS = 5;
const ADMIN_LOGIN_WINDOW_SEC = 900; // 15 dk

function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function handleAdminLogin(request, env) {
  const body = await request.json().catch(() => ({}));
  if (!env.ADMIN_PASSWORD) return json({ error: "Cloudflare'da ADMIN_PASSWORD secret tanımlı değil." }, 503);

  // IP başına hatalı deneme sınırı (KV'de tutulur). KV atomik olmadığı için çok eşzamanlı
  // saldırıda birkaç deneme fazladan geçebilir; yine de kaba kuvveti ciddi biçimde yavaşlatır.
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const limitKey = `admin-login:${ip}`;
  const record = await env.EMAIL_CODES.get(limitKey, "json");
  if (record && record.fails >= ADMIN_LOGIN_MAX_FAILS) {
    return json({ error: "Çok fazla hatalı deneme. 15 dakika sonra tekrar dene." }, 429);
  }

  const a = await sha256(String(body.password || ""));
  const b = await sha256(String(env.ADMIN_PASSWORD));
  const userOk = String(body.username || "").trim().toLowerCase() === "admin";
  const passOk = timingSafeEqualHex(a, b);
  if (!userOk || !passOk) {
    await env.EMAIL_CODES.put(limitKey, JSON.stringify({ fails: (record?.fails || 0) + 1 }), { expirationTtl: ADMIN_LOGIN_WINDOW_SEC });
    return json({ error: "Yönetici kullanıcı adı veya şifresi hatalı." }, 401);
  }
  if (record) await env.EMAIL_CODES.delete(limitKey);
  return json({ customToken: await signAdminCustomToken(env) });
}

async function handleAdminApi(request, env, pathname) {
  await requireAdmin(request, env);
  if (pathname === "/admin/reset-all-saves" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== "SIFIRLA") return json({ error: "Toplu sıfırlama onayı gerekli." }, 400);
    const users = await dbRequest("users", env) || {};
    const ids = Object.entries(users).filter(([, record]) => record && record.gameSave != null).map(([uid]) => uid);
    const resetAt = Date.now();
    for (let offset = 0; offset < ids.length; offset += 20) {
      await Promise.all(ids.slice(offset, offset + 20).flatMap(uid => [
        dbRequest(`users/${encodeURIComponent(uid)}`, env, "PATCH", { gameSave: { schemaVersion: 0, resetAt }, gameResetAt: resetAt }),
        dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "DELETE"),
        dbRequest(`playerMoney/${encodeURIComponent(uid)}`, env, "DELETE")
      ]));
    }
    return json({ success: true, resetCount: ids.length, resetAt });
  }
  if (pathname === "/admin/players" && request.method === "GET") {
    const users = await dbRequest("users", env) || {};
    const ids = Object.keys(users);
    let accounts = [];
    if (ids.length) {
      const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const accessToken = await getGoogleAccessToken(env);
      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:batchGet`, {
        method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ localIds: ids.slice(0, 1000) })
      });
      const data = await response.json().catch(() => ({}));
      accounts = data.users || [];
    }
    const emailById = Object.fromEntries(accounts.map(u => [u.localId, u.email || ""]));
    const moderators = await dbRequest("moderators", env) || {};
    return json({ players: ids.map(uid => ({
      uid, email: emailById[uid] || "",
      name: users[uid]?.profile?.name || users[uid]?.gameSave?.playerName || "İsimsiz oyuncu",
      money: Number(users[uid]?.gameSave?.money || 0),
      isModerator: moderators[uid] === true
    })) });
  }
  if (pathname === "/admin/player-action" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const uid = String(body.uid || "");
    if (!uid || uid === ADMIN_UID) return json({ error: "Oyuncu seçimi geçersiz." }, 400);
    if (body.action === "setModerator") {
      if(uid===ADMIN_UID)return json({error:"Ana yönetici değiştirilemez."},400);
      await dbRequest(`moderators/${encodeURIComponent(uid)}`,env,body.enabled?"PUT":"DELETE",body.enabled?true:undefined);
    } else if (body.action === "deleteAccount") {
      const accessToken=await getGoogleAccessToken(env),sa=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const response=await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:delete`,{method:"POST",headers:{Authorization:`Bearer ${accessToken}`,"Content-Type":"application/json"},body:JSON.stringify({localId:uid})});
      if(!response.ok)throw new Error("Firebase hesabı silinemedi; veritabanı kaydı korunuyor.");
      await Promise.all([dbRequest(`users/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`banned/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`muted/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`moderators/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`publicProfiles/${encodeURIComponent(uid)}`,env,"DELETE"),dbRequest(`playerMoney/${encodeURIComponent(uid)}`,env,"DELETE")]);
      const messages=await dbRequest("chat",env)||{};
      await Promise.all(Object.entries(messages).filter(([,msg])=>msg?.uid===uid).map(([id])=>dbRequest(`chat/${encodeURIComponent(id)}`,env,"DELETE")));
    } else if (body.action === "addMoney") {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0) return json({ error: "Para miktarı geçersiz." }, 400);
      const updated = await updateGameSaveMoneyAtomic(uid, amount, env);
      const profileName = await dbRequest("users/" + encodeURIComponent(uid) + "/profile/name", env);
      try { await writePlayerMoney(uid, updated.money, profileName || updated.save.playerName, env); }
      catch (indexError) { console.error('Admin addMoney: gameSave updated; leaderboard index will be repaired by cron:', indexError); }
      return json({ success: true, money: updated.money });
    } else if (body.action === "removeMoney") {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0) return json({ error: "Para miktarı geçersiz." }, 400);
      const updated = await updateGameSaveMoneyAtomic(uid, -amount, env);
      const profileName = await dbRequest("users/" + encodeURIComponent(uid) + "/profile/name", env);
      try { await writePlayerMoney(uid, updated.money, profileName || updated.save.playerName, env); }
      catch (indexError) { console.error('Admin removeMoney: gameSave updated; leaderboard index will be repaired by cron:', indexError); }
      return json({ success: true, money: updated.money });
    } else if (body.action === "reset") {
      // gameResetAt da güncellenir: çevrimiçi oyuncunun istemcisi eski kaydı geri yazmasın,
      // sıfırlamayı fark edip sayfayı yenilesin (toplu sıfırlamayla aynı mekanizma).
      const resetAt = Date.now();
      await Promise.all([
        dbRequest(`users/${encodeURIComponent(uid)}`, env, "PATCH", { gameSave: { schemaVersion: 0, resetAt }, gameResetAt: resetAt }),
        dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "DELETE"),
        dbRequest(`playerMoney/${encodeURIComponent(uid)}`, env, "DELETE")
      ]);
    } else if (body.action === "ban" || body.action === "unban") {
      const banned = body.action === "ban";
      await dbRequest(`banned/${encodeURIComponent(uid)}`, env, banned ? "PUT" : "DELETE", banned ? true : undefined);
      await dbRequest("users/"+encodeURIComponent(uid)+"/chatBan", env, banned ? "PUT" : "DELETE", banned ? true : undefined);
      if (banned) await Promise.all([
        dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "DELETE"),
        dbRequest(`publicProfiles/${encodeURIComponent(uid)}`, env, "DELETE")
      ]);
      const accessToken = await getGoogleAccessToken(env);
      const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:update`, {
        method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ localId: uid, disableUser: banned })
      });
      if (!response.ok) throw new Error("Hesap ban durumu değiştirilemedi.");
    } else return json({ error: "Bilinmeyen işlem." }, 400);
    return json({ success: true });
  }
  if (pathname === "/admin/chat" && request.method === "GET") {
    const messages = await dbRequest("chat", env) || {};
    const enabled = await dbRequest("settings/chatEnabled", env);
    return json({ messages: Object.entries(messages).slice(-100).map(([id, msg]) => ({ id, ...msg })), chatEnabled: enabled !== false });
  }
  if (pathname === "/admin/chat-action" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    if (body.action === "toggle") {
      await dbRequest("settings/chatEnabled", env, "PUT", !!body.enabled);
    } else if (body.action === "clear") {
      await dbRequest("chat", env, "DELETE");
    } else if (body.action === "delete" && body.id) {
      await dbRequest(`chat/${encodeURIComponent(String(body.id))}`, env, "DELETE");
    } else return json({ error: "Bilinmeyen sohbet işlemi." }, 400);
    return json({ success: true });
  }
  return json({ error: "Admin endpoint bulunamadı." }, 404);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      // Dakikalik gorev yalnizca hafif playerMoney indeksini okur.
      if (event.cron === "*/1 * * * *") {
        await refreshPublicLeaderboard(env);
        return;
      }

      // Mevcut 8 saatlik temizlik aynen korunur.
      if (event.cron !== "0 */8 * * *") return;
      const migrationPath = "maintenance/publicLeaderboardAvatarCleanupV1";
      if (await dbRequest(migrationPath, env) !== true) {
        const leaderboard = await dbRequest("publicLeaderboard", env) || {};
        const entries = Object.entries(leaderboard).filter(([, row]) => row && typeof row === "object");
        for (let offset = 0; offset < entries.length; offset += 20) {
          await Promise.all(entries.slice(offset, offset + 20).map(async ([uid, row]) => {
            const [userRecord, banRecord] = await Promise.all([
              dbRequest(`users/${encodeURIComponent(uid)}`, env),
              dbRequest(`banned/${encodeURIComponent(uid)}`, env)
            ]);
            if (!userRecord || restrictionActive(banRecord)) {
              await Promise.all([
                dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "DELETE"),
                dbRequest(`publicProfiles/${encodeURIComponent(uid)}`, env, "DELETE")
              ]);
            } else if (Object.prototype.hasOwnProperty.call(row, "avatarDataUrl")) {
              await dbRequest(`publicLeaderboard/${encodeURIComponent(uid)}`, env, "PATCH", { avatarDataUrl: null });
            }
          }));
        }
        await dbRequest(migrationPath, env, "PUT", true);
      }
      await dbRequest("chat", env, "DELETE");
    })());
  },
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "*";
    if (request.method === "OPTIONS") return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Vary": "Origin"
      }
    });
    const url = new URL(request.url);
    if (request.method !== "POST" && !(request.method === "GET" && (url.pathname.startsWith("/admin/") || url.pathname.startsWith("/game/")))) return json({ error: "Method not allowed" }, 405, origin);
    try {
      let response;
      if (url.pathname === "/admin-login") response = await handleAdminLogin(request, env);
      else if (url.pathname === "/chat/send" && request.method === "POST") response = await handleChatSend(request, env);
      else if (url.pathname === "/mod/chat-action" && request.method === "POST") response = await handleModeratorApi(request, env);
      else if (url.pathname.startsWith("/admin/")) response = await handleAdminApi(request, env, url.pathname);
      else if (url.pathname === "/send-code") response = await handleSendCode(request, env);
      else if (url.pathname === "/verify-code") response = await handleVerifyCode(request, env);
      else if (url.pathname.startsWith("/game/")) response = await handleGameApi(request, env, url.pathname);
      else response = json({ error: "Not found" }, 404, origin);
      const headers = new Headers(response.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      console.error(error);
      return json({ error: error.message || "Sunucu hatası." }, Number(error.status) || 500, origin);
    }
  }
};
