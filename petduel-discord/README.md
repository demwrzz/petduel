# URL Checker — Discord botu

Tek işi var: bir URL'nin **boşta mı (bulunamıyor/erişilemiyor)** yoksa **dolu/aktif mi** olduğunu söyler.

## Kullanım
`.kontrol <url>` (ya da `!kontrol`, `check`, `url`)

Örnek: `.kontrol example.com`

Bot tek bir istek atar ve şunu döner:
- 🟢 **FREE** — site bulunamadı (404) ya da adrese hiç ulaşılamadı (boşta/kayıtlı değil gibi).
- 🔴 **TAKEN** — adres cevap veriyor (dolu/aktif). HTTP durumu, yönlendirme ve yanıt süresi de yazar.

## Kurulum
- Env: `DISCORD_TOKEN` (ve istersen `GUILD_ID`). `PORT` platform tarafından verilir.
- Discord Developer Portal → **Message Content Intent** açık olmalı (prefix komutunu okuması için).
- `npm install && npm start`.

## Not
Bot sadece **komut üzerine tek bir kontrol** yapar — otomatik tarama / kapma (sniper) yoktur.
