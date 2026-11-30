import { requireVerifiedUser, changeAccountPassword } from './auth.js';
import { init, closeModal, handleGameBack } from './game.js';
import { isChatOpen, closeChat } from './chat.js';
import { initEmpireBusiness, handleShelterBack } from './empire-business.js';
import { getFirebaseApp, getFirebaseAuth } from './firebase.js';

function choosePlayerName() {
  const back = document.getElementById('nameSetupBack');
  const form = document.getElementById('nameSetupForm');
  const input = document.getElementById('playerNameInput');
  const error = document.getElementById('nameSetupError');
  const submit = document.getElementById('nameSetupSubmit');

  back.classList.add('open');
  back.setAttribute('aria-hidden', 'false');
  input.focus();

  return new Promise(resolve => {
    const onSubmit = event => {
      event.preventDefault();
      const name = input.value.trim().replace(/\s+/g, ' ');
      if (name.length < 2 || name.length > 20) {
        error.textContent = 'Kullanıcı adı 2-20 karakter arasında olmalı.';
        return;
      }
      form.removeEventListener('submit', onSubmit);
      submit.disabled = true;
      resolve(name);
    };
    form.addEventListener('submit', onSubmit);
  });
}

try {
  const user = await requireVerifiedUser();
  if (!user) {
    window.location.replace('index.html');
  } else {
    const app = await getFirebaseApp();
    const { getDatabase, ref, get, set, update } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js');
    const db = getDatabase(app);
    const profileRef = ref(db, `users/${user.uid}/profile`);
    const profileSnap = await get(profileRef);
    let profile = profileSnap.exists() ? profileSnap.val() : {};

    if (!profile?.name || typeof profile.name !== 'string' || !profile.name.trim()) {
      const playerName = await choosePlayerName();
      await update(profileRef, { name: playerName, createdAt: profile.createdAt || Date.now() });
      profile = { ...profile, name: playerName };
      const setupBack = document.getElementById('nameSetupBack');
      setupBack.classList.remove('open');
      setupBack.setAttribute('aria-hidden', 'true');
    }

    const publicProfileRef=ref(db, `publicProfiles/${user.uid}`);
    const publishPublicProfile=async value=>{const publicProfile={uid:user.uid,name:String(value.name||'Oyuncu').trim(),updatedAt:Date.now()};if(value.avatarDataUrl)publicProfile.avatarDataUrl=value.avatarDataUrl;await set(publicProfileRef,publicProfile);};
    await publishPublicProfile(profile);
    const profileNameEl=document.getElementById('profileName'),profileEditForm=document.getElementById('profileEditForm'),editPlayerName=document.getElementById('editPlayerName'),avatarFile=document.getElementById('profileAvatarFile'),avatarImage=document.getElementById('profileAvatarImage'),avatarFallback=document.getElementById('profileAvatarFallback'),profileEditStatus=document.getElementById('profileEditStatus');
    let pendingAvatarData=null;
    const renderAvatar=value=>{if(value){avatarImage.src=value;avatarImage.hidden=false;avatarFallback.hidden=true;}else{avatarImage.removeAttribute('src');avatarImage.hidden=true;avatarFallback.hidden=false;}};
    const profileTrigger=document.getElementById('profileOpen');
    const renderTriggerAvatar=value=>{if(value){const img=document.createElement('img');img.src=value;img.alt='';img.className='profile-trigger-image';profileTrigger.replaceChildren(img);profileTrigger.classList.add('has-photo');}else{profileTrigger.textContent='👤';profileTrigger.classList.remove('has-photo');}};
    profileNameEl.textContent=profile.name.trim();editPlayerName.value=profile.name.trim();renderAvatar(profile.avatarDataUrl||'');renderTriggerAvatar(profile.avatarDataUrl||'');
    document.getElementById('profileEmail').textContent = user.email || 'E-posta bulunamadı';
    const resizeAvatar=async file=>{
      if(!file||!file.type.startsWith('image/'))throw new Error('Lütfen bir görsel dosyası seç.');
      const objectUrl=URL.createObjectURL(file);
      try{const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('Fotoğraf açılamadı.'));image.src=objectUrl;});
        const size=256,scale=Math.max(size/image.naturalWidth,size/image.naturalHeight),width=image.naturalWidth*scale,height=image.naturalHeight*scale,canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;
        canvas.getContext('2d').drawImage(image,(size-width)/2,(size-height)/2,width,height);
        let result=canvas.toDataURL('image/jpeg',.82);if(result.length>180000)result=canvas.toDataURL('image/jpeg',.62);if(result.length>240000)throw new Error('Fotoğraf çok büyük. Daha küçük bir görsel seç.');return result;
      }finally{URL.revokeObjectURL(objectUrl);}
    };
    avatarFile.addEventListener('change',async()=>{profileEditStatus.textContent='';profileEditStatus.classList.remove('error');pendingAvatarData=null;const file=avatarFile.files?.[0];if(!file)return;try{pendingAvatarData=await resizeAvatar(file);renderAvatar(pendingAvatarData);}catch(error){profileEditStatus.textContent=error.message;profileEditStatus.classList.add('error');avatarFile.value='';}});
    profileEditForm.addEventListener('submit',async event=>{
      event.preventDefault();const name=editPlayerName.value.trim().replace(/\s+/g,' ');
      if(name.length<2||name.length>20){profileEditStatus.textContent='Oyuncu adı 2-20 karakter arasında olmalı.';profileEditStatus.classList.add('error');return;}
      const button=profileEditForm.querySelector('button[type=submit]');button.disabled=true;profileEditStatus.classList.remove('error');profileEditStatus.textContent='Kaydediliyor...';
      try{const changes={name};if(pendingAvatarData)changes.avatarDataUrl=pendingAvatarData;const nextProfile={...profile,...changes};await Promise.all([update(profileRef,changes),publishPublicProfile(nextProfile)]);profile=nextProfile;profileNameEl.textContent=name;renderAvatar(profile.avatarDataUrl||'');renderTriggerAvatar(profile.avatarDataUrl||'');pendingAvatarData=null;avatarFile.value='';profileEditStatus.textContent='Profilin güncellendi.';window.dispatchEvent(new CustomEvent('florod-profile-updated',{detail:{name,avatarDataUrl:profile.avatarDataUrl||''}}));}
      catch(error){profileEditStatus.textContent=error.message||'Profil kaydedilemedi.';profileEditStatus.classList.add('error');}finally{button.disabled=false;}
    });

    const profileBack = document.getElementById('profileBack');
    const closeProfile = () => {
      profileBack.classList.remove('open');
      profileBack.setAttribute('aria-hidden', 'true');
    };
    document.getElementById('profileOpen').addEventListener('click', () => {
      profileBack.classList.add('open');
      profileBack.setAttribute('aria-hidden', 'false');
    });
    document.getElementById('profileClose').addEventListener('click', closeProfile);

    const passwordForm = document.getElementById('changePasswordForm');
    passwordForm.addEventListener('submit', async event => {
      event.preventDefault();
      const currentPassword = document.getElementById('currentAccountPassword').value;
      const newPassword = document.getElementById('newAccountPassword').value;
      const confirmPassword = document.getElementById('confirmAccountPassword').value;
      const status = document.getElementById('changePasswordStatus');
      const button = document.getElementById('changePasswordSubmit');
      status.textContent = '';
      status.classList.remove('error');
      if (newPassword.length < 6) {
        status.textContent = 'Yeni şifre en az 6 karakter olmalı.';
        status.classList.add('error');
        return;
      }
      if (newPassword !== confirmPassword) {
        status.textContent = 'Yeni şifreler eşleşmiyor.';
        status.classList.add('error');
        return;
      }
      if (currentPassword === newPassword) {
        status.textContent = 'Yeni şifren mevcut şifrenle aynı olamaz.';
        status.classList.add('error');
        return;
      }
      button.disabled = true;
      button.textContent = 'GÜNCELLENİYOR...';
      try {
        await changeAccountPassword(currentPassword, newPassword);
        passwordForm.reset();
        status.textContent = 'Şifren başarıyla güncellendi.';
      } catch (error) {
        const messages = {
          'auth/wrong-password': 'Mevcut şifren hatalı.',
          'auth/invalid-credential': 'Mevcut şifren hatalı.',
          'auth/weak-password': 'Yeni şifre yeterince güçlü değil.',
          'auth/requires-recent-login': 'Güvenlik nedeniyle çıkış yapıp tekrar giriş yapmalısın.'
        };
        status.textContent = messages[error.code] || error.message || 'Şifre güncellenemedi.';
        status.classList.add('error');
      } finally {
        button.disabled = false;
        button.textContent = 'ŞİFREYİ GÜNCELLE';
      }
    });
    document.getElementById('playerLogout').addEventListener('click', async () => { if (!confirm('Hesabından çıkış yapmak istiyor musun?')) return; const auth = await getFirebaseAuth(); const { signOut } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js'); await signOut(auth); window.location.replace('index.html'); });
    profileBack.addEventListener('click', event => {
      if (event.target === profileBack) closeProfile();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeProfile();
    });

    await init(user.uid);
    initEmpireBusiness();
    history.replaceState({floRodApp:true,level:0},'',location.href); history.pushState({floRodApp:true,level:1},'',location.href);
    window.addEventListener('popstate',event=>{event.preventDefault();const p=document.getElementById('profileBack');if(isChatOpen())closeChat();else if(p?.classList.contains('open')){p.classList.remove('open');p.setAttribute('aria-hidden','true');}else if(document.getElementById('modalBack')?.classList.contains('on'))closeModal();else if(!handleShelterBack())handleGameBack();history.pushState({floRodApp:true,level:1},'',location.href);});
  }
} catch (error) {
  console.error('Oyun başlatılamadı:', error);
  document.body.innerHTML = `
    <main style="max-width:600px;margin:12vh auto;padding:24px;color:#f5f0df;font-family:Arial,sans-serif;background:#171b14;border:1px solid #586044;border-radius:14px">
      <h2>Oyun açılamadı</h2>
      <p>Hesabın açık, ancak profil veya oyun kaydı yüklenirken bir hata oluştu.</p>
      <pre style="white-space:pre-wrap;overflow-wrap:anywhere;color:#ffd28a">${String(error?.message || error)}</pre>
      <button onclick="location.reload()" style="padding:12px 18px;border:0;border-radius:8px">Tekrar dene</button>
      <p style="font-size:13px;color:#aaa">Mevcut bulut kaydına dokunulmadı.</p>
    </main>`;
}
