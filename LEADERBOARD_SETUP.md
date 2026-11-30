# Liderlik tablosu ve herkese açık profil Firebase kuralları

Yeni istemci sürümü liderlik tablosunda yalnızca en yüksek 100 oyuncuyu sorgular. Sorgunun Firebase tarafında indeksli çalışması için mevcut `publicLeaderboard` kuralına `.indexOn` eklenmelidir. Ayrıca sohbet oyuncu kartlarının avatarları artık ayrı `publicProfiles` düğümünden okunur.

Realtime Database Rules içinde mevcut `publicLeaderboard` tanımını aşağıdaki yapıya göre güncelleyin (mevcut doğrulama koşullarınızı koruyabilirsiniz):

```json
"publicLeaderboard": {
  ".read": "auth != null && auth.token.email_verified == true && !root.child('banned').child(auth.uid).exists()",
  ".indexOn": ["money"]
},
"publicProfiles": {
  ".read": "auth != null && auth.token.email_verified == true && !root.child('banned').child(auth.uid).exists()",
  "$uid": {
    ".write": "auth != null && auth.token.email_verified == true && auth.uid == $uid && !root.child('banned').child(auth.uid).exists()",
    ".validate": "newData.hasChildren(['uid', 'name', 'updatedAt']) && newData.child('uid').val() == $uid && newData.child('name').isString() && newData.child('updatedAt').isNumber() && (!newData.child('avatarDataUrl').exists() || newData.child('avatarDataUrl').isString())"
  }
}
```

Önemli:
- `publicLeaderboard` artık avatar/base64 resmi içermez; sadece UID, ad, para ve güncelleme zamanı tutulur. Bu düğüme yazmayı Cloudflare Worker servis hesabı yapar; istemci yazma kuralı eklemeyin.
- `playerMoney` yalnızca Worker tarafından kullanılan küçük bakiye indeksidir. Firebase servis hesabı bu indeksi günceller; istemciye `playerMoney` yazma izni vermeyin.
- Worker her dakika `playerMoney` indeksini okuyup değişen kayıtları `publicLeaderboard` içine yansıtır. Mevcut oyuncular ilk çalışmada tek seferlik olarak indekslenir.
- `publicProfiles` yalnızca sohbet profil kartının ad/avatar bilgilerini taşır.
- Oyuncu sayısı, `publicLeaderboard.json?shallow=true` isteğiyle yalnızca anahtarlar sayılarak bulunur; tüm kayıt gövdeleri indirilmez.
- Kuralları Firebase Console → Realtime Database → Rules bölümünde mevcut diğer kuralları silmeden birleştirip Publish edin.
