# BAXDEV RBX — siap deploy Cloudflare Pages

## 1. Firebase (sekali, WAJIB sebelum dipakai)
1. console.firebase.google.com → project **baxdev-rbx** → Realtime Database → **Rules** → paste isi `database.rules.json` → **Publish**.
   (Rules ini sudah ditambah node `credits` dan pesanan tipe credit. Tanpa ini upload dan tool ditolak `credit_unavailable`.)
2. Authentication → Sign-in method: aktifkan **Google** dan **Email/Password**. Akun owner: `baxdev@owner.id` (buat di tab Users).
3. Authentication → Settings → **Authorized domains**: tambahkan `NAMA-PROJECT.pages.dev` (dan domain custom).

## 2. Deploy ke Cloudflare Pages
Dashboard → Workers & Pages → **Create → Pages → Upload assets** → drag zip ini (atau isi foldernya).
`_worker.js` sudah berisi semua API (mode advanced), jadi tidak perlu build dan tidak perlu `wrangler.toml`.
Atau CLI: `npx wrangler pages deploy . --project-name baxdev`

## 3. Cek
- Buka situs → login Google → Pengaturan → isi Roblox API Key + User ID → Cek Koneksi.
- /owner → login → tab pesanan → **Aktifkan** pesanan credit menambah `credits/<robloxId>/granted`.

## Catatan
- Server memeriksa credit: upload audio butuh saldo ≥ 1; tool dan publish hasil tool butuh pernah punya credit. Owner bebas.
- `used` di Firebase hanya bisa naik (anti-curang), jadi refund credit otomatis saat tool gagal dimuat tidak tersimpan di server.
- Audio yang masih diproses Roblox saat tab ditutup diselesaikan server sampai ±30 detik, lalu ditulis ke Firebase `library/<uid>`.
  Setelah itu tab harus dibuka lagi untuk menarik hasilnya (tidak ada antrean permanen di Cloudflare tanpa Queue/Durable Object).
- Convert YouTube memakai API publik; backend sendiri (yt-backend/yt-worker) tidak ikut zip. Isi env `YT_BACKEND_URL` + `YT_BACKEND_SECRET` bila mau.

## Update: SkyBox 360 + login Roblox pakai username
- SkyBox 360 aktif lagi (menu, drawer, popup). Biaya 1 credit per sesi. Upscale dan publish 6 sisi dicek server lewat credit.
- Pengaturan → Roblox: kolom boleh diisi **Username** atau **User ID**. Username diubah jadi User ID lewat `/api/roblox-resolve` saat tombol Simpan ditekan.

## Update: Bot Telegram (menu /owner > Bot Telegram)
1. Buat bot lewat @BotFather (/newbot), salin token. Buka /owner, menu **Bot Telegram**, tempel token, **Simpan dan cek token**, lalu **Mulai bot**.
2. Atur limit musik/mesh per hari, jeda, ukuran file, dan ID Telegram kamu (tanpa limit) di kartu pengaturan.
3. Pengguna: `/roblox ID_atau_username API_KEY` dulu, lalu kirim audio (musik) atau gambar (jadi mesh, diunggah sebagai Model GLB). Pesan /roblox otomatis dihapus dari chat.
- Semua jalan di browser owner (long polling Telegram + localStorage). Bot hanya hidup selama tab /owner terbuka dan owner login. Satu tab saja.
- Upload tetap lewat `/api/roblox-upload` situs ini (Roblox menolak panggilan langsung dari browser). Fungsi itu dipatch: request dengan header `X-BX-Bot` + token owner melewati gerbang credit. **Deploy ulang seluruh folder** (termasuk `_worker.js`) agar patch aktif.
- Token bot, API key pengguna, dan limit hanya tersimpan di localStorage browser owner.

## Update: Sinkron Firebase untuk bot Telegram
- Publish ulang `database.rules.json` di Firebase (Realtime Database > Rules). Rules baru menambah node `botstate` yang hanya bisa dibaca dan ditulis akun owner.
- Di /owner > Bot Telegram ada kartu **Sinkron Firebase**: token bot, pengaturan, limit, bonus limit, dan data pengguna disimpan ke `botstate` dan dimuat otomatis saat owner login di perangkat lain.
- API key Roblox pengguna tidak disimpan di Firebase. Di perangkat baru pengguna perlu mengirim `/roblox` lagi.
- Jalankan bot di satu perangkat saja. Tombol "Muat dari Firebase" dan "Kirim ke Firebase" untuk sinkron manual.
