import { chatEnabled } from './config.js';
import { getFirebaseAuth, getFirebaseApp } from './firebase.js';

const chatToggle = document.getElementById('chatToggle');
const chatPanel = document.getElementById('chatPanel');
const chatClose = document.getElementById('chatClose');
const chatForm = document.getElementById('chatForm');
const chatInput = document.getElementById('chatInput');
const chatSend = document.getElementById('chatSend');
const chatMessages = document.getElementById('chatMessages');
const chatStatus = document.getElementById('chatStatus');
const chatBadge = document.getElementById('chatBadge');
const chatOnlineCount = document.getElementById('chatOnlineCount');

let chatOpen = false, unread = 0, myUid = '', isModerator = false, globalChatEnabled = true;
export function isChatOpen(){return chatOpen;}
export function closeChat(){if(!chatOpen)return false;chatOpen=false;chatPanel.classList.remove('open');refreshBadge();return true;}
let myName = '';
let loadChatAvatar = null;
const chatAvatarCache = new Map();
const chatAvatarRequests = new Map();
let firstLoad = true;
function parseModerationDuration(value){const raw=String(value||'').trim().toLowerCase();if(!raw)return 0;const re=/([0-9]+)[ ]*([dsghay])/g;let total=0,m;const units={d:60000,s:3600000,g:86400000,h:604800000,a:2592000000,y:31536000000};while((m=re.exec(raw)))total+=Number(m[1])*units[m[2]];if(!total||raw.replace(re,'').replace(/[ ,]+/g,'')!=='')return 0;return Number.isSafeInteger(total)&&total<=315360000000?total:0;}
function closePlayerPopup(){document.getElementById('chatPlayerPopup')?.remove();}

function refreshBadge() {
  if (unread > 0 && !chatOpen) {
    chatBadge.textContent = unread > 99 ? '99+' : unread;
    chatBadge.classList.add('on');
  } else chatBadge.classList.remove('on');
}

chatToggle.addEventListener('click', () => {
  chatOpen = !chatOpen;
  chatPanel.classList.toggle('open', chatOpen);
  if (chatOpen) {
    unread = 0; refreshBadge(); chatInput.focus();
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
});
chatClose.addEventListener('click', closeChat);

function applyChatAvatar(element,value){
  if(!element?.isConnected) return;
  if(value){
    const img=document.createElement('img');img.className='msg-avatar-image';img.alt='';img.loading='lazy';img.src=value;
    img.onerror=()=>{img.remove();element.textContent='👤';};
    element.replaceChildren(img);element.classList.add('has-photo');
  }else{element.classList.remove('has-photo');element.textContent='👤';}
}

function addMessage(msg, isSelf, messageId) {
  const empty = chatMessages.querySelector('.chat-empty');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'msg' + (isSelf ? ' self' : '') + (msg.system === true ? ' msg-system' : '');
  if (messageId) div.dataset.messageId = messageId;
  div.dataset.userUid = msg.system === true ? '' : (msg.uid || msg.userId || msg.senderUid || '');
  div.dataset.userName = msg.name || 'Oyuncu';
  const who = document.createElement('span');
  who.className = msg.system === true ? 'who msg-system-title' : 'who chat-profile-link';
  who.textContent = msg.system === true ? (msg.name || '⚖️ MODERASYON') : ((msg.isMod ? '[MOD] ' : '') + (msg.name || (isSelf ? myName : 'Anonim')));
  const senderUid = msg.uid || msg.userId || msg.senderUid || '';
  if(msg.system !== true){who.dataset.profileUid=senderUid;who.dataset.profileName=msg.name||'';who.setAttribute('role','button');who.tabIndex=0;}
  const head = document.createElement('div');
  head.className = 'msg-head';
  if(msg.system !== true){
    const avatar = document.createElement('span');
    avatar.className = 'msg-avatar-fallback chat-profile-link';
    avatar.textContent = '👤';
    avatar.setAttribute('role','button');
    avatar.tabIndex = 0;
    avatar.setAttribute('aria-label','Oyuncu profilini aç');
    if(senderUid){avatar.dataset.uid=senderUid;avatar.dataset.profileUid=senderUid;avatar.dataset.profileName=msg.name||'';}
    head.append(avatar,who);
  } else head.appendChild(who);
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = msg.text || '';
  const time = document.createElement('span');
  time.className = 'time';
  const d = new Date(msg.ts || Date.now());
  time.textContent = d.getHours().toString().padStart(2,'0') + ':' + d.getMinutes().toString().padStart(2,'0');
  div.appendChild(head); div.appendChild(body); div.appendChild(time);
  chatMessages.appendChild(div);
  if(msg.system !== true && senderUid && loadChatAvatar){const avatar=div.querySelector('.msg-avatar-fallback');loadChatAvatar(senderUid,avatar);}
  if (!firstLoad && !chatOpen && !isSelf) { unread++; refreshBadge(); }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

export async function initChat() {
  if (!chatEnabled) {
    chatStatus.textContent = 'Kapalı';
    chatStatus.classList.add('off');
    chatInput.placeholder = 'Sohbet yapılandırılmadı';
    return;
  }
  try {
    const app = await getFirebaseApp();
    const auth = await getFirebaseAuth();
    if (!auth.currentUser || !auth.currentUser.emailVerified) throw new Error('Doğrulanmış hesap gerekli.');
    const { getDatabase, ref, push, onChildAdded, onChildRemoved, query, limitToLast, get, onValue } =
      await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js");
    const db = getDatabase(app);
    loadChatAvatar = async (uid, element) => {
      if(!uid || !element) return;
      if(chatAvatarCache.has(uid)){applyChatAvatar(element,chatAvatarCache.get(uid));return;}
      let request=chatAvatarRequests.get(uid);
      if(!request){
        request=get(ref(db, `users/${uid}/profile/avatarDataUrl`))
          .then(snap=>{const value=typeof snap.val()==='string'?snap.val():'';chatAvatarCache.set(uid,value);return value;})
          .catch(error=>{console.warn('Sohbet profil fotoğrafı alınamadı:',error);chatAvatarCache.set(uid,'');return '';})
          .finally(()=>chatAvatarRequests.delete(uid));
        chatAvatarRequests.set(uid,request);
      }
      applyChatAvatar(element,await request);
    };
    let onlineFallbackTimer=null, onlineUnsubscribe=null;
    const showOnlineCount=count=>{if(!chatOnlineCount)return;chatOnlineCount.textContent=Number(count||0)+' kişi oyunda';chatOnlineCount.classList.remove('off');};
    const refreshOnlineCountWorker=async()=>{
      if(!chatOnlineCount||!auth.currentUser)return;
      try{
        const token=await auth.currentUser.getIdToken();
        const response=await fetch('https://email.akar4dogukan.workers.dev/game/online',{headers:{Authorization:'Bearer '+token}});
        const result=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(result.error||'Çevrimiçi sayısı alınamadı.');
        showOnlineCount(result.count);
      }catch(error){chatOnlineCount.textContent='Çevrimiçi bilgisi yok';chatOnlineCount.classList.add('off');console.warn('Çevrimiçi oyuncular alınamadı:',error);}
    };
    // Presence herkese açık okunabiliyorsa sayı Firebase listener'ından anlık hesaplanır.
    onlineUnsubscribe=onValue(ref(db,'presence'),snap=>{
      const now=Date.now(),presence=snap.val()||{};
      const count=Object.values(presence).filter(sessions=>sessions&&typeof sessions==='object'&&
        Object.values(sessions).some(session=>Number(session?.lastSeen||0)>=now-240000)).length;
      showOnlineCount(count);
    },error=>{
      console.warn('Presence Firebase okumasına izin verilmedi; Worker yedeği kullanılacak:',error);
      if(!onlineFallbackTimer){refreshOnlineCountWorker();onlineFallbackTimer=setInterval(()=>{if(!document.hidden)refreshOnlineCountWorker();},180000);}
    });
    window.addEventListener('pagehide',()=>{if(onlineFallbackTimer)clearInterval(onlineFallbackTimer);if(onlineUnsubscribe)onlineUnsubscribe();},{once:true});
    const profile = await get(ref(db, `users/${auth.currentUser.uid}/profile`));
    myUid=auth.currentUser.uid;myName=profile.val()?.name||'Oyuncu';
    window.addEventListener('florod-profile-updated',event=>{
      if(event.detail?.name)myName=String(event.detail.name);
      if(event.detail?.avatarDataUrl!==undefined){
        const avatar=String(event.detail.avatarDataUrl||'');chatAvatarCache.set(myUid,avatar);
        chatMessages.querySelectorAll(`.msg-avatar-fallback[data-uid="${CSS.escape(myUid)}"]`).forEach(element=>applyChatAvatar(element,avatar));
      }
    });
    let myMuted=false,myMuteRecord=null,muteEndedNotice='',myBanned=false;
    let muteNotice=document.getElementById('chatRestrictionNotice');if(!muteNotice){muteNotice=document.createElement('div');muteNotice.id='chatRestrictionNotice';muteNotice.className='chat-restriction-notice';muteNotice.setAttribute('role','status');muteNotice.setAttribute('aria-live','polite');chatForm.insertAdjacentElement('afterend',muteNotice);}
    const formatDuration=ms=>{let minutes=Math.max(0,Math.ceil(ms/60000));const days=Math.floor(minutes/1440);minutes%=1440;const hours=Math.floor(minutes/60);minutes%=60;return [days?days+' gün':'',hours?hours+' saat':'',minutes?minutes+' dakika':''].filter(Boolean).join(' ')||'1 dakikadan az';};
    const refreshComposer=()=>{
      const blocked=!isModerator&&(!globalChatEnabled||myMuted||myBanned);
      chatInput.disabled=blocked;chatSend.disabled=blocked;
      chatInput.placeholder=myBanned&&!isModerator?'Sohbetten banlandın':myMuted&&!isModerator?'Sohbette susturuldun':!globalChatEnabled&&!isModerator?'Sohbet yönetici tarafından kapatıldı':'Mesaj yaz...';
      if(muteNotice){if(myBanned&&!isModerator){muteNotice.textContent='Sohbetten banlandın. Mesaj gönderemezsin.';muteNotice.hidden=false;}else if(myMuted&&!isModerator){const reason=myMuteRecord===true?'Sebep belirtilmemiş':String(myMuteRecord?.reason||'Sebep belirtilmemiş');const until=Number(myMuteRecord?.until||0),duration=Number(myMuteRecord?.durationMs||0),remaining=until-Date.now();muteNotice.replaceChildren();const line=document.createElement('div');line.textContent='SUSTURULDUN';const details=document.createElement('div');details.textContent='Sebep: '+reason;const applied=document.createElement('div');applied.textContent='Verilen susturma süresi: '+(duration?formatDuration(duration):'Süresiz');const expiry=document.createElement('div');expiry.textContent=until?'Açılacağı zaman: '+new Date(until).toLocaleString('tr-TR')+' · Kalan: '+formatDuration(remaining):'Süresiz susturma';muteNotice.append(line,details,applied,expiry);muteNotice.hidden=false;}else if(muteEndedNotice&&!isModerator){muteNotice.textContent=muteEndedNotice;muteNotice.hidden=false;}else muteNotice.hidden=true;}
    };
    onValue(ref(db,`users/${myUid}/chatBan`),snap=>{myBanned=snap.val()===true;refreshComposer();},error=>console.warn('Firebase ban bilgisi okunamadı:',error));
    onValue(ref(db,`users/${myUid}/chatRestriction`),snap=>{const wasMuted=myMuted;myMuteRecord=snap.val();const expired=!!myMuteRecord&&myMuteRecord!==true&&Number(myMuteRecord.until)>0&&Number(myMuteRecord.until)<=Date.now();myMuted=!!myMuteRecord&&!expired&&(myMuteRecord===true||!Number(myMuteRecord.until)||Number(myMuteRecord.until)>Date.now());if(myMuted)muteEndedNotice='';else if(expired)muteEndedNotice='Susturma süren doldu. Artık sohbette mesaj yazabilirsin.';else if(wasMuted)muteEndedNotice='Susturman kaldırıldı. Artık sohbette mesaj yazabilirsin.';refreshComposer();},error=>console.warn('Firebase susturma bilgisi okunamadı:',error));
    setInterval(()=>{if(myMuted&&myMuteRecord&&myMuteRecord!==true&&Number(myMuteRecord.until)>0&&Number(myMuteRecord.until)<=Date.now()){myMuted=false;muteEndedNotice='Susturma süren doldu. Artık sohbette mesaj yazabilirsin.';refreshComposer();}},1000);
    const style=document.createElement('style');style.textContent='.msg-head{display:flex;align-items:center;gap:7px;min-height:28px}.msg-avatar-fallback{width:25px;height:25px;flex:0 0 25px;display:grid;place-items:center;border-radius:50%;overflow:hidden;background:#252b20;border:1px solid #566247;font-size:13px}.msg-avatar-fallback.has-photo{background:transparent}.msg-avatar-image{display:block;width:100%;height:100%;object-fit:cover;border-radius:50%}.msg-head .who{margin:0;min-width:0}'+'.chat-mod-actions{display:flex;gap:6px;margin-top:6px}.chat-mod-actions button{font-size:11px;padding:4px 8px;border-radius:6px;border:1px solid #744;background:#321;color:#fff}.chat-mod-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px 12px;border-top:1px solid rgba(255,255,255,.08)}.chat-mod-toolbar[hidden]{display:none!important}.chat-mod-toolbar span{font-size:11px;color:#d8b35b;font-weight:bold}.chat-mod-toolbar button{background:#563f18;color:#fff;border:1px solid #9b7831;padding:9px 14px;border-radius:8px;min-height:38px} .msg-system{border:1px solid rgba(218,174,78,.42);background:linear-gradient(110deg,rgba(94,60,20,.35),rgba(28,25,15,.9));padding:9px 11px;border-radius:9px;margin:8px 0}.msg-system-title{color:#e8c56a!important;font-size:.68rem!important;letter-spacing:1.3px!important}.msg-system .body{color:#f3e7c7;font-weight:600}.chat-restriction-notice{white-space:normal;overflow-wrap:anywhere;padding:8px 12px;color:#ffb4a8;background:rgba(120,35,25,.22);border-top:1px solid rgba(255,130,100,.22);font-size:12px;line-height:1.5}.chat-restriction-notice[hidden]{display:none!important}';document.head.appendChild(style);
    async function modAction(payload){const token=await auth.currentUser.getIdToken(),response=await fetch('https://email.akar4dogukan.workers.dev/mod/chat-action',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Moderasyon işlemi başarısız.');return result;}
    try{
      const status=await modAction({action:'status'});
      isModerator=status.isModerator===true;
      if(typeof status.chatEnabled==='boolean')globalChatEnabled=status.chatEnabled;
      myMuteRecord=status.mute||null;
      myMuted=!!myMuteRecord&&(!Number(myMuteRecord.until)||Number(myMuteRecord.until)>Date.now());
      myBanned=status.banned===true;
    }catch(error){isModerator=false;console.warn('Moderatör durumu Worker üzerinden alınamadı:',error);}
    const toolbar=document.getElementById('chatModToolbar'),toggleButton=document.getElementById('chatModToggle');
    if(toolbar)toolbar.hidden=!isModerator;
    if(toggleButton)toggleButton.textContent=globalChatEnabled?'Sohbeti Kapat':'Sohbeti Aç';

    refreshComposer();
    const modToggle=document.getElementById('chatModToggle');
    if(modToggle&&!modToggle.dataset.bound){
      modToggle.dataset.bound='1';
      modToggle.addEventListener('click',async()=>{
        modToggle.disabled=true;
        try{const result=await modAction({action:'toggle',enabled:!globalChatEnabled});globalChatEnabled=!!result.chatEnabled;modToggle.textContent=globalChatEnabled?'Sohbeti Kapat':'Sohbeti Aç';}
        catch(error){alert(error.message);}
        finally{modToggle.disabled=false;}
      });
    }
    async function showPlayerProfile(uid,fallbackName){
      closePlayerPopup();
      const popup=document.createElement('div');popup.id='chatPlayerPopup';popup.className='chat-player-popup';
      const card=document.createElement('section');card.className='chat-player-card';
      const close=document.createElement('button');close.className='chat-player-close';close.type='button';close.textContent='×';close.onclick=closePlayerPopup;
      const loading=document.createElement('p');loading.textContent='Profil yükleniyor...';card.append(close,loading);popup.appendChild(card);
      popup.addEventListener('click',ev=>{if(ev.target===popup)closePlayerPopup();});document.body.appendChild(popup);
      try{
        const targetUid=String(uid||'').trim();
        let profile={},game={};
        if(targetUid){
          const paths=['profile/name','profile/avatarDataUrl','gameSave/money'];
          const results=await Promise.allSettled(paths.map(path=>get(ref(db,`users/${targetUid}/${path}`))));
          const values=results.map(result=>result.status==='fulfilled'?result.value.val():null);
          if(results.some(result=>result.status==='rejected')) console.warn('Oyuncu profilinin bazı alanları Firebase kuralları nedeniyle okunamadı.');
          profile={name:values[0]||'',avatarDataUrl:values[1]||''};
          game={money:values[2]||0};
        }
        loading.remove();
        const avatar=document.createElement('img');avatar.className='chat-player-avatar';avatar.alt='Profil fotoğrafı';avatar.src=profile.avatarDataUrl||'';if(!profile.avatarDataUrl)avatar.style.display='none';
        const name=document.createElement('h3');name.textContent=profile.name||fallbackName||'Oyuncu';
        const stats=document.createElement('div');stats.className='chat-player-stats';stats.textContent='Para: ₺'+Number(game.money||0).toLocaleString('tr-TR');
        card.append(avatar,name,stats);
        let targetIsMod=true;
        if(isModerator&&targetUid&&targetUid!==myUid&&targetUid!=='florod-admin'){
          try{targetIsMod=(await modAction({action:'target-status',uid:targetUid})).isModerator===true;}
          catch(error){console.warn('Hedef oyuncunun moderatör durumu doğrulanamadı:',error);}
        }
        if(isModerator&&targetUid&&targetUid!==myUid&&targetUid!=='florod-admin'&&!targetIsMod){
          const controls=document.createElement('div');controls.className='chat-player-mod-controls';
          try{const restriction=await modAction({action:'target-restrictions',uid:targetUid});if(restriction.muted){const unmute=document.createElement('button');unmute.type='button';unmute.textContent='Susturmayı Kaldır';unmute.onclick=async()=>{unmute.disabled=true;try{await modAction({action:'unmute',uid:targetUid});alert('Susturma kaldırıldı.');closePlayerPopup();}catch(err){alert(err.message);unmute.disabled=false;}};controls.appendChild(unmute);}if(restriction.banned){const unban=document.createElement('button');unban.type='button';unban.textContent='Banı Kaldır';unban.onclick=async()=>{unban.disabled=true;try{await modAction({action:'unban',uid:targetUid});alert('Ban kaldırıldı.');closePlayerPopup();}catch(err){alert(err.message);unban.disabled=false;}};controls.appendChild(unban);}}catch(error){console.warn('Kısıtlama durumu alınamadı:',error);}
          for(const action of ['mute','ban']){
            const button=document.createElement('button');button.type='button';button.className=action==='ban'?'danger':'';button.textContent=action==='mute'?'Sustur':'Banla';
            button.addEventListener('click',()=>{
              card.querySelector('.chat-mod-form')?.remove();const form=document.createElement('form');form.className='chat-mod-form';
              const title=document.createElement('b');title.textContent=action==='mute'?'Susturma sebebi ve süresi':'Ban sebebi ve süresi';
              const reason=document.createElement('input');reason.required=true;reason.maxLength=300;reason.placeholder='Sebep';
              const duration=document.createElement('input');duration.required=true;duration.placeholder='Süre: 2g 3s 6d';duration.autocomplete='off';
              const submit=document.createElement('button');submit.type='submit';submit.textContent=action==='mute'?'Susturmayı uygula':'Banı uygula';
              form.append(title,reason,duration,submit);
              form.addEventListener('submit',async ev=>{ev.preventDefault();const durationMs=parseModerationDuration(duration.value);if(!durationMs){alert('Süreyi örneğin 2g 3s 6d şeklinde gir.');return;}submit.disabled=true;try{await modAction({action,uid:targetUid,reason:reason.value.trim(),durationMs});alert((action==='mute'?'Susturma':'Ban')+' uygulandı.');closePlayerPopup();}catch(err){alert(err.message);submit.disabled=false;}});
              card.appendChild(form);reason.focus();
            });
            controls.appendChild(button);
          }
          card.appendChild(controls);
        }
      }catch(err){loading.textContent=err.message||'Profil yüklenemedi.';console.warn('Profil yüklenemedi',err);}
    }
    chatMessages.addEventListener('click',event=>{const who=event.target.closest('.chat-profile-link');if(who)showPlayerProfile(who.dataset.profileUid||who.dataset.uid||'',who.dataset.profileName||who.textContent);});
    chatMessages.addEventListener('keydown',event=>{if((event.key==='Enter'||event.key===' ')&&event.target.matches('.chat-profile-link')){event.preventDefault();event.target.click();}});
    const popupStyle=document.createElement('style');popupStyle.textContent=`.chat-profile-link{cursor:pointer;text-decoration:underline;text-decoration-color:#8a8f7a;text-underline-offset:2px}.chat-profile-link:hover{color:#e8c56a}.chat-player-popup{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.78);display:grid;place-items:center;padding:16px}.chat-player-card{position:relative;width:min(100%,360px);max-height:85dvh;overflow:auto;background:#121610;border:1px solid #48513c;border-radius:14px;padding:22px;color:#e6e8df;text-align:center;box-shadow:0 20px 70px #000}.chat-player-close{position:absolute;right:10px;top:8px;background:none;border:0;color:#ddd;font-size:28px}.chat-player-avatar{width:92px;height:92px;object-fit:cover;border-radius:50%;border:2px solid #8bc34a;margin:8px auto 12px}.chat-player-card h3{font-size:1.15rem;margin:6px}.chat-player-stats{font-size:.8rem;color:#d6c8a0;margin:12px 0}.chat-player-mod-controls{display:flex;gap:8px;margin-top:16px}.chat-player-mod-controls button,.chat-mod-form button{flex:1;padding:10px;border:1px solid #65734f;border-radius:8px;background:#314427;color:#fff}.chat-player-mod-controls .danger{background:#582525;border-color:#a44}.chat-mod-form{display:grid;gap:9px;margin-top:14px;text-align:left}.chat-mod-form input{width:100%;padding:12px;border-radius:7px;border:1px solid #49513f;background:#080b07;color:#fff;font-size:16px}.chat-mod-form b{font-size:.85rem}`;document.head.appendChild(popupStyle);

    onValue(ref(db, 'settings/chatEnabled'), snap => {
      const enabled = !snap.exists() || snap.val() !== false;globalChatEnabled=enabled;refreshComposer();const toggle=document.getElementById('chatModToggle');if(toggle)toggle.textContent=enabled?'Sohbeti Kapat':'Sohbeti Aç';
      chatStatus.textContent = enabled ? 'Bağlı' : 'Sohbet kapalı';
      chatStatus.classList.toggle('off', !enabled);
    });
    chatStatus.textContent = 'Bağlı';
    chatStatus.classList.remove('off');
    const chatRef = query(ref(db, 'chat'), limitToLast(50));
    onChildAdded(chatRef, (snap) => {
      const msg = snap.val();
      if (!msg) return;
      // Kimlik uid ile doğrulanır; isim herkesçe taklit edilebilir.
      addMessage(msg, msg.uid ? msg.uid === myUid : msg.name === myName, snap.key);
    });
    onChildRemoved(chatRef, snap => {
      const removed = chatMessages.querySelector(`[data-message-id="${snap.key}"]`);
      if (removed) removed.remove();
      if (!chatMessages.querySelector('.msg')) {
        const empty = document.createElement('div'); empty.className = 'chat-empty'; empty.textContent = 'Henüz mesaj yok. İlk konuşan sen ol.'; chatMessages.appendChild(empty);
      }
    });
    setTimeout(() => { firstLoad = false; }, 1500);
    chatForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = chatInput.value.trim();
      if (!text) return;
      if (!myName) { alert('Oyuncu adın bulunamadı. Sayfayı yenile.'); return; }
      chatSend.disabled = true;
      try {const latest=await get(ref(db,`users/${myUid}/profile`));myName=latest.val()?.name||myName;const token=await auth.currentUser.getIdToken(),response=await fetch('https://email.akar4dogukan.workers.dev/chat/send',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({text:text.slice(0,200)})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Mesaj gönderilemedi.');if(chatInput.value.trim()===text)chatInput.value='';}catch(err){alert('Mesaj gönderilemedi: '+err.message);}finally{refreshComposer();chatInput.focus();}
    });
  } catch (err) {
    chatStatus.textContent = 'Hata';
    chatStatus.classList.add('off');
    console.error(err);
  }
}
