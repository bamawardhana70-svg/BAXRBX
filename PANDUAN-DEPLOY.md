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

## Update: Bot hanya YouTube + Obfuscation + foto di setiap pesan
- Bot Telegram sekarang hanya menerima **link YouTube** (TikTok dihapus), tanpa kirim file audio, dan **menu mesh dihapus**. Menu baru: **Obfuscation Lua** (`/obfus`, kirim kode sebagai teks atau file `.lua` / `.txt`, hasil dikirim balik sebagai file `.lua`; mesin sama dengan tool Obfus di web).
- Limit baru `Limit obfuscation per hari` di /owner > Bot Telegram. Limit mesh lama diabaikan. Bonus limit per pengguna: musik dan obfuscation.
- **Foto bot**: /owner > Bot Telegram > Foto bot. Unggah gambar (dikirim sekali ke chat Telegram pertama di kolom "ID Telegram tanpa limit" untuk mendapat file_id, jadi kirim /start ke bot dari akun itu dulu) atau tempel link https. Foto ikut di setiap pesan bot. Teks di atas 1024 karakter dikirim sebagai foto lalu teks. Kalau Telegram menolak fotonya, bot otomatis kirim tanpa foto dan menulis log.
- **Fix "Gagal mengunduh file dari Telegram"**: unduhan file Telegram dari browser sering gagal karena tidak ada header CORS. Sekarang bot mencoba langsung, lalu otomatis lewat endpoint baru `/api/tg-file` (hanya untuk bot owner). **Deploy ulang seluruh folder** termasuk `_worker.js`.

## Update: Image to Mesh dan Obfus langsung terbuka
- Menu Image to Mesh dan Obfus langsung terbuka (cukup login Google + Roblox User ID), tanpa kartu "Pakai 1 Credit". `/api/tool` tidak lagi mensyaratkan pernah punya credit untuk dua tool ini (SkyBox 360 tetap 1 credit per sesi).
- Credit dipotong **saat dipakai**: Obfus = tiap kali tombol Obfuscate berhasil dijalankan; Image to Mesh = unduhan pertama tiap gambar (glTF dan OBJ dari gambar yang sama tidak dipotong lagi). Kalau credit habis, hasil tidak ditampilkan dan popup top up muncul. Owner tidak memakai credit.
- Catatan: pemotongan credit dilakukan di halaman (sama seperti sistem credit sebelumnya), bukan di server.

## Update: Speed lagu di bot + Library TXT
- Bot: pilihan speed (1× sampai 4×) sekarang = kecepatan putar lagu, durasi memendek (10 menit di 2× jadi 5 menit) tanpa dipotong. `owner.html` memuat `lamejs` untuk encoder MP3.
- Bot: perintah `/library` (atau tombol "Library TXT" di menu) mengirim file `library-judul-id.txt` berisi satu baris per musik: `judul = ID | speed Nx`. Hanya musik yang berhasil diupload lewat bot sejak versi ini (riwayat lama ikut jika masih ada). Maksimal 1000 entri per pengguna.
- Web: tombol "Unduh TXT" di Library (di samping "Salin Semua") mengunduh file dengan format sama (termasuk speed). Jika mode Pilih Audio aktif dan ada yang dipilih, hanya yang dipilih.

## Update: perintah /uc di bot Telegram (video dari link)
- Di bot: `/uc LINK` (atau `/uc`, lalu kirim link). Bot mengambil video lewat API ucdrive (api.theresav.eu) dan **langsung mengirimnya sebagai video** ke chat. Tombol "Video UC" juga ada di /menu.
- Endpoint baru `/api/uc-download` (hanya untuk bot owner, API key tidak pernah sampai ke browser). Opsional: isi env `THERESAV_API_KEY` di Cloudflare Pages (Settings > Variables and Secrets); kalau kosong dipakai key bawaan di `functions/api/uc-download.js`.
- Batas video 50 MB (batas upload bot Telegram). Lebih dari itu bot membalas pesan gagal dan limit tidak berkurang. Kalau Telegram menolak format sebagai video, bot otomatis kirim sebagai file.
- Limit baru `Limit video UC per hari` di /owner > Bot Telegram (default 5, 0 = dimatikan, owner tanpa limit).
- **Deploy ulang seluruh folder** (termasuk `_worker.js`, `owner.html`, `owner-bot.js`).

## Update: convert TikTok pakai API theresav
- `/api/tiktok-download` sekarang memakai `https://api.theresav.eu/api/download/tiktok` (header `x-apikey`), tidak lagi tikwm.com. Key dibaca dari env `THERESAV_API_KEY` (opsional, sama dengan fitur /uc); kalau kosong dipakai key bawaan.
- Kontrak ke client tidak berubah: tetap membalas byte audio + header `X-Audio-Title`. **Deploy ulang seluruh folder** termasuk `_worker.js`.

## Update: tema hitam-hijau untuk tool Mesh dan Obfus
- Penyebab tampil monokrom: (1) halaman utama mengirim aksen abu-abu (`--accent-blue`) ke iframe tool, sekarang yang dikirim `--silver-hi` (lime #8cfe00); (2) `_worker.js` masih berisi salinan lama tool Mesh dan Obfus (sebelum redesain), sekarang disinkronkan dari `functions/_tools/`.
- Latar tool kini hitam kehijauan, tepi kaca, tombol, slider, dan sorotan memakai lime, sama dengan nav dan Shop. Skybox 360 tidak diubah.
- **Deploy ulang seluruh folder** termasuk `_worker.js` dan `index.html`.
