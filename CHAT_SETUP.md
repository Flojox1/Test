# FloRod sohbet kurulumu

Sohbet arayüzü ve Firebase istemcisi projede hazırdır. Bu adımları bir kez tamamla.

## 1. Firebase projesi oluştur
1. [Firebase Console](https://console.firebase.google.com/) adresini aç ve yeni proje oluştur.
2. Projeye Web uygulaması ekle (</> simgesi).
3. Firebase'in verdiği web yapılandırmasındaki apiKey, authDomain, databaseURL, projectId, storageBucket, messagingSenderId ve appId değerlerini hazır tut.

## 2. Realtime Database oluştur
1. Firebase Console → Build → Realtime Database → Create Database.
2. Veritabanını oluştur.
3. Veritabanı URL'sini kopyala. Örnek biçim: https://proje-adi-default-rtdb.firebaseio.com (bölgeye göre farklı olabilir).

## 3. Anonim girişi etkinleştir
Firebase Console → Build → Authentication → Get started → Sign-in method → Anonymous → Enable → Save.
Kod, mesaj göndermeden önce Firebase Anonymous Authentication ile oturum açar.

## 4. Realtime Database güvenlik kuralları
Realtime Database → Rules bölümüne aşağıdaki kuralları yapıştırıp Publish'e bas:

```json
{
  "rules": {
    "chat": {
      ".read": "auth != null && auth.token.email_verified == true",
      ".write": false
    }
  }
}
```

> **Önemli:** Mesajlar yalnızca Cloudflare Worker (`/chat/send`) üzerinden yazılır. Worker servis hesabıyla yazdığı için kuralları atlar; istemcilerin `chat` düğümüne **doğrudan yazması kapalı** olmalıdır. Aksi halde herkes Worker'daki susturma/ban kontrolünü atlayıp sahte `isMod` / `system` (⚖️ MODERASYON) mesajları ya da başkasının `uid`'iyle mesaj yazabilir. Bu kuralı Firebase Console → Realtime Database → Rules bölümünden yayınla. (Diğer düğümlerin — `users`, `settings`, `presence` vb. — kuralları kendi projene özeldir; bu örnek yalnızca `chat` içindir ve tüm kural dosyanın yerine geçmez.)

Bu kurallar doğrulanmış kullanıcıların sohbeti okumasına izin verir, istemciden yazmayı engeller. Herkese açık test kurallarını (read/write true) kullanma.

## 5. Web yapılandırmasını GitHub'a ekle
GitHub'da js/config.js dosyasını aç. Firebase Console'daki web config değerlerini aynı isimli alanlara yapıştır. databaseURL alanı Realtime Database URL'si olmalı. Commit changes ile kaydet.

## 6. Test et
Siteyi yenile. Sohbet panelinde durum "Bağlı" görünmeli. İki farklı tarayıcı/cihazdan açıp farklı adlarla mesaj göndererek gerçek zamanlı çalıştığını test et.

## Güvenlik notları
- Firebase Web API anahtarı istemci tarafında bulunur; tek başına veritabanı erişim izni vermez. Güvenliği Authentication ve Realtime Database Rules sağlar.
- Sohbet mesajları Cloudflare Worker üzerinden yazılır; doğrulanmış hesap, ban, susturma ve moderatör kontrolleri sunucuda uygulanır. Herkese açık yayında Firebase App Check ve ek hız sınırı da önerilir.
- Sohbet istemcisi Firebase SDK'sını CDN üzerinden yükler; npm kurulumu gerekmez.
