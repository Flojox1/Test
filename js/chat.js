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

let chatOpen = false, unread = 0, myUid = '', isModerator = false, globalChatEnabled = true;
export function isChatOpen(){return chatOpen;}
export function closeChat(){if(!chatOpen)return false;chatOpen=false;chatPanel.classList.remove('open');refreshBadge();return true;}
let myName = '';
let firstLoad = true;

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

function addMessage(msg, isSelf, messageId) {
  const empty = chatMessages.querySelector('.chat-empty');
  if (empty) empty.remove();
  const div = document.createElement('div');
  div.className = 'msg' + (isSelf ? ' self' : '');
  if (messageId) div.dataset.messageId = messageId;
  div.dataset.userUid = msg.uid || '';
  div.dataset.userName = msg.name || 'Oyuncu';
  const who = document.createElement('span');
  who.className = 'who';
  who.textContent = (msg.isMod ? '[MOD] ' : '') + (isSelf ? 'Sen' : (msg.name || 'Anonim'));
  const body = document.createElement('div');
  body.className = 'body';
  body.textContent = msg.text || '';
  const time = document.createElement('span');
  time.className = 'time';
  const d = new Date(msg.ts || Date.now());
  time.textContent = d.getHours().toString().padStart(2,'0') + ':' + d.getMinutes().toString().padStart(2,'0');
  div.appendChild(who); div.appendChild(body); div.appendChild(time);
  if(isModerator&&msg.uid&&msg.uid!==myUid&&msg.uid!=='florod-admin'){const controls=document.createElement('div');controls.className='chat-mod-actions';[['mute','Sustur'],['ban','Banla']].forEach(([action,label])=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.modAction=action;button.dataset.modUid=msg.uid;button.dataset.modName=msg.name||'Oyuncu';controls.appendChild(button);});div.appendChild(controls);}
  chatMessages.appendChild(div);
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
    const profile = await get(ref(db, `users/${auth.currentUser.uid}/profile`));
    myUid=auth.currentUser.uid;myName=profile.val()?.name||'Oyuncu';
    const moderatorRef=ref(db,`moderators/${myUid}`);
    onValue(moderatorRef,snap=>{
      isModerator=myUid==='florod-admin'||snap.val()===true;
      if(isModerator&&!document.getElementById('chatModToolbar')){
        const bar=document.createElement('div');bar.id='chatModToolbar';bar.style.cssText='display:flex;gap:8px;padding:8px;align-items:center;flex-wrap:wrap';
        const label=document.createElement('span');label.textContent='MODERATÖR';label.style.cssText='font-size:11px;color:#d8b35b;font-weight:bold';
        const toggle=document.createElement('button');toggle.type='button';toggle.id='chatModToggle';toggle.textContent='Sohbeti kapat';toggle.style.cssText='padding:7px 10px;border-radius:7px';
        toggle.addEventListener('click',async()=>{try{await modAction({action:'toggle',enabled:!globalChatEnabled});}catch(err){alert(err.message);}});
        bar.append(label,toggle);chatPanel.prepend(bar);
      }else if(!isModerator)document.getElementById('chatModToolbar')?.remove();
      chatMessages.querySelectorAll('.msg').forEach(node=>{
        node.querySelector('.chat-mod-actions')?.remove();
        const uid=node.dataset.userUid;if(!isModerator||!uid||uid===myUid||uid==='florod-admin')return;
        const controls=document.createElement('div');controls.className='chat-mod-actions';
        [['mute','Sustur'],['ban','Banla']].forEach(([action,label])=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.dataset.modAction=action;button.dataset.modUid=uid;button.dataset.modName=node.dataset.userName||'Oyuncu';controls.appendChild(button);});
        node.appendChild(controls);
      });
    });
    onValue(ref(db,`muted/${myUid}`),snap=>{const muted=snap.val()===true;chatInput.disabled=!globalChatEnabled||muted;chatSend.disabled=!globalChatEnabled||muted;chatInput.placeholder=muted?'Sohbette susturuldun':globalChatEnabled?'Mesaj yaz...':'Sohbet yönetici tarafından kapatıldı';});
    const style=document.createElement('style');style.textContent='.chat-mod-actions{display:flex;gap:6px;margin-top:6px}.chat-mod-actions button{font-size:11px;padding:4px 8px;border-radius:6px;border:1px solid #744;background:#321;color:#fff}#chatModToolbar button{background:#563f18;color:#fff;border:1px solid #9b7831}';document.head.appendChild(style);
    async function modAction(payload){const token=await auth.currentUser.getIdToken(),response=await fetch('https://email.akar4dogukan.workers.dev/mod/chat-action',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Moderasyon işlemi başarısız.');return result;}
    chatMessages.addEventListener('click',async event=>{const button=event.target.closest('[data-mod-action]');if(!button)return;const action=button.dataset.modAction,uid=button.dataset.modUid,name=button.dataset.modName;if(!confirm(name+(action==='mute'?' susturulsun mu?':' banlansın mı?')))return;button.disabled=true;try{await modAction({action,uid});button.textContent=action==='mute'?'Susturuldu':'Banlandı';}catch(err){button.disabled=false;alert(err.message);}});

    onValue(ref(db, 'settings/chatEnabled'), snap => {
      const enabled = !snap.exists() || snap.val() !== false;globalChatEnabled=enabled;const muted=chatInput.placeholder==='Sohbette susturuldun';chatInput.disabled=!enabled||muted;chatSend.disabled=!enabled||muted;chatInput.placeholder=muted?'Sohbette susturuldun':enabled?'Mesaj yaz...':'Sohbet yönetici tarafından kapatıldı';const toggle=document.getElementById('chatModToggle');if(toggle)toggle.textContent=enabled?'Sohbeti kapat':'Sohbeti aç';
      chatStatus.textContent = enabled ? 'Bağlı' : 'Sohbet kapalı';
      chatStatus.classList.toggle('off', !enabled);
    });
    chatStatus.textContent = 'Bağlı';
    chatStatus.classList.remove('off');
    chatInput.disabled = false;
    chatSend.disabled = false;
    const chatRef = query(ref(db, 'chat'), limitToLast(50));
    onChildAdded(chatRef, (snap) => {
      const msg = snap.val();
      if (!msg) return;
      addMessage(msg, msg.name === myName, snap.key);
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
      chatInput.value = '';
      try {const token=await auth.currentUser.getIdToken(),response=await fetch('https://email.akar4dogukan.workers.dev/chat/send',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name:myName,text:text.slice(0,200)})});const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||'Mesaj gönderilemedi.');}catch(err){alert('Mesaj gönderilemedi: '+err.message);}
    });
  } catch (err) {
    chatStatus.textContent = 'Hata';
    chatStatus.classList.add('off');
    console.error(err);
  }
}
