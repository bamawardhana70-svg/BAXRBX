// owner-bot.js: Bot Telegram untuk panel owner (/owner, menu "Bot Telegram"). Fitur: audio YouTube (link), obfuscator Lua, Image to Mesh (/mesh), SkyBox 360 (/sky), dan upload .rbxm / animasi (/upload).
// Seluruhnya jalan di browser owner: Telegram diambil lewat long polling (getUpdates), pengaturan dan data
// tersimpan di localStorage browser ini. Tidak ada server, VPS, atau webhook tambahan.
// Upload ke Roblox memakai endpoint situs sendiri (/api/roblox-upload) karena Roblox Open Cloud menolak
// panggilan langsung dari browser (CORS). Header X-BX-Bot + token owner membuat gerbang credit dilewati.
const KEY = "bxbot.v1";
const LOCK = "bxbot.lock";
const DAY_MS = 86400000, WIB_MS = 7 * 3600e3;
const wibDay = (t) => Math.floor((t + WIB_MS) / DAY_MS);
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const BLAST_HARD = 20;   // batas keras blast audio per perintah (owner juga)
const clamp = (n, a, b, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

/* ───────────── Data lokal ───────────── */
const DEF_CFG = {
  token: "", open: true, musicPerDay: 3, obfusPerDay: 10, meshPerDay: 5, skyPerDay: 3, uploadPerDay: 10, totalPerDay: 300, cooldown: 20, maxMb: 15, blastMax: 10, photoCloud: 0,
  ownerIds: "", autoStart: false, keepAwake: true, welcome: "",
  photoUrl: "", photoId: ""   // foto bot: photoCloud = waktu simpan foto di Firebase (node /botphoto, tanpa ID Telegram); photoUrl = link https; photoId = file_id lama
};
// Jenis pemakaian yang dihitung per hari: kunci -> nama tampil, kunci pengaturan, nilai bawaan limit.
const KINDS = ["music", "obfus", "mesh", "sky", "upload"];
const KIND_LABEL = { music: "musik", obfus: "obfuscation", mesh: "mesh", sky: "skybox", upload: "upload rbxm" };
const KIND_CFG = { music: ["musicPerDay", 3], obfus: ["obfusPerDay", 10], mesh: ["meshPerDay", 5], sky: ["skyPerDay", 3], upload: ["uploadPerDay", 10] };
const capK = (k) => k.charAt(0).toUpperCase() + k.slice(1);
const blankCount = () => { const o = {}; KINDS.forEach((k) => { o[k] = 0; }); return o; };
const freshStats = () => { const o = { day: 0 }; KINDS.forEach((k) => { o[k] = 0; o["total" + capK(k)] = 0; }); return o; };
// Buang sisa fitur /uc (video UC) dari data lama.
function migrate(s) {
  if (s.cfg) delete s.cfg.ucPerDay;
  if (s.stats) { delete s.stats.uc; delete s.stats.totalUc; }
  for (const id in (s.users || {})) { const u = s.users[id]; if (!u) continue; if (u.use) delete u.use.uc; if (u.total) delete u.total.uc; if (u.bonus) delete u.bonus.uc; }
}
function loadState() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { s = null; }
  s = s && typeof s === "object" ? s : {};
  s.cfg = Object.assign({}, DEF_CFG, s.cfg || {});
  s.users = s.users && typeof s.users === "object" ? s.users : {};
  s.stats = Object.assign(freshStats(), s.stats || {});
  migrate(s);
  s.log = Array.isArray(s.log) ? s.log.slice(0, 120) : [];
  s.offset = Number(s.offset) || 0;
  return s;
}
let S = loadState();
let saveTimer = 0;
function save(now) {
  if (!cloudBusy) { S.mod = Date.now(); scheduleCloud(); }
  const run = () => { saveTimer = 0; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* penuh / diblokir */ } };
  if (now) { clearTimeout(saveTimer); run(); return; }
  if (!saveTimer) saveTimer = setTimeout(run, 300);
}
function addLog(kind, text, uid) {
  S.log.unshift({ t: Date.now(), kind, text: String(text).slice(0, 260), uid: uid || "" });
  if (S.log.length > 120) S.log.length = 120;
  save();
  renderLog();
}

/* ───────────── Sinkron Firebase (token, pengaturan, limit pengguna) ───────────── */
// Disimpan di node /botstate (hanya akun owner yang boleh baca dan tulis, lihat database.rules.json).
// API key Roblox pengguna TIDAK ikut disinkronkan: tetap hanya di browser ini.
const CLOUD_PATH = "/botstate.json", PHOTO_PATH = "/botphoto.json";
let cloudReady = false, cloudBusy = false, cloudTimer = 0, cloudRun = null;
const cloudMsg = (t, k) => setMsg($("btCloudMsg"), t, k);
const dbUrl = () => String((window.BAXDEV_FIREBASE && window.BAXDEV_FIREBASE.databaseURL) || "").replace(/\/+$/, "");
async function cloudCall(method, body, path) {
  const base = dbUrl();
  if (!base) throw new Error("Firebase belum dikonfigurasi.");
  const res = await fetch(base + (path || CLOUD_PATH) + "?auth=" + encodeURIComponent(await ownerToken()), { method, body: body == null ? undefined : JSON.stringify(body), cache: "no-store" });
  if (res.status === 401 || res.status === 403) throw new Error("Firebase menolak akses. Publish database.rules.json terbaru di Firebase dulu.");
  if (!res.ok) throw new Error("Firebase HTTP " + res.status);
  return res.json().catch(() => null);
}
function cloudSnapshot() {
  const users = {};
  for (const id in S.users) { const { apiKey, busy, pend, sel, ...rest } = S.users[id]; users[id] = rest; }
  return { updatedAt: S.mod || Date.now(), cfg: S.cfg, users, stats: S.stats };
}
function applyRemote(r) {
  cloudBusy = true;
  try {
    S.cfg = Object.assign({}, DEF_CFG, r.cfg || {});
    const users = {};
    for (const id in (r.users || {})) {
      const ru = r.users[id] || {}, lu = S.users[id] || {};
      users[id] = Object.assign({}, ru, { id: String(id), total: Object.assign({ music: 0, obfus: 0 }, ru.total || {}), hist: Array.isArray(ru.hist) ? ru.hist : [] }, lu.apiKey ? { apiKey: lu.apiKey } : {});
    }
    for (const id in S.users) if (!users[id]) users[id] = S.users[id];   // pengguna yang baru ada di perangkat ini tetap dipertahankan
    S.users = users;
    if (r.stats && typeof r.stats === "object") S.stats = Object.assign(freshStats(), r.stats);
    migrate(S);
    S.mod = Number(r.updatedAt) || Date.now();
    save(true);
  } finally { cloudBusy = false; }
  fillForm(); renderStatus(); renderStats(); renderUsers();
}
function scheduleCloud() {
  if (S.cloudOff || !cloudReady || cloudBusy) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(pushCloud, 5000);
}
async function pushCloud() {
  if (S.cloudOff || !cloudReady || cloudBusy) return;
  try { await cloudCall("PUT", cloudSnapshot()); cloudMsg("Tersinkron ke Firebase (" + fmtT(Date.now()) + ").", "ok"); }
  catch (e) { cloudMsg("Sinkron gagal: " + e.message, "err"); }
}
// Otomatis: ambil dari Firebase kalau datanya lebih baru, kalau tidak kirim data lokal.
function cloudSync() {
  if (S.cloudOff) { cloudMsg("Sinkron Firebase dimatikan.", ""); return Promise.resolve(); }
  if (cloudRun) return cloudRun;
  cloudRun = (async () => {
    try {
      const r = await cloudCall("GET");
      const localHas = !!(S.cfg.token || Object.keys(S.users).length);
      if (r && r.updatedAt && (r.updatedAt > (S.mod || 0) || !localHas)) {
        applyRemote(r); cloudReady = true;
        cloudMsg("Data dimuat dari Firebase (" + fmtT(r.updatedAt) + ").", "ok");
      } else if (r && r.updatedAt === S.mod) {
        cloudReady = true; cloudMsg("Sudah sinkron dengan Firebase.", "ok");
      } else if (localHas) {
        cloudReady = true; S.mod = S.mod || Date.now();
        await cloudCall("PUT", cloudSnapshot());
        cloudMsg("Data lokal dikirim ke Firebase.", "ok");
      } else { cloudReady = true; cloudMsg("Firebase tersambung, belum ada data.", "ok"); }
    } catch (e) { cloudMsg("Sinkron gagal: " + e.message, "err"); }
    finally { cloudRun = null; }
  })();
  return cloudRun;
}
async function cloudForce(dir) {
  if (S.cloudOff) { cloudMsg("Aktifkan sinkron Firebase dulu.", "err"); return; }
  try {
    if (dir === "pull") {
      const r = await cloudCall("GET");
      if (!r || !r.updatedAt) { cloudMsg("Belum ada data di Firebase.", "err"); return; }
      applyRemote(r); cloudReady = true;
      cloudMsg("Data dimuat dari Firebase (" + fmtT(r.updatedAt) + "). API key pengguna tetap yang ada di browser ini.", "ok");
    } else {
      cloudReady = true; S.mod = Date.now(); save(true);
      await cloudCall("PUT", cloudSnapshot());
      cloudMsg("Data browser ini dikirim ke Firebase.", "ok");
    }
  } catch (e) { cloudMsg("Gagal: " + e.message, "err"); }
}

/* ───────────── Proof-of-work + panggilan /api/* ───────────── */
  function makeSolver(){
    var K = new Uint32Array([
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
    var W = new Uint32Array(64);
    // SHA-256 atas buf[0..len); balikkan word pertama hash (cukup untuk sampai 32 bit nol).
    function h0of(buf, len){
      var nb = ((len + 9 + 63) >> 6), total = nb << 6, i, j;
      var m = new Uint8Array(total);
      for (i = 0; i < len; i++) m[i] = buf[i];
      m[len] = 0x80;
      var bitLen = len * 8;
      m[total-4] = (bitLen >>> 24) & 255; m[total-3] = (bitLen >>> 16) & 255; m[total-2] = (bitLen >>> 8) & 255; m[total-1] = bitLen & 255;
      var a0=0x6a09e667,b0=0xbb67ae85,c0=0x3c6ef372,d0=0xa54ff53a,e0=0x510e527f,f0=0x9b05688c,g0=0x1f83d9ab,h0=0x5be0cd19;
      for (var blk = 0; blk < nb; blk++){
        var o = blk << 6;
        for (i = 0; i < 16; i++) W[i] = (m[o+4*i] << 24) | (m[o+4*i+1] << 16) | (m[o+4*i+2] << 8) | m[o+4*i+3];
        for (i = 16; i < 64; i++){
          var x = W[i-15], y = W[i-2];
          var s0 = ((x>>>7)|(x<<25)) ^ ((x>>>18)|(x<<14)) ^ (x>>>3);
          var s1 = ((y>>>17)|(y<<15)) ^ ((y>>>19)|(y<<13)) ^ (y>>>10);
          W[i] = (W[i-16] + s0 + W[i-7] + s1) | 0;
        }
        var a=a0,b=b0,c=c0,d=d0,e=e0,f=f0,g=g0,h=h0;
        for (j = 0; j < 64; j++){
          var S1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7));
          var ch = (e & f) ^ (~e & g);
          var t1 = (h + S1 + ch + K[j] + W[j]) | 0;
          var S0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10));
          var mj = (a & b) ^ (a & c) ^ (b & c);
          var t2 = (S0 + mj) | 0;
          h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
        }
        a0=(a0+a)|0; b0=(b0+b)|0; c0=(c0+c)|0; d0=(d0+d)|0; e0=(e0+e)|0; f0=(f0+f)|0; g0=(g0+g)|0; h0=(h0+h)|0;
      }
      return a0 >>> 0;
    }
    // prefix = "bx1|<ts>|<METHOD>|<path>|<rnd>"; nonce = rnd + counter(base36). Balikkan counter, atau null.
    return function solve(prefix, bits){
      if (bits <= 0) return "0";
      if (bits > 32) bits = 32;
      var shift = 32 - bits, max = Math.pow(2, bits + 8);
      var pre = new TextEncoder().encode(prefix), buf = new Uint8Array(pre.length + 16);
      buf.set(pre);
      for (var c = 0; c < max; c++){
        var sfx = c.toString(36), n = pre.length;
        for (var k = 0; k < sfx.length; k++) buf[n++] = sfx.charCodeAt(k);
        if ((h0of(buf, n) >>> shift) === 0) return sfx;
      }
      return null;
    };
  }
let powBits = 16, powSkew = 0, powWorker = null, powSeq = 0, powLocal = null;
const powPending = {};
function getPowWorker() {
  if (powWorker) return powWorker;
  try {
    const src = "var solve=(" + makeSolver.toString() + ")();onmessage=function(e){var d=e.data;postMessage({id:d.id,sfx:solve(d.prefix,d.bits)});};";
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    w.onmessage = (e) => { const p = powPending[e.data.id]; if (p) { delete powPending[e.data.id]; p(e.data.sfx); } };
    w.onerror = () => { powWorker = null; const ps = Object.assign({}, powPending); for (const k in powPending) delete powPending[k]; for (const k in ps) ps[k](undefined); };
    powWorker = w;
  } catch (e) { powWorker = null; }
  return powWorker;
}
function solvePrefix(prefix, bits) {
  return new Promise((resolve) => {
    const w = getPowWorker();
    const local = () => { powLocal = powLocal || makeSolver(); return powLocal(prefix, bits); };
    if (!w) { resolve(local()); return; }
    const id = ++powSeq;
    powPending[id] = (sfx) => resolve(sfx === undefined ? local() : sfx);
    w.postMessage({ id, prefix, bits });
  });
}
function rnd6() { const a = new Uint8Array(6); crypto.getRandomValues(a); let s = ""; for (const b of a) s += (b % 36).toString(36); return s; }
async function powHeader(method, path) {
  const ts = Math.floor((Date.now() + powSkew) / 1000), r = rnd6();
  const sfx = await solvePrefix("bx1|" + ts + "|" + method + "|" + path + "|" + r, powBits);
  return sfx == null ? null : ts + "." + r + sfx;
}
async function ownerToken() {
  const a = window.BXBOT_AUTH;
  const t = a && (await a.getToken());
  if (!t) throw new Error("Sesi owner habis. Login ulang di panel ini.");
  return t;
}
// init: { method, json?, form? }  ->  Response
async function api(path, init) {
  const method = (init.method || "POST").toUpperCase();
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = { authorization: "Bearer " + (await ownerToken()), "x-bx-bot": "1" };
    const pw = await powHeader(method, path);
    if (pw) headers["x-bx-pow"] = pw;
    let body;
    if (init.form) body = init.form;
    else if (init.json) { body = JSON.stringify(init.json); headers["content-type"] = "application/json"; }
    res = await fetch(path, { method, headers, body, cache: "no-store" });
    if (res.status !== 403 || attempt) break;
    const info = await res.clone().json().catch(() => null);
    if (!info || String(info.code || "").indexOf("pow_") !== 0) break;
    if (typeof info.bits === "number" && info.bits >= 1) powBits = Math.min(32, info.bits);
    if (typeof info.now === "number") powSkew = info.now * 1000 - Date.now();
  }
  return res;
}

/* ───────────── Telegram ───────────── */
const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
async function tg(method, params, signal) {
  const body = new URLSearchParams();   // form biasa: tanpa preflight CORS
  for (const k in params || {}) { const v = params[k]; if (v != null) body.set(k, typeof v === "object" ? JSON.stringify(v) : String(v)); }
  const res = await fetch("https://api.telegram.org/bot" + S.cfg.token + "/" + method, { method: "POST", body, signal });
  const j = await res.json().catch(() => null);
  if (!j || !j.ok) {
    const e = new Error((j && j.description) || "HTTP " + res.status);
    e.code = (j && j.error_code) || res.status;
    throw e;
  }
  return j.result;
}
/* ───────────── Pesan bot dengan foto ───────────── */
// Setiap pesan bot memakai foto dari pengaturan owner (cfg.photoId = file_id Telegram hasil upload panel, atau cfg.photoUrl = link https).
// Caption foto dibatasi 1024 karakter: teks lebih panjang dikirim sebagai foto lalu teks. Kalau foto ditolak Telegram, bot jatuh ke teks biasa.
const PH = new Set();   // "chat:id" pesan yang berupa foto (edit pakai editMessageCaption)
const phKey = (c, i) => c + ":" + i;
function phMark(c, i) { PH.add(phKey(c, i)); if (PH.size > 800) PH.delete(PH.values().next().value); }
// Foto dari Firebase (/botphoto): disimpan sebagai data gambar, tanpa ID Telegram. Pertama kali dikirim lewat upload file,
// file_id hasilnya disimpan di memori supaya pesan berikutnya cepat. Kalau file_id ditolak, foto diunggah ulang.
const PHOTO = { blob: null, fid: "", ts: 0, tried: 0 };
const dataUrlToBlob = (d) => { const m = /^data:([^;,]+);base64,(.+)$/.exec(String(d || "")); if (!m) throw new Error("Data foto tidak valid."); const bin = atob(m[2]), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: m[1] }); };
const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("Foto tidak bisa dibaca.")); r.readAsDataURL(b); });
async function ensurePhoto() {
  const ts = Number(S.cfg.photoCloud) || 0;
  if (!ts || S.cloudOff || (PHOTO.blob && PHOTO.ts === ts) || Date.now() - PHOTO.tried < 60000) return;
  PHOTO.tried = Date.now();
  try {
    const r = await cloudCall("GET", null, PHOTO_PATH);
    if (r && r.data) { PHOTO.blob = dataUrlToBlob(r.data); PHOTO.ts = ts; PHOTO.fid = ""; photoBad = ""; }
  } catch (e) { addLog("sistem", "Foto bot dari Firebase gagal dimuat: " + String((e && e.message) || e).slice(0, 100)); }
}
const photoRef = () => (S.cfg.photoCloud ? (PHOTO.fid || (PHOTO.blob ? "@cloud" : "")) : String(S.cfg.photoId || S.cfg.photoUrl || "").trim());
async function sendPhotoApi(params) {
  const ref = photoRef();
  if (ref === "@cloud") {
    const r = await tgFile("sendPhoto", params, "photo", PHOTO.blob, "bot.jpg");
    const best = r.photo && r.photo[r.photo.length - 1];
    if (best && best.file_id) PHOTO.fid = best.file_id;
    return r;
  }
  return tg("sendPhoto", Object.assign({ photo: ref }, params));
}
let photoBad = "";
const CAP_MAX = 1000;
const visLen = (h) => String(h == null ? "" : h).replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#39);/g, "x").length;
const isPhotoErr = (e) => !!e && e.code !== 403 && e.code !== 401 && e.code !== 429 && /photo|image|file identifier|http url|web ?page|wrong file|dimension|failed to get/i.test(String(e.message || ""));

async function send(chat, text, extra) {
  extra = extra || {};
  await ensurePhoto();
  const ref = photoRef();
  if (ref && ref !== photoBad) {
    const { disable_web_page_preview, ...pe } = extra;
    try {
      if (visLen(text) <= CAP_MAX) {
        const m = await sendPhotoApi(Object.assign({ chat_id: chat, caption: text, parse_mode: "HTML" }, pe));
        phMark(chat, m.message_id);
        return m;
      }
      const p = await sendPhotoApi({ chat_id: chat });
      phMark(chat, p.message_id);
      return await tg("sendMessage", Object.assign({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }, extra));
    } catch (e) {
      if (!isPhotoErr(e)) throw e;
      if (S.cfg.photoCloud && PHOTO.fid && ref === PHOTO.fid) { PHOTO.fid = ""; return send(chat, text, extra); }   // file_id ditolak: unggah ulang dari data Firebase
      photoBad = ref;
      addLog("sistem", "Foto bot ditolak Telegram (" + String(e.message).slice(0, 120) + "). Pesan dikirim tanpa foto. Atur ulang foto di panel.");
    }
  }
  return tg("sendMessage", Object.assign({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }, extra));
}
// idOrMsg: message_id, atau objek pesan hasil send() (objek ikut diperbarui kalau pesan terpaksa diganti baru).
async function edit(chat, idOrMsg, text, extra) {
  const holder = idOrMsg && typeof idOrMsg === "object" ? idOrMsg : null;
  const id = holder ? holder.message_id : idOrMsg;
  extra = extra || {};
  const asText = () => tg("editMessageText", Object.assign({ chat_id: chat, message_id: id, text, parse_mode: "HTML", disable_web_page_preview: true }, extra));
  const asCaption = () => { const { disable_web_page_preview, ...pe } = extra; return tg("editMessageCaption", Object.assign({ chat_id: chat, message_id: id, caption: text, parse_mode: "HTML" }, pe)); };
  if (PH.has(phKey(chat, id))) {
    if (visLen(text) > CAP_MAX) {   // terlalu panjang untuk caption: ganti dengan pasangan foto + teks
      tg("deleteMessage", { chat_id: chat, message_id: id }).catch(() => {});
      PH.delete(phKey(chat, id));
      const nm = await send(chat, text, extra);
      if (holder) holder.message_id = nm.message_id;
      return nm;
    }
    try { return await asCaption(); }
    catch (e) { if (/no caption|no text/i.test(String(e.message || "")) && !/not modified/i.test(String(e.message || ""))) { PH.delete(phKey(chat, id)); return asText(); } throw e; }
  }
  try { return await asText(); }
  catch (e) { if (/no text in the message/i.test(String(e.message || ""))) { phMark(chat, id); return edit(chat, idOrMsg, text, extra); } throw e; }
}
// Kirim file (dokumen) lewat multipart. fields: parameter biasa.
async function tgFile(method, fields, field, blob, filename) {
  const fd = new FormData();
  for (const k in fields || {}) { const v = fields[k]; if (v != null) fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v)); }
  fd.append(field, blob, filename);
  const res = await fetch("https://api.telegram.org/bot" + S.cfg.token + "/" + method, { method: "POST", body: fd });
  const j = await res.json().catch(() => null);
  if (!j || !j.ok) { const e = new Error((j && j.description) || "HTTP " + res.status); e.code = (j && j.error_code) || res.status; throw e; }
  return j.result;
}
// Unduh file Telegram. Unduhan langsung dari browser sering gagal (api.telegram.org/file tidak mengirim header CORS),
// jadi kalau gagal, file diambil lewat server situs (/api/tg-file) dan sesudahnya langsung lewat server.
let tgDirectOk = true;
async function downloadTg(fileId, maxBytes) {
  const f = await tg("getFile", { file_id: fileId });
  if (!f || !f.file_path) throw new Error("File tidak bisa diambil dari Telegram.");
  if (f.file_size && f.file_size > maxBytes) throw new Error("File melebihi batas " + Math.round(maxBytes / 1048576) + " MB.");
  let blob = null, why = "";
  if (tgDirectOk) {
    try {
      const res = await fetch("https://api.telegram.org/file/bot" + S.cfg.token + "/" + f.file_path);
      if (res.ok) blob = await res.blob(); else why = "HTTP " + res.status;
    } catch (e) { why = "diblokir browser"; tgDirectOk = false; }
  }
  if (!blob) {
    let res;
    try { res = await api("/api/tg-file", { method: "POST", json: { token: S.cfg.token, path: f.file_path } }); }
    catch (e) { throw new Error("Gagal mengunduh file dari Telegram (" + (why || "langsung gagal") + "; server: " + String((e && e.message) || e).slice(0, 80) + ")."); }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.message || "Gagal mengunduh file dari Telegram (" + (why || "langsung gagal") + "; server HTTP " + res.status + ").");
    }
    blob = await res.blob();
  }
  if (blob.size > maxBytes) throw new Error("File melebihi batas " + Math.round(maxBytes / 1048576) + " MB.");
  if (!blob.size) throw new Error("File kosong.");
  return blob;
}

/* ───────────── Upload ke Roblox lewat /api ───────────── */
const maskKey = (msg, u) => { let t = String(msg || ""); if (u && u.apiKey) t = t.split(u.apiKey).join("[key]"); return t.slice(0, 320); };
async function robloxUpload(u, o) {
  const fd = new FormData();
  fd.append("file", new File([o.blob], o.filename, { type: o.mime }), o.filename);
  fd.append("userId", u.robloxId);
  fd.append("apiKey", u.apiKey);
  fd.append("creatorType", "User");
  fd.append("groupId", "");
  fd.append("assetType", o.assetType);
  fd.append("displayName", o.name);
  fd.append("description", "Uploaded via baxdev telegram bot");
  const res = await api("/api/roblox-upload", { method: "POST", form: fd });
  const text = await res.text();
  let data = {};
  try { data = JSON.parse(text); } catch (e) { /* bukan JSON */ }
  if (!res.ok || data.ok === false) throw new Error(maskKey(data.message || text.slice(0, 240) || "Upload gagal (HTTP " + res.status + ")", u));
  let assetId = data.pending ? null : data.assetId;
  const op = data.operationPath || null;
  const spd = clamp(o.speed, 1, 4, 1);
  for (let i = 0; !assetId && data.pending && op && i < 20 * spd; i++) {
    await sleep((i < 3 * spd ? 1000 : 2000) / spd);
    let r;
    try { r = await api("/api/roblox-asset-status", { method: "POST", json: { apiKey: u.apiKey, operationPath: op } }); } catch (e) { continue; }
    const st = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(maskKey(st.message || "Gagal membaca status publish.", u));
    if (st.ok === false || st.error) throw new Error(maskKey(st.message || "Roblox menolak asset ini.", u));
    if (st.done) assetId = st.assetId;
  }
  return { assetId: assetId ? String(assetId) : null, pending: !assetId && !!op };
}
async function resolveUsername(name) {
  const res = await api("/api/roblox-resolve", { method: "POST", json: { username: name } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.ok === false) throw new Error(j.message || "Username tidak bisa dicek (HTTP " + res.status + ").");
  return { id: String(j.userId), name: j.username || name };
}

/* ───────────── Limit ───────────── */
const BLAST_CAP = () => BLAST_HARD;   // semua pengguna maksimal 20 link per perintah
const isOwnerId = (id) => String(S.cfg.ownerIds || "").split(/[\s,]+/).filter(Boolean).indexOf(String(id)) > -1;
function rollStats() { const d = wibDay(Date.now()); if (S.stats.day !== d) { S.stats.day = d; KINDS.forEach((k) => { S.stats[k] = 0; }); } }
function usageOf(u) {
  const d = wibDay(Date.now());
  if (!u.use || u.use.day !== d) u.use = Object.assign({ day: d }, blankCount());
  KINDS.forEach((k) => { if (typeof u.use[k] !== "number") u.use[k] = 0; });
  return u.use;
}
const limitOf = (kind, u) => clamp(S.cfg[KIND_CFG[kind][0]], 0, 100000, KIND_CFG[kind][1]) + (u && u.bonus ? clamp(u.bonus[kind], 0, 100000, 0) : 0);
function newUser(id) { id = String(id); return S.users[id] || (S.users[id] = { id, name: "Telegram " + id, username: "", regAt: Date.now(), total: blankCount(), banned: false }); }
function checkLimit(u, kind, id) {
  if (u.busy) return "Masih ada proses yang berjalan. Tunggu selesai dulu.";
  if (isOwnerId(id)) return null;
  rollStats();
  const use = usageOf(u), lim = limitOf(kind, u), label = KIND_LABEL[kind] || kind;
  if (lim <= 0) return "Fitur " + label + " sedang dimatikan oleh owner.";
  const wait = clamp(S.cfg.cooldown, 0, 3600, 20) - (Date.now() - (u.lastAt || 0)) / 1000;
  if (wait > 0) return "Tunggu " + Math.ceil(wait) + " detik sebelum proses berikutnya.";
  if (use[kind] >= lim) return "Limit " + label + " hari ini sudah habis (" + use[kind] + "/" + lim + "). Reset tiap 00.00 WIB.";
  if (KINDS.reduce((t, k) => t + (S.stats[k] || 0), 0) >= clamp(S.cfg.totalPerDay, 1, 1e6, 300)) return "Kuota harian bot sudah penuh. Coba lagi besok.";
  return null;
}

/* ───────────── Pesan bot (tanpa emoji) ───────────── */
const T = {
  start: () =>
    "<b>BAXDEV Bot</b>\nUpload musik YouTube ke Roblox, buat mesh dan SkyBox dari gambar, upload file rbxm atau animasi, dan obfuscate kode Lua.\n\nPilih menu di bawah. Ketik /help untuk daftar perintah lengkap." +
    (S.cfg.welcome ? "\n\n" + esc(S.cfg.welcome) : ""),
  help: () =>
    "<b>BAXDEV Bot</b>\nUpload musik YouTube, mesh, SkyBox, rbxm, dan animasi ke Roblox, serta obfuscate kode Lua, langsung dari Telegram.\n\n" +
    "<b>Mulai</b>\n1. Kirim <code>/roblox ID_atau_username API_KEY</code> (perlu untuk semua upload ke Roblox)\n2. Pilih menu di bawah, atau langsung kirim link YouTube\n\n" +
    "<b>Audio (YouTube)</b>\n/audio  kirim link YouTube\n/blastaudio  banyak link sekaligus (satu link per baris, maksimal 20)\nSetelah link terkirim, pilih speed lagu 1× sampai 4× (lagu dipercepat penuh, durasi memendek, tanpa dipotong).\n\n" +
    "<b>Mesh dan SkyBox</b>\n/mesh  kirim gambar (PNG transparan atau latar polos), jadi mesh 3D dan diunggah ke Roblox sebagai Model\n/sky  kirim panorama 360 (rasio 2:1), jadi 6 sisi SkyBox, diunggah ke Roblox, dan dikirim script Command Bar\nKirim gambar sebagai File (bukan Foto) supaya kualitas dan transparansi terjaga. Caption gambar bisa diawali <code>/mesh Nama</code> atau <code>/sky Nama</code>.\n\n" +
    "<b>Upload RBXM / Animasi</b>\n/upload  kirim file .rbxm atau .rbxmx. Bot mendeteksi otomatis: berisi KeyframeSequence diunggah sebagai Animasi, selain itu sebagai Model. File .rbxm yang dikirim tanpa perintah juga langsung diproses.\n\n" +
    "<b>Obfuscation</b>\n/obfus  samarkan kode Lua / Luau (kirim kode sebagai teks atau file .lua / .txt)\n\n" +
    "<b>Akun dan info</b>\n/roblox  simpan akun Roblox\n/akun  lihat akun tersimpan\n/status  sisa limit hari ini\n/riwayat  10 upload terakhir\n/library  unduh file .txt berisi semua musik (judul = ID)\n/antrean  cek antrean bot\n/userid  ambil ID Telegram kamu\n/ping  cek bot aktif\n/batal  batalkan perintah menunggu\n/logout  hapus akun dan API key kamu\n\n" +
    "API key dipakai hanya untuk upload ke akun Roblox kamu, dan pesan /roblox otomatis dihapus dari chat." +
    (S.cfg.welcome ? "\n\n" + esc(S.cfg.welcome) : ""),
  needLogin: () => "Akun Roblox belum diatur.\nKirim: <code>/roblox ID_atau_username API_KEY</code>",
  privateOnly: () => "Gunakan bot ini lewat chat pribadi supaya API key kamu aman.",
  status: (u, id) => {
    rollStats();
    const use = usageOf(u), own = isOwnerId(id), m = limitOf("music", u), k = limitOf("obfus", u);
    return "<b>Status akun</b>\nRoblox: " + (u.robloxId ? esc(u.robloxName || "-") + " (" + esc(u.robloxId) + ")" : "belum diatur") +
      "\nMusik hari ini: " + use.music + (own ? " (tanpa limit)" : " dari " + m) +
      "\nObfuscation hari ini: " + use.obfus + (own ? " (tanpa limit)" : " dari " + k) +
      "\nMesh hari ini: " + use.mesh + (own ? " (tanpa limit)" : " dari " + limitOf("mesh", u)) +
      "\nSkyBox hari ini: " + use.sky + (own ? " (tanpa limit)" : " dari " + limitOf("sky", u)) +
      "\nUpload rbxm hari ini: " + use.upload + (own ? " (tanpa limit)" : " dari " + limitOf("upload", u)) +
      (u.bonus && (u.bonus.music || u.bonus.obfus) ? "\nBonus dari owner: +" + (u.bonus.music || 0) + " musik, +" + (u.bonus.obfus || 0) + " obfuscation per hari" : "") + "\nReset limit: tiap 00.00 WIB";
  }
};

/* ───────────── Mesin bot ───────────── */
const E = { running: false, ctl: null, me: null, startedAt: 0, err: "", queue: [], active: 0, wake: null };
const MAX_QUEUE = 20, MAX_ACTIVE = 2, MAX_AGE_S = 900;
const TAB = Math.random().toString(36).slice(2);
let beat = 0;

function otherTabAlive() {
  try { const l = JSON.parse(localStorage.getItem(LOCK) || "null"); return !!l && l.id !== TAB && Date.now() - l.at < 15000; } catch (e) { return false; }
}
const beatOnce = () => { try { localStorage.setItem(LOCK, JSON.stringify({ id: TAB, at: Date.now() })); } catch (e) { /* abaikan */ } };
const unlock = () => { try { const l = JSON.parse(localStorage.getItem(LOCK) || "null"); if (l && l.id === TAB) localStorage.removeItem(LOCK); } catch (e) { /* abaikan */ } };

async function holdAwake() {
  if (!S.cfg.keepAwake || !E.running || E.wake || !navigator.wakeLock) return;
  try { E.wake = await navigator.wakeLock.request("screen"); E.wake.addEventListener("release", () => { E.wake = null; }); } catch (e) { E.wake = null; }
}
function releaseAwake() { try { E.wake && E.wake.release(); } catch (e) { /* abaikan */ } E.wake = null; }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") holdAwake(); });

async function startBot() {
  if (E.running) return;
  if (!cloudReady && !S.cloudOff) { try { await cloudSync(); } catch (e) { /* lanjut dengan data lokal */ } }
  const token = String(S.cfg.token || "").trim();
  if (!TOKEN_RE.test(token)) { setMsg($("btMsg"), "Isi token bot dari BotFather dulu, lalu simpan.", "err"); return; }
  if (otherTabAlive()) { setMsg($("btMsg"), "Bot sedang berjalan di tab atau jendela lain. Hentikan di sana dulu.", "err"); return; }
  try { await ownerToken(); } catch (e) { setMsg($("btMsg"), e.message, "err"); return; }
  S.cfg.token = token;
  setMsg($("btMsg"), "Menghubungkan ke Telegram...");
  try {
    E.me = await tg("getMe", {});
    await tg("deleteWebhook", { drop_pending_updates: false });
    await tg("setMyCommands", { commands: [
      { command: "menu", description: "Buka menu utama" },
      { command: "audio", description: "Upload musik dari link YouTube" },
      { command: "blastaudio", description: "Upload banyak link YouTube sekaligus" },
      { command: "mesh", description: "Gambar jadi mesh 3D, upload ke Roblox" },
      { command: "sky", description: "Panorama 360 jadi SkyBox Roblox" },
      { command: "upload", description: "Upload file rbxm atau animasi (deteksi otomatis)" },
      { command: "obfus", description: "Obfuscate kode Lua / Luau" },
      { command: "roblox", description: "Simpan akun: ID atau username, lalu API key" },
      { command: "akun", description: "Lihat akun Roblox tersimpan" },
      { command: "status", description: "Lihat sisa limit" },
      { command: "riwayat", description: "10 upload terakhir" },
      { command: "library", description: "Unduh file TXT daftar judul = ID" },
      { command: "antrean", description: "Cek antrean bot" },
      { command: "userid", description: "Ambil ID Telegram kamu" },
      { command: "ping", description: "Cek bot aktif" },
      { command: "batal", description: "Batalkan perintah yang menunggu" },
      { command: "logout", description: "Hapus akun dan API key" }
    ] });
  } catch (e) {
    E.me = null;
    setMsg($("btMsg"), "Gagal terhubung: " + (e.code === 401 ? "token bot tidak valid." : e.message), "err");
    renderStatus();
    return;
  }
  E.running = true; E.err = ""; E.startedAt = Date.now(); E.ctl = new AbortController();
  beatOnce(); clearInterval(beat); beat = setInterval(beatOnce, 5000);
  holdAwake();
  setMsg($("btMsg"), "Bot aktif sebagai @" + E.me.username + ".", "ok");
  addLog("sistem", "Bot dimulai (@" + E.me.username + ")");
  save(true);
  renderStatus();
  pollLoop(E.ctl);
}
function stopBot(reason) {
  const was = E.running;
  E.running = false;
  try { E.ctl && E.ctl.abort(); } catch (e) { /* abaikan */ }
  E.ctl = null;
  clearInterval(beat); unlock(); releaseAwake();
  if (was) addLog("sistem", reason || "Bot dihentikan");
  save(true);
  renderStatus();
}
async function pollLoop(ctl) {
  let wait = 2000, conflicts = 0;
  while (E.running && E.ctl === ctl) {
    try {
      const ups = await tg("getUpdates", { offset: S.offset, timeout: 25, allowed_updates: ["message", "callback_query"] }, ctl.signal);
      wait = 2000; conflicts = 0;
      for (const up of ups) {
        S.offset = up.update_id + 1;
        if (up.message) dispatchMessage(up.message);
        else if (up.callback_query) dispatchCallback(up.callback_query);
      }
      if (ups.length) save();
    } catch (e) {
      if (!E.running || E.ctl !== ctl) return;
      if (e.code === 401) { E.err = "Token bot tidak valid atau dicabut."; stopBot(E.err); return; }
      if (e.code === 409) {
        if (++conflicts >= 3) { E.err = "Ada pengambil update lain untuk bot ini (tab lain, webhook, atau server lain)."; stopBot(E.err); return; }
        try { await tg("deleteWebhook", { drop_pending_updates: false }); } catch (x) { /* lanjut */ }
      } else { E.err = "Koneksi terganggu, mencoba lagi..."; renderStatus(); }
      await sleep(wait); wait = Math.min(20000, wait * 1.7);
      if (E.err.indexOf("Koneksi") === 0) { E.err = ""; renderStatus(); }
    }
  }
}

// Pesan dari chat yang sama diproses berurutan (misal /roblox harus selesai sebelum file dicek); chat berbeda berjalan paralel.
const chatChains = new Map();
function dispatchMessage(m) {
  const cid = m && m.chat ? String(m.chat.id) : "x";
  const prev = chatChains.get(cid) || Promise.resolve();
  const next = prev.then(() => onMessage(m)).catch((e) => addLog("error", "Pesan gagal diproses: " + (e && e.message))).then(() => { if (chatChains.get(cid) === next) chatChains.delete(cid); });
  chatChains.set(cid, next);
}

function getUser(from) {
  const id = String(from.id);
  const u = S.users[id] || (S.users[id] = { id, regAt: Date.now(), total: blankCount(), banned: false });
  u.name = [from.first_name, from.last_name].filter(Boolean).join(" ") || u.name || id;
  u.username = from.username || "";
  u.seenAt = Date.now();
  return u;
}
// File kode yang dikirim untuk obfuscation: .lua / .luau / .txt (atau teks biasa)
function luaDocInfo(m) {
  const d = m.document;
  if (!d) return null;
  const nm = String(d.file_name || ""), ext = (nm.split(".").pop() || "").toLowerCase();
  if (nm.indexOf(".") > -1 ? !/^(lua|luau|txt)$/.test(ext) : String(d.mime_type || "").indexOf("text/") !== 0) return null;
  return { file: d, name: nm.replace(/\.[^.]+$/, "") };
}
const cleanName = (s, fb) => (String(s || "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 30)) || fb;
const hhmm = () => new Date().toTimeString().slice(0, 5).replace(":", "");

/* ───────────── Link YouTube, riwayat, menu tombol ───────────── */
const MENU_CMDS = ["menu", "audio", "blastaudio", "mesh", "sky", "upload", "imgmesh", "imgsky", "obfus", "akun", "status", "riwayat", "library", "antrean", "userid", "bantuan", "batal", "ping"];
const MENU_KB = { inline_keyboard: [
  [{ text: "Upload Audio", callback_data: "audio" }, { text: "Blast Audio", callback_data: "blastaudio" }],
  [{ text: "Image to Mesh", callback_data: "mesh" }, { text: "SkyBox 360", callback_data: "sky" }],
  [{ text: "Upload RBXM / Animasi", callback_data: "upload" }, { text: "Obfuscation Lua", callback_data: "obfus" }],
  [{ text: "Akun Roblox", callback_data: "akun" }],
  [{ text: "Status Limit", callback_data: "status" }, { text: "Riwayat", callback_data: "riwayat" }],
  [{ text: "Library TXT", callback_data: "library" }],
  [{ text: "Antrean", callback_data: "antrean" }, { text: "ID Telegram", callback_data: "userid" }],
  [{ text: "Bantuan", callback_data: "bantuan" }]
] };
const kb1 = (t, c) => ({ text: t, callback_data: c });
const BACK_KB = { inline_keyboard: [[kb1("Kembali ke Menu", "menu")]] };
const IMG_KB = { inline_keyboard: [[{ text: "Jadikan Mesh", callback_data: "imgmesh" }, { text: "Jadikan SkyBox", callback_data: "imgsky" }], [{ text: "Batal", callback_data: "batal" }]] };
const PEND_KB = { inline_keyboard: [[kb1("Batal", "batal")], [kb1("Kembali ke Menu", "menu")]] };
const REFRESH_KB = (c) => ({ inline_keyboard: [[kb1("Segarkan", c), kb1("Menu", "menu")]] });
const DONE_KB = { inline_keyboard: [[kb1("Riwayat", "riwayat"), kb1("Menu", "menu")]] };
const LINKS_DONE_KB = { inline_keyboard: [[kb1("Riwayat", "riwayat"), kb1("Upload Audio", "audio")], [kb1("Library TXT", "library"), kb1("Menu", "menu")]] };
const OBFUS_DONE_KB = { inline_keyboard: [[kb1("Obfuscate Lagi", "obfus"), kb1("Menu", "menu")]] };
// Balasan menu: kalau datang dari tombol, pesan yang sama diedit (hemat pesan); kalau dari ketikan, kirim baru.
async function ui(m, text, kb) {
  const extra = { reply_markup: kb || BACK_KB };
  if (m.viaCb) {
    try { await edit(m.chat.id, m.message_id, text, extra); return; }
    catch (e) { if (/not modified/i.test((e && e.message) || "")) return; }
  }
  return send(m.chat.id, text, extra);
}
function dispatchCallback(q) {
  tg("answerCallbackQuery", { callback_query_id: q.id }).catch(() => {});
  if (!q || !q.message || !q.from) return;
  const c = String(q.data || "");
  const sp = /^spd(\d{3}|x)$/.exec(c);
  if (sp) { handleSpeed(q, sp[1]).catch(() => {}); return; }
  if (MENU_CMDS.indexOf(c) < 0) return;
  if (q.message.photo) phMark(q.message.chat.id, q.message.message_id);
  dispatchMessage({ message_id: q.message.message_id, from: q.from, chat: q.message.chat, date: Math.floor(Date.now() / 1000), text: "/" + c, viaCb: true });
}
function linkKind(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (/^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/.test(h)) return "yt";
  } catch (e) { /* bukan URL */ }
  return null;
}
function extractLinks(text) {
  const seen = new Set(), out = [];
  (String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || []).forEach((x) => { x = x.replace(/[),.;]+$/, ""); if (!seen.has(x)) { seen.add(x); out.push(x); } });
  return out;
}
const shortLink = (l) => String(l).replace(/^https?:\/\/(www\.)?/i, "").slice(0, 38);
const LIB_MAX = 1000;
function pushLib(u, name, assetId, speed) {
  if (!assetId) return;
  u.lib = Array.isArray(u.lib) ? u.lib : [];
  const id = String(assetId);
  if (u.lib.some((x) => x.id === id)) return;
  u.lib.push({ n: String(name || "Tanpa nama").replace(/[\r\n]+/g, " ").trim().slice(0, 100) || "Tanpa nama", id, sp: clamp(speed, 1, 4, 1), t: Date.now() });
  if (u.lib.length > LIB_MAX) u.lib.splice(0, u.lib.length - LIB_MAX);
}
function pushHist(u, kind, name, assetId, speed) {
  u.hist = Array.isArray(u.hist) ? u.hist : [];
  u.hist.unshift({ t: Date.now(), kind, name: String(name || "").slice(0, 40), assetId: assetId ? String(assetId) : "", sp: kind === "musik" ? clamp(speed, 1, 4, 1) : 0 });
  if (u.hist.length > 15) u.hist.length = 15;
}
async function fetchLinkAudio(url, slot, n, maxBytes) {
  const res = await api("/api/youtube-download", { method: "POST", json: { url, slot, queue: n } });
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok || type.indexOf("audio/") !== 0) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.message || "Convert gagal (HTTP " + res.status + ").");
  }
  let title = "";
  try { title = decodeURIComponent(res.headers.get("x-audio-title") || ""); } catch (e) { /* abaikan */ }
  const blob = await res.blob();
  if (!blob.size) throw new Error("Hasil convert kosong.");
  if (blob.size > maxBytes) throw new Error("Hasil convert melebihi batas " + Math.round(maxBytes / 1048576) + " MB.");
  const ext = /mpeg|mp3/.test(type) ? "mp3" : /ogg|opus/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : /flac/.test(type) ? "flac" : "";
  if (!ext) throw new Error("Format hasil convert (" + type.split(";")[0] + ") tidak didukung Roblox.");
  return { blob, title, ext };
}
async function startLinks(chat, u, id, links, blast) {
  if (!u.robloxId || !u.apiKey) { await send(chat, T.needLogin()); return; }
  const deny = checkLimit(u, "music", id);
  if (deny) { await send(chat, esc(deny)); return; }
  const valid = links.filter(linkKind);
  if (!valid.length) { await send(chat, "Link tidak dikenali. Bot ini hanya menerima link YouTube (TikTok tidak didukung)."); return; }
  const cap = blast ? BLAST_CAP(id) : 1;
  let list = valid.slice(0, cap), notes = [];
  if (valid.length > list.length) notes.push((valid.length - list.length) + " link dilewati (maksimal " + cap + " per perintah)");
  if (links.length > valid.length) notes.push((links.length - valid.length) + " link dilewati karena bukan YouTube");
  if (!isOwnerId(id)) {
    rollStats();
    const left = Math.max(1, limitOf("music", u) - usageOf(u).music);
    if (list.length > left) { notes.push((list.length - left) + " link dilewati karena sisa limit musik hari ini " + left); list = list.slice(0, left); }
  }
  if (E.queue.length >= MAX_QUEUE) { await send(chat, "Antrean bot sedang penuh. Coba lagi beberapa menit lagi."); return; }
  u.pend = null;
  const sel = { chat, id, links: list, notes, maxBytes: Math.min(20, clamp(S.cfg.maxMb, 1, 20, 15)) * 1048576, at: Date.now(), msg: null };
  u.sel = sel;
  const lines = list.map((l, i) => (i + 1) + ". " + esc(shortLink(l))).join("\n");
  sel.msg = await send(chat, "<b>Diterima: " + list.length + " link</b>\n" + lines + (notes.length ? "\n\n" + esc(notes.join(". ")) + "." : "") +
    "\n\n<b>Pilih speed lagu</b>\nLagu dipercepat sesuai pilihan tanpa dipotong. Contoh 2×: lagu 10 menit jadi 5 menit. 1× = kecepatan asli.", { reply_markup: SPEED_KB });
}
const SPEEDS = [1, 1.25, 1.5, 2, 3, 4];
const spdLabel = (n) => String(n).replace(".", ",") + "\u00d7";
const SPEED_KB = { inline_keyboard: [SPEEDS.slice(0, 3).map((n) => kb1(spdLabel(n), "spd" + Math.round(n * 100))), SPEEDS.slice(3).map((n) => kb1(spdLabel(n), "spd" + Math.round(n * 100))), [kb1("Batal", "spdx")]] };
const LINK_PARALLEL = 2;   // jumlah link yang diproses bersamaan (tidak lagi tergantung pilihan speed)
// Speed = kecepatan putar lagu: durasi jadi durasi/speed (10 menit di 2x = 5 menit), seluruh lagu tetap utuh tanpa dipotong.
async function applySpeed(blob, speed) {
  if (!speed || speed === 1) return { blob, ext: null };
  if (!window.lamejs) throw new Error("Encoder audio belum siap. Muat ulang halaman /owner lalu coba lagi.");
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || !window.OfflineAudioContext) throw new Error("Browser tidak mendukung pemrosesan audio.");
  const ctx = new AC();
  let decoded;
  try { decoded = await ctx.decodeAudioData(await blob.arrayBuffer()); }
  catch (e) { throw new Error("Audio tidak bisa diproses untuk speed " + spdLabel(speed) + "."); }
  finally { try { await ctx.close(); } catch (e) { /* abaikan */ } }
  const chs = Math.min(decoded.numberOfChannels, 2);
  const rate = Math.min(decoded.sampleRate, 44100);
  const outLen = Math.max(1, Math.ceil(decoded.duration * rate / speed));
  const off = new OfflineAudioContext(chs, outLen, rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.playbackRate.value = speed;
  src.connect(off.destination);
  src.start(0);
  const rendered = await off.startRendering();
  const enc = new lamejs.Mp3Encoder(chs, rendered.sampleRate, 128);
  const toInt = (f, a, n) => { const o = new Int16Array(n); for (let i = 0; i < n; i++) { const v = f[a + i] * 32767; o[i] = v < -32768 ? -32768 : v > 32767 ? 32767 : v | 0; } return o; };
  const L = rendered.getChannelData(0), R = chs === 2 ? rendered.getChannelData(1) : null;
  const parts = [], BLOCK = 1152 * 8;
  for (let i = 0, k = 0; i < L.length; i += BLOCK, k++) {
    const n = Math.min(BLOCK, L.length - i);
    const out = R ? enc.encodeBuffer(toInt(L, i, n), toInt(R, i, n)) : enc.encodeBuffer(toInt(L, i, n));
    if (out.length) parts.push(new Int8Array(out));
    if (k % 48 === 47) await sleep(0);
  }
  const last = enc.flush();
  if (last.length) parts.push(new Int8Array(last));
  return { blob: new Blob(parts, { type: "audio/mpeg" }), ext: "mp3" };
}
async function handleSpeed(q, v) {
  const chat = q.message.chat.id, mid = q.message.message_id, id = String(q.from.id), u = S.users[id], sel = u && u.sel;
  if (q.message.photo) phMark(chat, mid);
  const say = (t, kb) => edit(chat, mid, t, { reply_markup: kb || BACK_KB }).catch(() => {});
  if (!sel || !sel.msg || sel.msg.message_id !== mid) { say("Pilihan sudah tidak berlaku. Kirim link lagi untuk memulai."); return; }
  if (v === "x") { u.sel = null; say("Dibatalkan."); return; }
  if (Date.now() - sel.at > 10 * 60e3) { u.sel = null; say("Pilihan kedaluwarsa. Kirim link lagi untuk memulai."); return; }
  if (u.busy) { say("Masih ada proses yang berjalan. Tunggu selesai dulu, lalu kirim link lagi."); u.sel = null; return; }
  if (E.queue.length >= MAX_QUEUE) { say("Antrean bot sedang penuh. Coba lagi beberapa menit lagi."); return; }
  u.sel = null; u.busy = true;
  E.queue.push({ kind: "links", chat: sel.chat, id: sel.id, u, links: sel.links, notes: sel.notes, maxBytes: sel.maxBytes, speed: v === "x" ? 1 : clamp(Number(v) / 100, 1, 4, 1), msg: sel.msg });
  renderStatus();
  pump();
}
async function runLinks(j) {
  const { u, chat, links, notes } = j;
  const speed = clamp(j.speed, 1, 4, 1);
  const par = Math.min(LINK_PARALLEL, links.length);
  const rows = links.map((l) => ({ l, label: "", st: "menunggu" }));
  let msg = j.msg || null, ok = 0, fail = 0, done = 0, chain = Promise.resolve();
  const view = (head, tail) => "<b>" + head + "</b>\n" + rows.map((r, i) => (i + 1) + ". " + esc(r.label || shortLink(r.l)) + "\n    " + r.st).join("\n") + (notes && notes.length ? "\n\n" + esc(notes.join(". ")) + "." : "") + (tail ? "\n\n" + tail : "");
  const prog = () => "Memproses: " + done + " dari " + links.length + " selesai (speed " + spdLabel(speed) + ")";
  // Edit pesan dijalankan berurutan supaya urutan tampilan tidak tertukar saat beberapa link diproses bersamaan.
  const upd = (head, tail, kb) => { if (!msg) return Promise.resolve(); chain = chain.then(() => edit(chat, msg, view(head, tail), kb ? { reply_markup: kb } : undefined).catch(() => {})); return chain; };
  const one = async (i) => {
    const r = rows[i];
    try {
      r.st = "mengunduh dan convert..."; await upd(prog());
      const a = await fetchLinkAudio(r.l, i, links.length, j.maxBytes);
      r.label = cleanName(a.title, "Audio " + hhmm() + "-" + (i + 1));
      if (speed !== 1) { r.st = "mempercepat lagu " + spdLabel(speed) + "..."; await upd(prog()); const sp = await applySpeed(a.blob, speed); a.blob = sp.blob; a.ext = sp.ext || a.ext; }
      r.st = "mengunggah ke Roblox..."; await upd(prog());
      const mime = { mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac" }[a.ext];
      const up = await robloxUpload(u, { blob: a.blob, filename: "audio." + a.ext, name: r.label, assetType: "Audio", mime, speed: LINK_PARALLEL });
      rollStats();
      const use = usageOf(u);
      use.music++; u.total.music = (u.total.music || 0) + 1; S.stats.music++; S.stats.totalMusic++;
      pushHist(u, "musik", r.label, up.assetId, speed);
      pushLib(u, r.label, up.assetId, speed);
      r.st = up.assetId ? "berhasil, speed " + spdLabel(speed) + ", ID: <code>" + esc(up.assetId) + "</code>" : "terkirim (speed " + spdLabel(speed) + "), masih diproses Roblox";
      addLog("music", "Link audio " + (up.assetId ? "berhasil: " + r.label + " (" + up.assetId + ")" : "terkirim: " + r.label) + " [speed " + spdLabel(speed) + "]", j.id);
      ok++;
    } catch (e) {
      const reason = maskKey(e && e.message, u) || "Terjadi kesalahan.";
      r.st = "gagal: " + esc(reason.slice(0, 120));
      addLog("gagal", "Link audio gagal: " + reason, j.id);
      fail++;
    }
    done++;
    await upd(prog());
  };
  try {
    if (!msg) msg = await send(chat, view("Diterima: " + links.length + " link"));
    else await upd(prog());
    let next = 0;
    const worker = async () => {
      while (next < links.length) {
        const i = next++;
        await one(i);
        if (next < links.length) await sleep(1500 / par);
      }
    };
    await Promise.all(Array.from({ length: par }, worker));
    u.lastAt = Date.now();
    const left = isOwnerId(j.id) ? "tanpa limit" : Math.max(0, limitOf("music", u) - usageOf(u).music) + " lagi hari ini";
    await upd("Selesai: " + ok + " berhasil, " + fail + " gagal", "Sisa musik: " + left + (ok ? "\nDipakai di Roblox: <code>rbxassetid://ID</code>" : ""), LINKS_DONE_KB);
  } catch (e) {
    addLog("gagal", "Blast audio gagal: " + (e && e.message), j.id);
    send(chat, "<b>Gagal</b>\n" + esc(maskKey(e && e.message, u))).catch(() => {});
  } finally { u.busy = false; save(); renderUsers(); renderStats(); }
}

/* ───────────── Obfuscation Lua (mesin sama dengan tool Obfus di web) ───────────── */
function obfuscate(code){
 if(!code.trim()) throw Error('Masukkan kode terlebih dahulu.');
 // Token-aware lightweight minifier: keeps quoted strings and long-bracket strings/comments intact.
 const tokens=[]; let i=0, n=code.length;
 while(i<n){
  const c=code[i], d=code[i+1];
  if(/\s/.test(c)){i++;continue}
  if(c==='-'&&d==='-'){
   let j=i+2,eq='';
   if(code[j]==='['){let k=j+1;while(code[k]==='='){eq+='=';k++}if(code[k]==='['){const end=']'+eq+']';const p=code.indexOf(end,k+1);i=p<0?n:p+end.length;continue}}
   while(i<n&&code[i]!=='\n')i++;continue;
  }
  if(c==='"'||c==="'"||c==='\x60'){
   const q=c;let tok=q;i++;
   while(i<n){const x=code[i++];tok+=x;if(x==='\\'&&i<n){tok+=code[i++];continue}if(x===q)break}
   tokens.push(tok);continue;
  }
  if(c==='['){let j=i+1,eq='';while(code[j]==='='){eq+='=';j++}if(code[j]==='['){const end=']'+eq+']',p=code.indexOf(end,j+1);if(p>=0){tokens.push(code.slice(i,p+end.length));i=p+end.length;continue}}}
  const id=code.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
  if(id){tokens.push(id[0]);i+=id[0].length;continue}
  const num=code.slice(i).match(/^(?:0[xX][0-9A-Fa-f_]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/);if(num){tokens.push(num[0]);i+=num[0].length;continue}
  const op=['...', '..','==','~=','<=','>=','+=','-=','*=','/=','//','::','->'].find(x=>code.startsWith(x,i));
  if(op){tokens.push(op);i+=op.length}else{tokens.push(c);i++}
 }
 const reserved=new Set(('and break do else elseif end false for function if in local nil not or repeat return then true until while continue export type typeof self').split(' '));
 const names=new Map();let count=0;
 for(let k=0;k<tokens.length-1;k++){
  if(tokens[k]==='local'){
   let j=k+1;
   if(tokens[j]==='function')j++;
   if(/^[A-Za-z_][A-Za-z0-9_]*$/.test(tokens[j]||'')&&!reserved.has(tokens[j])){
    const name=tokens[j];
    if(!names.has(name))names.set(name,'_v'+(++count).toString(36));
   }
  }
 }
 // Replace tokens only in syntactic identifier positions; preserve member keys after . or : and table keys before =.
 const out=[];let bd=0;
 for(let k=0;k<tokens.length;k++){
  const t=tokens[k],prev=tokens[k-1],next=tokens[k+1];
  const tableKey=bd>0&&next==='='&&(prev==='{'||prev===','||prev===';');
  if(names.has(t)&&prev!=='.'&&prev!==':'&&!tableKey) out.push(names.get(t));
  else out.push(t);
  if(t==='{')bd++;else if(t==='}'&&bd>0)bd--;
 }
 let result='';
 for(let k=0;k<out.length;k++){
  const a=out[k],b=out[k+1]||'';
  result+=a;
  if((/[A-Za-z0-9_]$/.test(a)&&/^[A-Za-z0-9_]/.test(b))||((a==='-'&&b==='-')||(a==='/'&&b==='/'))||(/^\d/.test(a)&&b.startsWith('.')))result+=' ';
 }
 return result;
}
const OBFUS_MAX_BYTES = 2 * 1048576;   // kode Lua 2 MB sudah sangat besar; batas ini menjaga browser owner tidak macet
/* ───────────── Mesh, SkyBox 360, dan upload RBXM / Animasi ───────────── */
// Mesin berat (mesh, skybox, deteksi rbxm) ada di owner-media.js dan baru dimuat saat pertama dipakai.
const MEDIA_MODES = ["mesh", "sky", "upload"];
const MEDIA_IMG_MAX = 15 * 1048576, MEDIA_RBX_MAX = 20 * 1048576;
const MEDIA_HINT = {
  mesh: "Kirim gambar sekarang (PNG, JPG, atau WebP) untuk dijadikan mesh.",
  sky: "Kirim gambar panorama 360 sekarang (PNG, JPG, atau WebP, rasio 2:1).",
  upload: "Kirim file .rbxm atau .rbxmx sekarang."
};
const MEDIA_AGAIN = { mesh: "Mesh Lagi", sky: "SkyBox Lagi", upload: "Upload Lagi" };
const MEDIA_DONE_KB = (kind) => ({ inline_keyboard: [[kb1(MEDIA_AGAIN[kind], kind), kb1("Riwayat", "riwayat")], [kb1("Menu", "menu")]] });
let mediaLib = null;
function loadMedia() {
  if (!mediaLib) mediaLib = import("./owner-media.js").catch((e) => { mediaLib = null; throw new Error("Modul media gagal dimuat. Muat ulang halaman /owner lalu coba lagi. (" + String((e && e.message) || e).slice(0, 80) + ")"); });
  return mediaLib;
}
const safeBase = (s, fb) => String(s || "").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || fb;
// Ambil gambar (foto atau file PNG/JPG/WebP) atau file Roblox (.rbxm/.rbxmx) dari sebuah pesan.
function mediaOf(m) {
  if (m.photo && m.photo.length) { const p = m.photo[m.photo.length - 1]; return { type: "image", fileId: p.file_id, size: p.file_size || 0, fname: "", photo: true }; }
  const d = m.document;
  if (!d) return null;
  const nm = String(d.file_name || ""), ext = (nm.split(".").pop() || "").toLowerCase(), mime = String(d.mime_type || "").toLowerCase();
  const base = nm.replace(/\.[^.]+$/, "");
  if (nm.indexOf(".") > -1 && /^rbxmx?$/.test(ext)) return { type: "rbx", fileId: d.file_id, size: d.file_size || 0, fname: base, ext };
  if (/^(png|jpe?g|webp)$/.test(ext) || /^image\/(png|jpeg|webp)$/.test(mime)) return { type: "image", fileId: d.file_id, size: d.file_size || 0, fname: base };
  return null;
}
function bump(u, kind) {
  rollStats();
  usageOf(u)[kind]++;
  u.total = u.total || blankCount();
  u.total[kind] = (u.total[kind] || 0) + 1;
  u.lastAt = Date.now();
  S.stats[kind] = (S.stats[kind] || 0) + 1;
  const tk = "total" + capK(kind);
  S.stats[tk] = (S.stats[tk] || 0) + 1;
}
async function startMedia(chat, u, id, kind, md, name) {
  if (!u.robloxId || !u.apiKey) { await send(chat, T.needLogin()); return; }
  if (kind === "upload" ? md.type !== "rbx" : md.type !== "image") {
    await send(chat, kind === "upload" ? "File ini bukan .rbxm atau .rbxmx. Kirim file model atau animasi dari Roblox Studio (Save to File)." : "Itu bukan gambar. Kirim PNG, JPG, atau WebP untuk /" + kind + ".", { reply_markup: PEND_KB });
    return;
  }
  const maxB = Math.min(kind === "upload" ? MEDIA_RBX_MAX : MEDIA_IMG_MAX, clamp(S.cfg.maxMb, 1, 20, 15) * 1048576);
  if (md.size && md.size > maxB) { await send(chat, "File terlalu besar. Batas " + Math.round(maxB / 1048576) + " MB.", { reply_markup: PEND_KB }); return; }
  const deny = checkLimit(u, kind, id);
  if (deny) { await send(chat, esc(deny)); return; }
  if (E.queue.length >= MAX_QUEUE) { await send(chat, "Antrean bot sedang penuh. Coba lagi beberapa menit lagi."); return; }
  u.busy = true; u.pend = null; u.pendImg = null;
  E.queue.push({ kind, chat, id, u, md, maxBytes: maxB, name: cleanName(name, ({ mesh: "Mesh ", sky: "Sky ", upload: "Model " }[kind]) + hhmm()) });
  renderStatus();
  pump();
}
async function runMedia(j) {
  const { u, chat, kind } = j;
  let msg = null, last = 0;
  const title = { mesh: "Image to Mesh", sky: "SkyBox 360", upload: "Upload RBXM" }[kind];
  const upd = (t, kb) => (msg ? edit(chat, msg, "<b>" + title + "</b>\n" + esc(j.name) + "\n" + t, kb ? { reply_markup: kb } : undefined).catch(() => {}) : Promise.resolve());
  const soft = (t) => { if (Date.now() - last > 2500) { last = Date.now(); upd(t); } };   // progres: jangan terlalu sering edit
  const left = () => (isOwnerId(j.id) ? "tanpa limit" : Math.max(0, limitOf(kind, u) - usageOf(u)[kind]) + " lagi hari ini");
  try {
    msg = await send(chat, "<b>" + title + "</b>\n" + esc(j.name) + "\nMengunduh file...");
    const blob = await downloadTg(j.md.fileId, j.maxBytes);
    const M = await loadMedia();

    if (kind === "mesh") {
      await upd("Membentuk mesh 3D dari siluet gambar...");
      const mesh = await M.makeMeshGlb(blob, j.name);
      if (mesh.blob.size > MEDIA_RBX_MAX) throw new Error("Hasil mesh terlalu besar (" + (mesh.blob.size / 1048576).toFixed(1) + " MB). Pakai gambar yang lebih sederhana.");
      await upd("Mesh jadi (" + mesh.triangles.toLocaleString("id-ID") + " segitiga). Mengunggah ke Roblox...");
      const up = await robloxUpload(u, { blob: mesh.blob, filename: safeBase(j.name, "mesh") + ".glb", mime: "model/gltf-binary", assetType: "Model", name: j.name });
      bump(u, "mesh"); pushHist(u, "mesh", j.name, up.assetId, 1);
      addLog("mesh", "Mesh " + (up.assetId ? "berhasil: " + j.name + " (" + up.assetId + ")" : "terkirim: " + j.name), j.id);
      await upd((up.assetId ? "<b>Berhasil</b>\nAsset ID (Model): <code>" + esc(up.assetId) + "</code>" : "<b>Terkirim</b>\nMasih diproses Roblox. Cek Creator Hub atau /riwayat.") +
        "\nSegitiga: " + mesh.triangles.toLocaleString("id-ID") + " | Kontur: " + mesh.width + " x " + mesh.height + (mesh.over ? "\nCatatan: segitiga masih di atas target optimasi, gambar terlalu rumit." : "") +
        "\nRoblox mengimpor file GLB sebagai Model berisi MeshPart (putih polos, tanpa tekstur).\n\nSisa mesh: " + left(), MEDIA_DONE_KB(kind));
    } else if (kind === "sky") {
      await upd("Membuat 6 sisi SkyBox 1024 x 1024...");
      const faces = await M.makeSkyFaces(blob, 1024, (i, f) => soft("Membuat sisi " + Math.min(6, i + 1) + " dari 6 (" + Math.round(f * 100) + "%)..."));
      const rows = faces.map((f) => ({ key: f.key, st: "menunggu", id: "" }));
      let chain = Promise.resolve();
      const view = (t) => rows.map((r) => r.key + ": " + r.st).join("\n") + (t ? "\n\n" + t : "");
      const push = (t) => { chain = chain.then(() => upd(view(t))); return chain; };
      await push("Mengunggah 6 sisi ke Roblox...");
      let next = 0, bad = 0;
      const worker = async () => {
        while (next < faces.length) {
          const i = next++, r = rows[i];
          r.st = "mengunggah...";
          try {
            let up = null, err = null;
            for (let t = 0; t < 2 && !up; t++) {
              try { up = await robloxUpload(u, { blob: faces[i].blob, filename: "Skybox_" + r.key + ".png", mime: "image/png", assetType: "Decal", name: ("Sky " + r.key).slice(0, 30), speed: 2 }); }
              catch (e) { err = e; if (t === 0) await sleep(1500); }
            }
            if (!up) throw err || new Error("Upload gagal.");
            r.id = up.assetId || "";
            r.st = up.assetId ? "selesai, ID: " + up.assetId : "terkirim, masih diproses Roblox";
          } catch (e) { bad++; r.st = "gagal: " + esc(maskKey(e && e.message, u).slice(0, 110)); }
          await push("Mengunggah 6 sisi ke Roblox...");
        }
      };
      await Promise.all([worker(), worker()]);
      await chain;
      const ids = {}; rows.forEach((r) => { if (r.id) ids[r.key] = r.id; });
      const allIds = rows.every((r) => r.id);
      if (bad) throw new Error("Ada sisi yang gagal diunggah:\n" + rows.filter((r) => r.st.indexOf("gagal") === 0).map((r) => r.key + " " + r.st).join("\n"));
      bump(u, "sky");
      addLog("sky", "SkyBox " + (allIds ? "berhasil: " : "terkirim: ") + j.name, j.id);
      if (allIds) {
        await tgFile("sendDocument", { chat_id: chat, caption: "Script SkyBox. Jalankan di Roblox Studio: View > Command Bar." }, "document", new Blob([M.skyScript(ids)], { type: "text/plain" }), safeBase(j.name, "skybox") + "_skybox.lua").catch((e) => addLog("gagal", "Kirim script SkyBox gagal: " + maskKey(e && e.message, u), j.id));
      }
      await upd((allIds ? "<b>SkyBox berhasil</b>\n" : "<b>SkyBox terkirim</b>\nBeberapa sisi masih diproses Roblox, script belum dibuat. Cek Creator Hub.\n") +
        rows.map((r) => "Skybox" + ({ Front: "Ft", Back: "Bk", Left: "Lf", Right: "Rt", Top: "Up", Bottom: "Dn" }[r.key]) + ": " + (r.id ? "<code>rbxassetid://" + esc(r.id) + "</code>" : "belum ada ID")).join("\n") +
        (allIds ? "\n\nScript Command Bar dikirim sebagai file .lua." : "") + "\n\nSisa SkyBox: " + left(), MEDIA_DONE_KB(kind));
    } else {
      const det = M.detectRbx(await blob.arrayBuffer());
      if (!det.ok) throw new Error(det.reason);
      const label = det.type === "Animation" ? "Animasi (KeyframeSequence)" : "Model";
      await upd("Terdeteksi: " + label + " (" + (det.format === "xml" ? ".rbxmx" : ".rbxm") + "). Mengunggah ke Roblox...");
      const up = await robloxUpload(u, { blob, filename: safeBase(j.md.fname || j.name, "model") + (det.format === "xml" ? ".rbxmx" : ".rbxm"), mime: "model/x-rbxm", assetType: det.type, name: j.name });
      bump(u, "upload"); pushHist(u, det.type === "Animation" ? "animasi" : "model", j.name, up.assetId, 1);
      addLog("upload", (det.type === "Animation" ? "Animasi " : "Model ") + (up.assetId ? "berhasil: " + j.name + " (" + up.assetId + ")" : "terkirim: " + j.name), j.id);
      await upd((up.assetId ? "<b>Berhasil</b>\nTipe: " + label + "\nAsset ID: <code>" + esc(up.assetId) + "</code>" : "<b>Terkirim</b>\nTipe: " + label + "\nMasih diproses Roblox. Cek Creator Hub atau /riwayat.") +
        (det.type === "Animation" ? "\nDipakai di Roblox: <code>rbxassetid://" + esc(up.assetId || "ID") + "</code>" : "") + "\n\nSisa upload: " + left(), MEDIA_DONE_KB(kind));
    }
  } catch (e) {
    const reason = maskKey(e && e.message, u) || "Terjadi kesalahan.";
    addLog("gagal", title + " gagal: " + reason.split("\n")[0], j.id);
    if (msg) await upd("<b>Gagal</b>\n" + esc(reason) + "\n\nLimit kamu tidak berkurang.", MEDIA_DONE_KB(kind)); else send(chat, "<b>Gagal</b>\n" + esc(reason)).catch(() => {});
  } finally { u.busy = false; save(); renderUsers(); renderStats(); }
}

function startObfus(chat, u, id, src, name) {
  const deny = checkLimit(u, "obfus", id);
  if (deny) return send(chat, esc(deny));
  if (E.queue.length >= MAX_QUEUE) return send(chat, "Antrean bot sedang penuh. Coba lagi beberapa menit lagi.");
  u.busy = true; u.pend = null;
  E.queue.push(Object.assign({ kind: "obfus", chat, id, u, name, maxBytes: Math.min(OBFUS_MAX_BYTES, clamp(S.cfg.maxMb, 1, 20, 15) * 1048576) }, src));
  renderStatus();
  pump();
}
async function runObfus(j) {
  const { u, chat } = j;
  let msg = null;
  const upd = (t, kb) => (msg ? edit(chat, msg, t, kb ? { reply_markup: kb } : undefined).catch(() => {}) : Promise.resolve());
  try {
    msg = await send(chat, "<b>Diterima</b>\n" + esc(j.name) + "\n" + (j.fileId ? "Mengunduh file..." : "Memproses kode..."));
    let code = j.text;
    if (j.fileId) code = await (await downloadTg(j.fileId, j.maxBytes)).text();
    code = String(code || "").replace(/^\uFEFF/, "");
    if (code.length > OBFUS_MAX_BYTES) throw new Error("Kode terlalu besar (maksimal 2 MB).");
    await upd("<b>Memproses</b>\n" + esc(j.name) + "\nMengobfuscate kode...");
    let out;
    try { out = obfuscate(code); } catch (e) { throw new Error(e && e.message ? e.message : "Kode tidak bisa diproses."); }
    const base = String(j.name || "obfuscated").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "obfuscated";
    await tgFile("sendDocument", { chat_id: chat, caption: "Hasil obfuscation. Uji dulu di Roblox Studio." }, "document", new Blob([out], { type: "text/plain" }), base + "_obf.lua");
    rollStats();
    const use = usageOf(u);
    use.obfus++; u.total.obfus = (u.total.obfus || 0) + 1; u.lastAt = Date.now(); S.stats.obfus++; S.stats.totalObfus++;
    addLog("obfus", "Obfuscation berhasil: " + j.name + " (" + code.length + " ke " + out.length + " karakter)", j.id);
    const left = isOwnerId(j.id) ? "tanpa limit" : Math.max(0, limitOf("obfus", u) - use.obfus) + " lagi hari ini";
    await upd("<b>Obfuscation selesai</b>\nNama: " + esc(j.name) + "\nUkuran: " + code.length.toLocaleString("id-ID") + " ke " + out.length.toLocaleString("id-ID") + " karakter\nHasil dikirim sebagai file .lua.\nMode ringan: nama variabel lokal disamarkan dan kode dirapikan, tidak dienkripsi.\n\nSisa obfuscation: " + left, OBFUS_DONE_KB);
  } catch (e) {
    const reason = maskKey(e && e.message, u) || "Terjadi kesalahan.";
    addLog("gagal", "Obfuscation gagal: " + reason, j.id);
    if (msg) await upd("<b>Gagal</b>\n" + esc(j.name) + "\n" + esc(reason) + "\n\nLimit kamu tidak berkurang.", OBFUS_DONE_KB); else send(chat, "<b>Gagal</b>\n" + esc(reason)).catch(() => {});
  } finally { u.busy = false; save(); renderUsers(); renderStats(); }
}
function fmtTime(t) { const d = new Date(t + WIB_MS); return String(d.getUTCDate()).padStart(2, "0") + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + " " + String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0") + " WIB"; }

async function onMessage(m) {
  if (!m || !m.from || m.from.is_bot || !m.chat) return;
  const chat = m.chat.id, text = String(m.text || "").trim();
  const cm = /^\/([A-Za-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text);
  const cmd = cm ? cm[1].toLowerCase() : "";
  if (cmd === "userid" || cmd === "id") {
    await ui(m, "<b>ID Telegram kamu</b>\n<code>" + esc(m.from.id) + "</code>" + (m.from.username ? "\nUsername: @" + esc(m.from.username) : "") + (m.chat.type !== "private" ? "\nID chat ini: <code>" + esc(m.chat.id) + "</code>" : "") + "\n\nKirim ID ini ke owner untuk menambah limit.", BACK_KB);
    return;
  }
  if (m.chat.type !== "private") {
    if (cmd) { if (cmd === "roblox") tg("deleteMessage", { chat_id: chat, message_id: m.message_id }).catch(() => {}); await send(chat, T.privateOnly()); }
    return;
  }
  const u = getUser(m.from), id = String(m.from.id), owner = isOwnerId(id);
  if (u.banned && !owner) { await send(chat, "Akses kamu ke bot ini dibatasi oleh owner."); return; }
  if (!S.cfg.open && !owner) { await send(chat, "Bot sedang ditutup oleh owner. Coba lagi nanti."); return; }
  const stale = Date.now() / 1000 - m.date > MAX_AGE_S;

  if (cmd === "menu") { u.pend = null; await ui(m, "<b>BAXDEV Bot</b>\nPilih menu di bawah.", MENU_KB); return; }
  if (cmd === "start") { u.pend = null; await ui(m, T.start(), MENU_KB); return; }
  if (cmd === "help" || cmd === "bantuan") { u.pend = null; await ui(m, T.help(), MENU_KB); return; }
  if (cmd === "ping") { await ui(m, "Pong. Bot aktif" + (E.startedAt ? " selama " + fmtUp(Date.now() - E.startedAt) : "") + ".", REFRESH_KB("ping")); return; }
  if (cmd === "batal") {
    const qi = E.queue.findIndex((j) => j.u === u);
    if (qi > -1) { E.queue.splice(qi, 1); u.busy = false; renderStatus(); }
    const had = !!u.pend || !!u.sel || qi > -1; u.pend = null; u.sel = null;
    await ui(m, had ? "Dibatalkan." : "Tidak ada perintah yang menunggu. Proses yang sudah berjalan tidak bisa dibatalkan.", BACK_KB); return;
  }
  if (cmd === "antrean") { await ui(m, "<b>Antrean bot</b>\nSedang berjalan: " + E.active + "\nMenunggu: " + E.queue.length + "\nProses kamu: " + (u.busy ? "ada yang berjalan atau mengantre" : "tidak ada"), REFRESH_KB("antrean")); return; }
  if (cmd === "akun") {
    await ui(m, "<b>Akun Roblox</b>\n" + (u.robloxId ? esc(u.robloxName || "-") + " (" + esc(u.robloxId) + ")\nAPI key: tersimpan di bot\n\nKirim /logout untuk menghapus." : "Belum diatur.\nKirim: <code>/roblox ID_atau_username API_KEY</code>"), BACK_KB); return;
  }
  if (cmd === "library" || cmd === "txt") {
    const items = [], seen = new Set();
    (Array.isArray(u.lib) ? u.lib : []).concat((Array.isArray(u.hist) ? u.hist : []).slice().reverse().filter((x) => x.assetId && x.kind === "musik").map((x) => ({ n: x.name, id: x.assetId, sp: x.sp }))).forEach((x) => {
      if (!x || !x.id || seen.has(String(x.id))) return; seen.add(String(x.id)); items.push(x);
    });
    if (!items.length) { await ui(m, "<b>Library</b>\nBelum ada musik berhasil diupload lewat bot ini. Upload dulu lewat /audio atau /blastaudio.", BACK_KB); return; }
    const txt = "\ufeff" + items.map((x) => String(x.n || "Tanpa nama").replace(/[\r\n]+/g, " ").trim() + " = " + x.id + " | speed " + spdLabel(clamp(x.sp, 1, 4, 1))).join("\r\n") + "\r\n";
    try {
      await tgFile("sendDocument", { chat_id: chat, caption: "Library kamu: " + items.length + " musik (format: judul = ID | speed)." }, "document", new Blob([txt], { type: "text/plain" }), "library-judul-id.txt");
    } catch (e) { await send(chat, "Gagal mengirim file library: " + esc(maskKey(e && e.message, u))); }
    return;
  }
  if (cmd === "riwayat") {
    const h = Array.isArray(u.hist) ? u.hist : [];
    const okH = h.filter((x) => x.assetId), pendH = h.filter((x) => !x.assetId);
    let t = "<b>Riwayat upload</b>";
    if (!h.length) t += "\nBelum ada upload.";
    else {
      if (okH.length) {
        t += "\nID yang berhasil (ketuk ID untuk menyalin):\n" + okH.map((x, i) => (i + 1) + ". " + esc(x.kind) + " | " + esc(x.name || "-") + (x.sp ? " | " + spdLabel(x.sp) : "") + "\n    <code>" + esc(x.assetId) + "</code> | " + fmtTime(x.t)).join("\n");
        t += "\n\nSemua ID:\n<code>" + okH.map((x) => esc(x.assetId)).join("\n") + "</code>";
      } else t += "\nBelum ada upload yang berhasil dengan ID.";
      if (pendH.length) t += "\n\nMasih diproses Roblox (cek Creator Hub):\n" + pendH.map((x) => "- " + esc(x.name || "-") + " | " + fmtTime(x.t)).join("\n");
    }
    await ui(m, t, REFRESH_KB("riwayat")); return;
  }
  if (cmd === "mesh" || cmd === "sky" || cmd === "upload") {
    if (!u.robloxId || !u.apiKey) { await send(chat, T.needLogin()); return; }
    u.pend = { mode: cmd, at: Date.now() };
    const intro = {
      mesh: "<b>Image to Mesh</b>\nKirim gambar sekarang. Bot membentuk mesh 3D putih polos dari siluet gambar lalu mengunggahnya ke Roblox sebagai Model.\n\nPaling bagus: PNG transparan, atau gambar dengan latar polos (latar dihapus otomatis). Kirim sebagai File (bukan Foto) supaya transparansi dan detail terjaga. Caption gambar dipakai sebagai nama.",
      sky: "<b>SkyBox 360</b>\nKirim gambar panorama 360 (equirectangular, rasio 2:1). Bot membuat 6 sisi 1024 x 1024, mengunggahnya ke Roblox sebagai Decal, lalu mengirim script Command Bar untuk memasang SkyBox.\n\nKirim sebagai File (bukan Foto) supaya kualitas tidak turun. Caption gambar dipakai sebagai nama.",
      upload: "<b>Upload RBXM / Animasi</b>\nKirim file .rbxm atau .rbxmx. Bot mendeteksi isinya: KeyframeSequence diunggah sebagai Animasi, selain itu sebagai Model.\n\nCaption file dipakai sebagai nama."
    }[cmd];
    await ui(m, intro, PEND_KB); return;
  }
  if (cmd === "imgmesh" || cmd === "imgsky") {
    const pi = u.pendImg && Date.now() - u.pendImg.at < 600000 ? u.pendImg : null;
    if (!pi) { await ui(m, "Gambar tadi sudah kedaluwarsa. Kirim ulang gambarnya, atau mulai dari /mesh atau /sky.", BACK_KB); return; }
    await startMedia(chat, u, id, cmd === "imgmesh" ? "mesh" : "sky", pi.md, pi.name); return;
  }
  if (cmd === "obfus" || cmd === "obfuscate" || cmd === "obfuscation") {
    const inline = cm && cm[2] ? String(cm[2]).trim() : "";
    if (inline) { if (stale) { await send(chat, "Pesan ini dikirim saat bot sedang offline. Kirim ulang kodenya."); return; } await startObfus(chat, u, id, { text: inline }, "Kode " + hhmm()); return; }
    u.pend = { mode: "obfus", at: Date.now() };
    await ui(m, "<b>Obfuscation Lua</b>\nKirim kode Lua / Luau sekarang, sebagai teks atau file .lua / .txt (file lebih aman untuk kode panjang). Hasilnya dikirim balik sebagai file .lua.\n\nMode ringan: nama variabel lokal disamarkan dan kode dirapikan, tidak dienkripsi. Uji hasilnya di Roblox Studio dulu.", PEND_KB); return;
  }
  if (cmd === "audio") {
    const links = extractLinks(cm && cm[2] || "");
    if (links.length) { await startLinks(chat, u, id, links, links.length > 1); return; }
    u.pend = { mode: "audio", at: Date.now() };
    await ui(m, "<b>Upload Audio</b>\nKirim link YouTube sekarang. Hasilnya diconvert jadi audio dan diunggah ke akun Roblox kamu.", PEND_KB); return;
  }
  if (cmd === "blastaudio" || cmd === "blast") {
    const links = extractLinks(cm && cm[2] || "");
    if (links.length) { await startLinks(chat, u, id, links, true); return; }
    u.pend = { mode: "blast", at: Date.now() };
    await ui(m, "<b>Blast Audio</b>\nKirim beberapa link YouTube, satu link per baris (maksimal " + BLAST_CAP(id) + " per perintah). Bisa juga langsung: <code>/blastaudio</code> lalu link di baris berikutnya.", PEND_KB); return;
  }
  if (cmd === "status") { await ui(m, T.status(u, id), REFRESH_KB("status")); save(); return; }
  if (cmd === "logout") { delete u.robloxId; delete u.robloxName; delete u.apiKey; save(); addLog("akun", "Logout: " + u.name, id); await send(chat, "Akun Roblox dan API key kamu sudah dihapus dari bot.", { reply_markup: BACK_KB }); return; }
  if (cmd === "roblox") { await cmdRoblox(chat, m, u, cm[2] || ""); return; }
  if (cmd) { await send(chat, "Perintah tidak dikenal. Kirim /help untuk bantuan."); return; }

  const pendMode = u.pend && Date.now() - u.pend.at < 300000 ? u.pend.mode : "";
  if (!pendMode) u.pend = null;
  const luaDoc = luaDocInfo(m);
  // Mode obfuscation: teks apa pun dianggap kode (termasuk yang berisi link), file .lua/.txt diunduh dulu.
  if ((luaDoc && MEDIA_MODES.indexOf(pendMode) < 0) || (pendMode === "obfus" && text)) {
    if (stale) { await send(chat, "Pesan ini dikirim saat bot sedang offline. Kirim ulang kode atau file-nya."); return; }
    if (luaDoc) {
      const f = luaDoc.file, maxB = Math.min(OBFUS_MAX_BYTES, clamp(S.cfg.maxMb, 1, 20, 15) * 1048576);
      if (f.file_size && f.file_size > maxB) { await send(chat, "File terlalu besar. Batas " + (maxB / 1048576).toFixed(0) + " MB untuk kode Lua."); return; }
      await startObfus(chat, u, id, { fileId: f.file_id }, cleanName(m.caption || luaDoc.name, "Kode " + hhmm()));
    } else await startObfus(chat, u, id, { text }, "Kode " + hhmm());
    return;
  }
  // Gambar atau file rbxm: dari perintah di caption, dari mode /mesh /sky /upload yang menunggu, atau (rbxm) langsung.
  const md = mediaOf(m);
  if (md) {
    if (stale) { await send(chat, "Pesan ini dikirim saat bot sedang offline. Kirim ulang file-nya."); return; }
    const capM = m.caption ? /^\/([A-Za-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(String(m.caption).trim()) : null;
    const capCmd = capM ? capM[1].toLowerCase() : "";
    const label = capM ? String(capM[2] || "").trim() : String(m.caption || "").trim();
    let kind = MEDIA_MODES.indexOf(capCmd) > -1 ? capCmd : MEDIA_MODES.indexOf(pendMode) > -1 ? pendMode : "";
    const nm = label || md.fname;
    if (!kind && md.type === "rbx") kind = "upload";   // file rbxm tanpa perintah: langsung upload dengan deteksi otomatis
    if (kind) { await startMedia(chat, u, id, kind, md, nm); return; }
    if (md.type === "image") {
      u.pendImg = { md, name: nm, at: Date.now() };
      await send(chat, "<b>Gambar diterima</b>\nMau dijadikan apa?\n\nMesh: gambar jadi model 3D (PNG transparan atau latar polos paling bagus).\nSkyBox: panorama 360 (rasio 2:1) jadi 6 sisi SkyBox.", { reply_markup: IMG_KB });
      return;
    }
  }
  const msgLinks = extractLinks(text);
  if (msgLinks.length && msgLinks.some(linkKind)) {
    if (stale) { await send(chat, "Pesan ini dikirim saat bot sedang offline. Kirim ulang link-nya."); return; }
    await startLinks(chat, u, id, msgLinks, msgLinks.filter(linkKind).length > 1 || pendMode === "blast");
    return;
  }
  if (msgLinks.length) { await send(chat, "Link itu tidak didukung. Bot ini hanya menerima link YouTube (TikTok tidak didukung).", { reply_markup: BACK_KB }); return; }
  if (pendMode && text) { await send(chat, MEDIA_MODES.indexOf(pendMode) > -1 ? MEDIA_HINT[pendMode] : "Kirim link YouTube.", { reply_markup: PEND_KB }); return; }
  if (text || m.sticker || m.video || m.voice || m.audio || m.photo || m.document) await send(chat, "Kirim link YouTube untuk upload musik, /mesh untuk gambar jadi mesh, /sky untuk panorama jadi SkyBox, /upload untuk file rbxm atau animasi, atau /obfus untuk obfuscation kode Lua. Ketik /menu untuk pilihan.", { reply_markup: MENU_KB });
}

async function cmdRoblox(chat, m, u, args) {
  const delMsg = tg("deleteMessage", { chat_id: chat, message_id: m.message_id }).then(() => true, () => false);   // jangan biarkan API key tertinggal di chat
  const parts = args.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) { await delMsg; await send(chat, "Format: <code>/roblox ID_atau_username API_KEY</code>\nContoh: <code>/roblox 123456789 abcDEF...</code>"); return; }
  const who = parts[0].replace(/^@/, "");
  const key = parts.slice(1).join("").replace(/[\s\u200B-\u200D\u2060\uFEFF\u00A0]/g, "");
  if (key.length < 20 || !/^[A-Za-z0-9+/=_.\-]+$/.test(key)) { await delMsg; await send(chat, "API key tidak terlihat valid. Salin utuh dari creator.roblox.com, Credentials."); return; }
  let robloxId, robloxName = "";
  if (/^\d{1,20}$/.test(who)) robloxId = who;
  else if (/^[A-Za-z0-9_]{3,20}$/.test(who)) {
    try { const r = await resolveUsername(who); robloxId = r.id; robloxName = r.name; }
    catch (e) { await delMsg; await send(chat, esc(e.message || "Username tidak ditemukan.")); return; }
  } else { await delMsg; await send(chat, "ID atau username Roblox tidak valid."); return; }
  u.robloxId = robloxId; u.robloxName = robloxName || u.robloxName || ""; u.apiKey = key;
  if (!robloxName) u.robloxName = "";
  save(true);
  const deleted = await delMsg;
  addLog("akun", "Login Roblox " + robloxId + ": " + u.name, String(m.from.id));
  await send(chat, "<b>Akun tersimpan</b>\nRoblox: " + (u.robloxName ? esc(u.robloxName) + " (" + esc(robloxId) + ")" : esc(robloxId)) +
    "\n" + (deleted ? "Pesan berisi API key sudah dihapus dari chat." : "Hapus sendiri pesan berisi API key tadi dari chat.") +
    "\n\nSekarang kirim link YouTube untuk upload musik.");
}

function pump() {
  while (E.active < MAX_ACTIVE && E.queue.length) {
    const j = E.queue.shift();
    E.active++;
    runJob(j).catch(() => {}).finally(() => { E.active--; renderStatus(); pump(); });
  }
  renderStatus();
}
async function runJob(j) {
  if (j.kind === "links") return runLinks(j);
  if (j.kind === "obfus") return runObfus(j);
  if (MEDIA_MODES.indexOf(j.kind) > -1) return runMedia(j);
}

/* ───────────── Tampilan owner ───────────── */
function setMsg(el, text, kind) { if (el) { el.textContent = text || ""; el.className = "msg" + (kind ? " " + kind : ""); } }
const fmtUp = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? h + " j " + m + " m" : m + " m " + (s % 60) + " d"; };
const fmtT = (ms) => new Date(ms).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function renderStatus() {
  const b = $("btBadge"); if (!b) return;
  const state = E.running ? (E.err ? "warn" : "ok") : "off";
  b.className = "badge " + (state === "ok" ? "ok" : state === "warn" ? "bad" : "off");
  b.textContent = E.running ? (E.err ? "Bermasalah" : "Aktif") : "Mati";
  $("btToggle").textContent = E.running ? "Hentikan bot" : "Mulai bot";
  $("btToggle").classList.toggle("danger", E.running);
  $("btToggle").classList.toggle("primary", !E.running);
  $("btMe").textContent = E.me ? "@" + E.me.username : "Belum terhubung";
  $("btUp").textContent = E.running ? fmtUp(Date.now() - E.startedAt) : "-";
  $("btQueue").textContent = E.active + " jalan, " + E.queue.length + " antre";
  if (E.err) setMsg($("btMsg"), E.err, "err");
  const nav = $("navBot"); if (nav) { nav.textContent = E.running ? "Aktif" : ""; nav.classList.toggle("hide", !E.running); }
}
function renderStats() {
  if (!$("btStUsers")) return;
  rollStats();
  const users = Object.values(S.users);
  $("btStUsers").textContent = users.filter((u) => u.robloxId).length;
  $("btStToday").textContent = KINDS.reduce((t, k) => t + (S.stats[k] || 0), 0);
  $("btStMusic").textContent = S.stats.totalMusic;
  $("btStObfus").textContent = S.stats.totalObfus || 0;
}
function renderUsers() {
  const box = $("btUsers"); if (!box) return;
  const q = ($("btUserSearch").value || "").trim().toLowerCase();
  const all = Object.values(S.users).sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0));
  const shown = all.filter((u) => !q || [u.id, u.name, u.username, u.robloxId, u.robloxName].some((x) => String(x || "").toLowerCase().indexOf(q) > -1));
  if (!shown.length) { box.innerHTML = '<div class="empty">' + (all.length ? "Tidak ada yang cocok." : "Belum ada pengguna bot.") + "</div>"; return; }
  box.innerHTML = shown.slice(0, 150).map((u) => {
    const use = usageOf(u), own = isOwnerId(u.id);
    const st = (u.banned ? '<span class="badge off">Diblokir</span>' : "") + (own ? '<span class="badge ok">Owner</span>' : "") + (u.busy ? '<span class="badge ok">Proses</span>' : "");
    return '<div class="item"><div><div class="id">' + esc(u.name) + (u.username ? " (@" + esc(u.username) + ")" : "") + st + "</div>" +
      '<div class="meta">Telegram ' + esc(u.id) + " | Roblox " + (u.robloxId ? esc(u.robloxName || "-") + " #" + esc(u.robloxId) : "belum login") + "</div>" +
      '<div class="meta">Hari ini: musik ' + use.music + ", obfuscation " + use.obfus + ", mesh " + use.mesh + ", sky " + use.sky + ", upload " + use.upload + (u.bonus && (u.bonus.music || u.bonus.obfus) ? " | Bonus: +" + (u.bonus.music || 0) + " musik, +" + (u.bonus.obfus || 0) + " obfuscation/hari" : "") + " | Total: musik " + (u.total.music || 0) + ", obfuscation " + (u.total.obfus || 0) + ", mesh " + (u.total.mesh || 0) + ", sky " + (u.total.sky || 0) + ", upload " + (u.total.upload || 0) + (u.seenAt ? " | " + esc(fmtT(u.seenAt)) : "") + "</div></div>" +
      '<div class="btns"><button class="btn small" type="button" data-bt="fill" data-id="' + esc(u.id) + '">Isi ID</button>' +
      (u.bonus && (u.bonus.music || u.bonus.obfus) ? '<button class="btn small" type="button" data-bt="nobonus" data-id="' + esc(u.id) + '">Hapus bonus</button>' : "") +
      '<button class="btn small" type="button" data-bt="reset" data-id="' + esc(u.id) + '">Reset limit</button>' +
      '<button class="btn small" type="button" data-bt="ban" data-id="' + esc(u.id) + '">' + (u.banned ? "Buka blokir" : "Blokir") + "</button>" +
      '<button class="btn danger" type="button" data-bt="del" data-id="' + esc(u.id) + '">Hapus</button></div></div>';
  }).join("");
}
function renderLog() {
  const box = $("btLog"); if (!box) return;
  if (!S.log.length) { box.innerHTML = '<div class="empty">Belum ada aktivitas.</div>'; return; }
  box.innerHTML = S.log.slice(0, 80).map((l) => '<div class="item"><div><div class="id">' + esc(l.text) + '</div><div class="meta">' + esc(l.kind) + " | " + esc(fmtT(l.t)) + (l.uid ? " | " + esc(l.uid) : "") + "</div></div></div>").join("");
}
function fillForm() {
  const c = S.cfg;
  $("btToken").value = c.token;
  if ($("btCloud")) $("btCloud").checked = !S.cloudOff;
  $("btOpen").checked = !!c.open; $("btAuto").checked = !!c.autoStart; $("btAwake").checked = !!c.keepAwake;
  $("btMusic").value = c.musicPerDay; $("btObfusLim").value = c.obfusPerDay; if ($("btMeshLim")) $("btMeshLim").value = c.meshPerDay; if ($("btSkyLim")) $("btSkyLim").value = c.skyPerDay; if ($("btUploadLim")) $("btUploadLim").value = c.uploadPerDay; $("btTotal").value = c.totalPerDay; $("btCool").value = c.cooldown; $("btMaxMb").value = c.maxMb;
  $("btOwnerIds").value = c.ownerIds; $("btWelcome").value = c.welcome;
  if ($("btPhotoUrl")) $("btPhotoUrl").value = c.photoUrl || "";
  renderPhotoState();
}
function saveCfg() {
  const c = S.cfg;
  c.open = $("btOpen").checked; c.autoStart = $("btAuto").checked; c.keepAwake = $("btAwake").checked;
  c.musicPerDay = clamp($("btMusic").value, 0, 100000, 3); c.obfusPerDay = clamp($("btObfusLim").value, 0, 100000, 10); if ($("btMeshLim")) c.meshPerDay = clamp($("btMeshLim").value, 0, 100000, 5); if ($("btSkyLim")) c.skyPerDay = clamp($("btSkyLim").value, 0, 100000, 3); if ($("btUploadLim")) c.uploadPerDay = clamp($("btUploadLim").value, 0, 100000, 10);
  c.totalPerDay = clamp($("btTotal").value, 1, 1e6, 300); c.cooldown = clamp($("btCool").value, 0, 3600, 20); c.maxMb = clamp($("btMaxMb").value, 1, 20, 15);
  c.ownerIds = String($("btOwnerIds").value || "").replace(/[^\d,\s]/g, "").trim(); c.welcome = String($("btWelcome").value || "").trim().slice(0, 300);
  save(true); fillForm();
  setMsg($("btCfgMsg"), "Pengaturan disimpan. Langsung berlaku untuk pesan berikutnya.", "ok");
  if (E.running && !c.keepAwake) releaseAwake(); else holdAwake();
}

/* ───────────── Foto bot (muncul di setiap pesan) ───────────── */
function renderPhotoState() {
  const el = $("btPhotoState"); if (!el) return;
  const c = S.cfg;
  el.textContent = c.photoCloud ? "Foto aktif: tersimpan di Firebase (" + fmtT(c.photoCloud) + "). Tidak butuh ID Telegram." : c.photoId ? "Foto aktif: hasil upload dari panel ini." : c.photoUrl ? "Foto aktif dari link: " + c.photoUrl.slice(0, 80) : "Belum ada foto. Pesan bot dikirim tanpa foto.";
}
function fileToJpeg(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      try {
        const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
        const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
        const cx = cv.getContext("2d"); cx.fillStyle = "#000"; cx.fillRect(0, 0, w, h); cx.drawImage(img, 0, 0, w, h);
        cv.toBlob((b) => { URL.revokeObjectURL(url); b ? resolve(b) : reject(new Error("Gambar tidak bisa diproses.")); }, "image/jpeg", quality || 0.9);
      } catch (e) { URL.revokeObjectURL(url); reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("File bukan gambar yang bisa dibaca (pakai JPG, PNG, atau WEBP).")); };
    img.src = url;
  });
}
async function savePhoto() {
  const msg = $("btPhotoMsg");
  const file = $("btPhotoFile") && $("btPhotoFile").files[0];
  const url = String($("btPhotoUrl").value || "").trim();
  if (!file && !url) { setMsg(msg, "Pilih file gambar atau isi link foto (https).", "err"); return; }
  if (file) {
    setMsg(msg, "Menyimpan foto ke Firebase...");
    try {
      if (S.cloudOff) throw new Error("Sinkron Firebase dimatikan. Aktifkan dulu di bagian Firebase.");
      let jpg = await fileToJpeg(file, 1024, 0.86);
      if (jpg.size > 450 * 1024) jpg = await fileToJpeg(file, 800, 0.78);
      if (jpg.size > 700 * 1024) throw new Error("Foto terlalu besar setelah dikompres. Pakai gambar yang lebih kecil.");
      const ts = Date.now();
      await cloudCall("PUT", { data: await blobToDataUrl(jpg), updatedAt: ts }, PHOTO_PATH);
      PHOTO.blob = jpg; PHOTO.fid = ""; PHOTO.ts = ts; PHOTO.tried = 0; photoBad = "";
      S.cfg.photoCloud = ts; S.cfg.photoId = ""; S.cfg.photoUrl = "";
      $("btPhotoFile").value = "";
      save(true); fillForm();
      setMsg(msg, "Foto tersimpan di Firebase dan langsung dipakai di semua pesan bot.", "ok");
    } catch (e) {
      setMsg(msg, /menolak akses|HTTP 40[13]/i.test(String(e.message)) ? "Firebase menolak: publish database.rules.json terbaru (ada node botphoto) lalu coba lagi." : "Gagal menyimpan foto: " + e.message, "err");
    }
    return;
  }
  if (!/^https:\/\/\S+$/i.test(url)) { setMsg(msg, "Link foto harus diawali https:// dan mengarah langsung ke gambar (JPG / PNG).", "err"); return; }
  S.cfg.photoUrl = url; S.cfg.photoId = ""; S.cfg.photoCloud = 0; PHOTO.blob = null; PHOTO.fid = ""; photoBad = "";
  save(true); fillForm();
  setMsg(msg, "Link foto disimpan. Kalau Telegram tidak bisa mengambilnya, bot otomatis kirim tanpa foto (lihat log).", "ok");
}
function clearPhoto() {
  const hadCloud = !!S.cfg.photoCloud;
  S.cfg.photoUrl = ""; S.cfg.photoId = ""; S.cfg.photoCloud = 0; PHOTO.blob = null; PHOTO.fid = ""; PHOTO.ts = 0; photoBad = "";
  if (hadCloud && !S.cloudOff) cloudCall("DELETE", null, PHOTO_PATH).catch(() => {});
  if ($("btPhotoFile")) $("btPhotoFile").value = "";
  save(true); fillForm();
  setMsg($("btPhotoMsg"), "Foto dihapus. Pesan bot dikirim tanpa foto.", "ok");
}
async function saveToken() {
  const t = String($("btToken").value || "").trim();
  if (!TOKEN_RE.test(t)) { setMsg($("btTokMsg"), "Format token tidak sesuai. Salin utuh dari BotFather.", "err"); return; }
  if (E.running && t !== S.cfg.token) stopBot("Token diganti, bot dihentikan");
  const prev = S.cfg.token;
  S.cfg.token = t;
  setMsg($("btTokMsg"), "Memeriksa token...");
  try {
    const me = await tg("getMe", {});
    save(true);
    setMsg($("btTokMsg"), "Token valid. Bot: @" + me.username + ". Tekan Mulai bot.", "ok");
    E.me = E.running ? E.me : me; renderStatus();
  } catch (e) {
    S.cfg.token = prev;
    setMsg($("btTokMsg"), e.code === 401 ? "Token ditolak Telegram." : "Gagal memeriksa token: " + e.message, "err");
  }
}
async function addLimit(remove) {
  const msg = $("btLimMsg");
  const id = String(($("btLimId").value || "").replace(/\s+/g, ""));
  if (!/^\d{5,15}$/.test(id)) { setMsg(msg, "ID Telegram harus berupa angka (5 sampai 15 digit). Pengguna bisa mengirim /userid ke bot.", "err"); return; }
  const u = newUser(id);
  if (remove) {
    delete u.bonus; save(true); renderUsers(); renderStats();
    setMsg(msg, "Bonus limit untuk " + id + " dihapus.", "ok"); return;
  }
  const mu = clamp($("btLimMusic").value, 0, 100000, 0), ob = clamp($("btLimObfus").value, 0, 100000, 0);
  if (!mu && !ob) { setMsg(msg, "Isi tambahan musik atau obfuscation minimal 1.", "err"); return; }
  const b = u.bonus || (u.bonus = { music: 0, obfus: 0 });
  b.music = Math.min(100000, (b.music || 0) + mu); b.obfus = Math.min(100000, (b.obfus || 0) + ob);
  save(true); renderUsers(); renderStats();
  addLog("limit", "Limit ditambah untuk " + u.name + " (" + id + "): +" + mu + " musik, +" + ob + " obfuscation. Total bonus: " + b.music + " musik, " + b.obfus + " obfuscation per hari");
  let note = "";
  if (E.running) {
    try { await send(id, "Owner menambah limit kamu: +" + mu + " musik, +" + ob + " obfuscation per hari.\nTotal limit sekarang: " + limitOf("music", u) + " musik, " + limitOf("obfus", u) + " obfuscation per hari."); note = " Pengguna sudah diberi tahu lewat bot."; }
    catch (e) { note = " Pengguna belum diberi tahu (dia belum pernah memulai chat dengan bot)."; }
  }
  setMsg(msg, "Bonus " + id + ": " + b.music + " musik, " + b.obfus + " obfuscation per hari (total limit " + limitOf("music", u) + " / " + limitOf("obfus", u) + ")." + note, "ok");
}
function userAction(act, id) {
  const u = S.users[id]; if (!u) return;
  if (act === "reset") { u.use = { day: wibDay(Date.now()), music: 0, obfus: 0 }; u.lastAt = 0; setMsg($("btUserMsg"), "Limit " + u.name + " direset.", "ok"); }
  else if (act === "fill") { const i = $("btLimId"); if (i) { i.value = id; i.scrollIntoView({ block: "center" }); } return; }
  else if (act === "nobonus") { delete u.bonus; setMsg($("btUserMsg"), "Bonus limit " + u.name + " dihapus.", "ok"); }
  else if (act === "ban") { u.banned = !u.banned; setMsg($("btUserMsg"), u.name + (u.banned ? " diblokir." : " dibuka blokirnya."), "ok"); }
  else if (act === "del") { if (!confirm("Hapus pengguna ini beserta API key yang tersimpan?")) return; delete S.users[id]; setMsg($("btUserMsg"), "Pengguna dihapus.", "ok"); }
  save(true); renderUsers(); renderStats();
}

function initUI() {
  if (!$("btToggle")) return;
  fillForm(); renderStatus(); renderStats(); renderUsers(); renderLog();
  if ($("btCloud")) {
    $("btCloud").addEventListener("change", () => { S.cloudOff = !$("btCloud").checked; if (S.cloudOff) cloudReady = false; save(true); if (!S.cloudOff) cloudSync(); else cloudMsg("Sinkron Firebase dimatikan.", ""); });
    $("btCloudPull").addEventListener("click", () => cloudForce("pull"));
    $("btCloudPush").addEventListener("click", () => cloudForce("push"));
  }
  $("btToggle").addEventListener("click", () => (E.running ? stopBot() : startBot()));
  $("btTokenSave").addEventListener("click", saveToken);
  $("btCfgSave").addEventListener("click", saveCfg);
  if ($("btPhotoSave")) { $("btPhotoSave").addEventListener("click", savePhoto); $("btPhotoClear").addEventListener("click", clearPhoto); }
  $("btUserSearch").addEventListener("input", renderUsers);
  if ($("btLimAdd")) { $("btLimAdd").addEventListener("click", () => addLimit(false)); $("btLimDel").addEventListener("click", () => addLimit(true)); }
  $("btUsers").addEventListener("click", (e) => { const b = e.target.closest("button[data-bt]"); if (b) userAction(b.dataset.bt, b.dataset.id); });
  $("btLogClear").addEventListener("click", () => { S.log = []; save(true); renderLog(); });
  $("btTokenShow").addEventListener("click", () => { const i = $("btToken"); const show = i.type === "password"; i.type = show ? "text" : "password"; $("btTokenShow").textContent = show ? "Sembunyikan" : "Tampilkan"; });
  $("btWipe").addEventListener("click", async () => {
    if (!confirm("Hapus SEMUA data bot di browser ini (token, pengguna, API key, log)? Salinan di Firebase juga dihapus. Bot akan dihentikan.")) return;
    stopBot("Data dihapus");
    clearTimeout(cloudTimer);
    if (!S.cloudOff) { try { await cloudCall("DELETE"); } catch (e) { /* abaikan */ } }
    cloudReady = false;
    try { localStorage.removeItem(KEY); } catch (e) { /* abaikan */ }
    S = loadState(); fillForm(); renderStatus(); renderStats(); renderUsers(); renderLog();
    setMsg($("btCfgMsg"), "Semua data bot dihapus.", "ok");
  });
  setInterval(() => { if (document.visibilityState === "visible") { renderStatus(); renderStats(); } }, 2000);
}
window.addEventListener("beforeunload", () => { unlock(); });
window.addEventListener("bxbot:logout", () => { if (E.running) stopBot("Owner logout, bot dihentikan"); });
window.addEventListener("bxbot:login", async () => { await cloudSync(); if (S.cfg.autoStart && TOKEN_RE.test(S.cfg.token) && !E.running) startBot(); });
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI); else initUI();
window.BXBOT = { start: startBot, stop: stopBot, state: () => S, engine: E, obfuscate };   // untuk debugging di console
