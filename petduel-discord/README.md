# PetDuel — tamamen Discord'da Adopt Me botu

Siteye hiç bağlı değil. Coinflip, Jackpot, Çekiliş, Deposit/Withdraw ve cüzdan — hepsi Discord'da, butonlu panellerle. Veriler Railway volume'de (`/app/data/petduel.json`). Kartlar animasyonlu.

## Kurulum
1. Discord Developer Portal → bota **Message Content** + **Server Members** intent aç, sunucuya **Administrator** ver, rolünü en üste taşı.
2. Env: `DISCORD_TOKEN`, `BOT_SECRET` (oyun içi bot ile aynı olacak gizli anahtar), opsiyonel `GUILD_ID`. `PORT` Railway tarafından verilir.
3. Sunucuda `!setup` yaz → bot bütün kanalları (coinflip, jackpot, giveaways, deposit-withdraw, wins, logs) ve izinlerini kurar, panelleri atar.

## Oyuncu kullanımı (hepsi buton)
- **📥 Deposit:** Roblox adını gir → oyun içi botuna trade at → petlerin otomatik envantere düşer.
- **📤 Withdraw:** petleri seç → bota trade at → bot petleri verir.
- **🎒 My Wallet:** envanterini resimli gösterir.
- **🪙 Coinflip:** petleri seç, taraf seç, biri katılınca animasyonlu flip, kazanan potu alır.
- **💣 Jackpot:** petleri at, 2 kişi olunca geri sayım, animasyonlu çark, kazanan hepsini alır.
- **🎁 Çekiliş:** yetkili petlerini koyar, oyuncular Join'e basar, süre bitince animasyonlu kazanan.

## Oyun içi bot (Lua) API'si
Botun kendi HTTP API'si var (`PORT` üzerinden, Railway domaini). `x-bot-secret` = `BOT_SECRET`.
- `GET /api/bot/verify-player/:robloxUsername` → `{allowed, mode, sessionId?, items?}`
- `POST /api/bot/confirm-deposit` `{tradeId, robloxUsername, items:[{name,neon,mega,fly,ride}]}`
- `POST /api/bot/confirm-withdraw` `{sessionId, robloxUsername, items?}`
Lua botundaki `API_URL`'i Railway domaini yap, `x-bot-secret`'i `BOT_SECRET` yap.

## Yetkili komutları (prefix `!`)
- `!setup` · `!panel coinflip|jackpot|giveaways|deposit`
- `!addpet "Shadow Dragon" 390000 neon fr` (katalog + değer; eşleşme buna göre)
- `!give @kişi "Shadow Dragon"` · `!help`

## Notlar
- Deposit eşleşmesi **katalogdaki** pet adına + neon/mega + fly/ride göre yapılır. Katalogda olmayan pet eklenmez. `!addpet` ile katalogu doldur.
- Resimler `amvgg.com/items/<ad>.webp`'ten çekilir; gelmezse kart yine çalışır.
- Oyun parası/pet değerleri eğlence içindir; gerçek para taahhüdü yok.
