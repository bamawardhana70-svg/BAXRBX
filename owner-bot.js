// owner-bot.js: Bot Telegram untuk panel owner (/owner, menu "Bot Telegram").
// Seluruhnya jalan di browser owner: Telegram diambil lewat long polling (getUpdates), pengaturan dan data
// tersimpan di localStorage browser ini. Tidak ada server, VPS, atau webhook tambahan.
// Upload ke Roblox memakai endpoint situs sendiri (/api/roblox-upload) karena Roblox Open Cloud menolak
// panggilan langsung dari browser (CORS). Header X-BX-Bot + token owner membuat gerbang credit dilewati.
const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.164.1/build/three.module.js";
const KEY = "bxbot.v1";
const LOCK = "bxbot.lock";
const DAY_MS = 86400000, WIB_MS = 7 * 3600e3;
const wibDay = (t) => Math.floor((t + WIB_MS) / DAY_MS);
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (n, a, b, d) => { n = Number(n); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

/* ───────────── Data lokal ───────────── */
const DEF_CFG = {
  token: "", open: true, musicPerDay: 3, meshPerDay: 5, totalPerDay: 300, cooldown: 20, maxMb: 15, blastMax: 10,
  ownerIds: "", autoStart: false, keepAwake: true, welcome: "",
  mesh: { depth: 1, size: 6, smooth: 1.6, target: 10000, removeBg: true, tol: 48 }
};
function loadState() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { s = null; }
  s = s && typeof s === "object" ? s : {};
  s.cfg = Object.assign({}, DEF_CFG, s.cfg || {}, { mesh: Object.assign({}, DEF_CFG.mesh, (s.cfg && s.cfg.mesh) || {}) });
  s.users = s.users && typeof s.users === "object" ? s.users : {};
  s.stats = Object.assign({ day: 0, music: 0, mesh: 0, totalMusic: 0, totalMesh: 0 }, s.stats || {});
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
const CLOUD_PATH = "/botstate.json";
let cloudReady = false, cloudBusy = false, cloudTimer = 0, cloudRun = null;
const cloudMsg = (t, k) => setMsg($("btCloudMsg"), t, k);
const dbUrl = () => String((window.BAXDEV_FIREBASE && window.BAXDEV_FIREBASE.databaseURL) || "").replace(/\/+$/, "");
async function cloudCall(method, body) {
  const base = dbUrl();
  if (!base) throw new Error("Firebase belum dikonfigurasi.");
  const res = await fetch(base + CLOUD_PATH + "?auth=" + encodeURIComponent(await ownerToken()), { method, body: body == null ? undefined : JSON.stringify(body), cache: "no-store" });
  if (res.status === 401 || res.status === 403) throw new Error("Firebase menolak akses. Publish database.rules.json terbaru di Firebase dulu.");
  if (!res.ok) throw new Error("Firebase HTTP " + res.status);
  return res.json().catch(() => null);
}
function cloudSnapshot() {
  const users = {};
  for (const id in S.users) { const { apiKey, busy, pend, ...rest } = S.users[id]; users[id] = rest; }
  return { updatedAt: S.mod || Date.now(), cfg: S.cfg, users, stats: S.stats };
}
function applyRemote(r) {
  cloudBusy = true;
  try {
    S.cfg = Object.assign({}, DEF_CFG, r.cfg || {}, { mesh: Object.assign({}, DEF_CFG.mesh, (r.cfg && r.cfg.mesh) || {}) });
    const users = {};
    for (const id in (r.users || {})) {
      const ru = r.users[id] || {}, lu = S.users[id] || {};
      users[id] = Object.assign({}, ru, { id: String(id), total: Object.assign({ music: 0, mesh: 0 }, ru.total || {}), hist: Array.isArray(ru.hist) ? ru.hist : [] }, lu.apiKey ? { apiKey: lu.apiKey } : {});
    }
    for (const id in S.users) if (!users[id]) users[id] = S.users[id];   // pengguna yang baru ada di perangkat ini tetap dipertahankan
    S.users = users;
    if (r.stats && typeof r.stats === "object") S.stats = Object.assign({ day: 0, music: 0, mesh: 0, totalMusic: 0, totalMesh: 0 }, r.stats);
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
const send = (chat, text, extra) => tg("sendMessage", Object.assign({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true }, extra || {}));
const edit = (chat, id, text, extra) => tg("editMessageText", Object.assign({ chat_id: chat, message_id: id, text, parse_mode: "HTML", disable_web_page_preview: true }, extra || {}));
async function downloadTg(fileId, maxBytes) {
  const f = await tg("getFile", { file_id: fileId });
  if (!f || !f.file_path) throw new Error("File tidak bisa diambil dari Telegram.");
  if (f.file_size && f.file_size > maxBytes) throw new Error("File melebihi batas " + Math.round(maxBytes / 1048576) + " MB.");
  let res;
  try { res = await fetch("https://api.telegram.org/file/bot" + S.cfg.token + "/" + f.file_path); }
  catch (e) { throw new Error("Gagal mengunduh file dari Telegram. Cek koneksi internet owner."); }
  if (!res.ok) throw new Error("Telegram menolak unduhan file (HTTP " + res.status + ").");
  const blob = await res.blob();
  if (blob.size > maxBytes) throw new Error("File melebihi batas " + Math.round(maxBytes / 1048576) + " MB.");
  if (!blob.size) throw new Error("File kosong.");
  return blob;
}

/* ───────────── Mesh dari gambar (port dari tool Image to Mesh) ───────────── */
const MODEL3D_LADDER=[
  {bevel:null,face:null,tol:0},
  {bevel:6,face:7,tol:.2},
  {bevel:4,face:10,tol:.4},
  {bevel:3,face:14,tol:.7},
  {bevel:2,face:20,tol:1.1},
  {bevel:2,face:32,tol:1.6},
  {bevel:1,face:64,tol:2.4},
  {bevel:1,face:1e9,tol:3.5},
  {bevel:0,face:1e9,tol:5}
];
function removeModel3DBackground(context,width,height,tolerance) {
  const image=context.getImageData(0,0,width,height), data=image.data;
  const corners=[0,(width-1)*4,((height-1)*width)*4,(height*width-1)*4];
  if(corners.some(offset=>data[offset+3]<245)) return image;
  const background=[0,0,0];
  corners.forEach(offset=>{for(let c=0;c<3;c++) background[c]+=data[offset+c]/4});
  const near=corners.filter(offset=>{
    const r=data[offset]-background[0],g=data[offset+1]-background[1],b=data[offset+2]-background[2];
    return Math.sqrt(r*r+g*g+b*b)<=tolerance*1.8;
  }).length;
  if(near<3) return image;
  for(let offset=0;offset<data.length;offset+=4){
    if(data[offset+3]<245) continue;
    const r=data[offset]-background[0],g=data[offset+1]-background[1],b=data[offset+2]-background[2];
    if(Math.sqrt(r*r+g*g+b*b)<=tolerance) data[offset+3]=0;
  }
  return image;
}
function scanModel3DCanvas(canvas) {
  const context=canvas.getContext('2d',{willReadFrequently:true});
  const image=context.getImageData(0,0,canvas.width,canvas.height), data=image.data;
  let filled=0,boundary=0,minX=canvas.width,minY=canvas.height,maxX=-1,maxY=-1;
  const isSolid=(x,y)=>x>=0&&y>=0&&x<canvas.width&&y<canvas.height&&data[(y*canvas.width+x)*4+3]>=16;
  for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) if(isSolid(x,y)){
    filled++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
    if(!isSolid(x,y-1)) boundary++;if(!isSolid(x+1,y)) boundary++;
    if(!isSolid(x,y+1)) boundary++;if(!isSolid(x-1,y)) boundary++;
  }
  return {context,image,filled,boundary,triangles:filled*4+boundary*2,minX,minY,maxX,maxY};
}
function prepareModel3DGrid(bitmap,removeBg,tolerance,budget) {
  const maxDimension=budget<=6000?320:budget<=12000?448:640;
  const scale=Math.min(4,maxDimension/Math.max(bitmap.width,bitmap.height));
  const source=document.createElement('canvas');
  source.width=Math.max(1,Math.round(bitmap.width*scale));source.height=Math.max(1,Math.round(bitmap.height*scale));
  let context=source.getContext('2d',{willReadFrequently:true});
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(bitmap,0,0,source.width,source.height);
  if(removeBg) context.putImageData(removeModel3DBackground(context,source.width,source.height,tolerance),0,0);
  let scan=scanModel3DCanvas(source);
  if(!scan.filled) throw new Error('Siluet tidak ditemukan. Matikan hapus latar atau pilih gambar lain.');
  const crop=document.createElement('canvas');
  crop.width=scan.maxX-scan.minX+1;crop.height=scan.maxY-scan.minY+1;
  crop.getContext('2d',{willReadFrequently:true}).drawImage(source,scan.minX,scan.minY,crop.width,crop.height,0,0,crop.width,crop.height);
  const finalCanvas=crop,finalScan=scanModel3DCanvas(finalCanvas);
  if(!finalScan.filled) throw new Error('Gambar terlalu tipis untuk dibuat sebagai mesh.');
  const pixels=finalScan.image.data, mask=new Uint8Array(finalCanvas.width*finalCanvas.height);
  for(let i=0;i<mask.length;i++) mask[i]=pixels[i*4+3]>=16?1:0;
  return {width:finalCanvas.width,height:finalCanvas.height,pixels,mask,filled:finalScan.filled,triangles:finalScan.triangles};
}
function model3DContourArea(points) {
  let area=0;
  for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];area+=a[0]*b[1]-b[0]*a[1]}
  return area/2;
}
function model3DPointInPolygon(point,polygon) {
  let inside=false;
  for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[i],b=polygon[j];
    if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0]) inside=!inside;
  }
  return inside;
}
function simplifyModel3DContour(points) {
  return points.filter((point,index)=>{
    const prev=points[(index+points.length-1)%points.length],next=points[(index+1)%points.length];
    return Math.abs((point[0]-prev[0])*(next[1]-point[1])-(point[1]-prev[1])*(next[0]-point[0]))>1e-5;
  });
}
function simplifyModel3DClosedContour(points,tolerance) {
  const clean=simplifyModel3DContour(points);
  if(clean.length<9) return clean;
  let split=1,farthest=0;
  for(let i=1;i<clean.length;i++){
    const dx=clean[i][0]-clean[0][0],dy=clean[i][1]-clean[0][1],distance=dx*dx+dy*dy;
    if(distance>farthest){farthest=distance;split=i}
  }
  const reduce=contour=>{
    const keep=new Uint8Array(contour.length),stack=[[0,contour.length-1]],toleranceSquared=tolerance*tolerance;
    keep[0]=keep[contour.length-1]=1;
    while(stack.length){
      const [start,end]=stack.pop(),a=contour[start],b=contour[end];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
      let farIndex=-1,farDistance=toleranceSquared;
      for(let i=start+1;i<end;i++){
        const point=contour[i],t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;
        const px=point[0]-(a[0]+dx*t),py=point[1]-(a[1]+dy*t),distance=px*px+py*py;
        if(distance>farDistance){farDistance=distance;farIndex=i}
      }
      if(farIndex>=0){keep[farIndex]=1;stack.push([start,farIndex],[farIndex,end])}
    }
    return contour.filter((point,index)=>keep[index]);
  };
  const left=reduce(clean.slice(0,split+1));
  const right=reduce(clean.slice(split).concat([clean[0]]));
  const result=left.concat(right.slice(1,-1));
  return result.length>=4?result:clean;
}
function smoothModel3DContour(points,amount,extra=0) {
  let result=simplifyModel3DContour(points);
  const iterations=Math.max(1,Math.min(4,Math.round(amount*1.6)));
  for(let pass=0;pass<iterations;pass++){
    const next=[];
    for(let i=0;i<result.length;i++){
      const a=result[i],b=result[(i+1)%result.length];
      next.push([a[0]*.75+b[0]*.25,a[1]*.75+b[1]*.25],[a[0]*.25+b[0]*.75,a[1]*.25+b[1]*.75]);
    }
    result=next;
  }
  return result.length>=4?simplifyModel3DClosedContour(result,.35+amount*.25+extra):simplifyModel3DContour(points);
}
function traceModel3DContours(grid) {
  const edges=[],outgoing=new Map(),width=grid.width,height=grid.height;
  const solid=(x,y)=>x>=0&&y>=0&&x<width&&y<height&&grid.mask[y*width+x];
  const key=(x,y)=>y*(width+1)+x;
  const add=(x1,y1,x2,y2,direction)=>{
    const edge={x:x1,y:y1,start:key(x1,y1),end:key(x2,y2),direction,used:false},index=edges.length;
    edges.push(edge);
    if(!outgoing.has(edge.start)) outgoing.set(edge.start,[]);
    outgoing.get(edge.start).push(index);
  };
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) if(solid(x,y)){
    if(!solid(x,y-1)) add(x,y,x+1,y,0);
    if(!solid(x+1,y)) add(x+1,y,x+1,y+1,1);
    if(!solid(x,y+1)) add(x+1,y+1,x,y+1,2);
    if(!solid(x-1,y)) add(x,y+1,x,y,3);
  }
  const loops=[];
  for(let first=0;first<edges.length;first++){
    if(edges[first].used) continue;
    const points=[],start=edges[first].start;
    let current=first,closed=false;
    for(let guard=0;guard<=edges.length;guard++){
      const edge=edges[current];if(edge.used) break;
      edge.used=true;points.push([edge.x,edge.y]);
      if(edge.end===start){closed=true;break}
      const candidates=(outgoing.get(edge.end)||[]).filter(index=>!edges[index].used);
      if(!candidates.length) break;
      const priority={1:0,0:1,3:2,2:3};
      candidates.sort((a,b)=>priority[(edges[a].direction-edge.direction+4)%4]-priority[(edges[b].direction-edge.direction+4)%4]);
      current=candidates[0];
    }
    const contour=simplifyModel3DContour(points);
    const area=contour.length>=4?model3DContourArea(contour):0;
    if(closed&&contour.length>=4&&Math.abs(area)>.5) loops.push({points:contour,area});
  }
  return loops;
}
function buildModel3DGeometry(THREE,grid,P,model3dTune) {
  const loops=traceModel3DContours(grid),outers=loops.filter(loop=>loop.area>0).map(loop=>({...loop,holes:[]}));
  const holes=loops.filter(loop=>loop.area<0);
  for(const hole of holes){
    let parent=null;
    for(const outer of outers) if(model3DPointInPolygon(hole.points[0],outer.points)&&(!parent||Math.abs(outer.area)<Math.abs(parent.area))) parent=outer;
    if(parent) parent.holes.push(hole);
  }
  if(!outers.length) throw new Error('Tidak dapat menutup kontur gambar. Coba naikkan toleransi latar.');
  const size=P.size,unit=size/Math.max(grid.width,grid.height);
  const depth=P.depth,smoothness=P.smooth;
  const bevelThickness=Math.min(depth*.16,.18),bevelSize=unit*Math.min(1.25,.25+smoothness*.38);
  const partData=[];
  let vertexCount=0;
  const addPath=(path,points)=>{
    const smoothed=smoothModel3DContour(points,smoothness,model3dTune.tol||0),first=smoothed[0];
    path.moveTo((first[0]-grid.width/2)*unit,(grid.height/2-first[1])*unit);
    for(let i=1;i<smoothed.length;i++) path.lineTo((smoothed[i][0]-grid.width/2)*unit,(grid.height/2-smoothed[i][1])*unit);
    path.closePath();
  };
  for(const outer of outers){
    const shape=new THREE.Shape();addPath(shape,outer.points);
    for(const hole of outer.holes){const path=new THREE.Path();addPath(path,hole.points);shape.holes.push(path)}
    const bevelSeg=model3dTune.bevel==null?Math.max(8,Math.round(8+smoothness*4)):model3dTune.bevel,bt=bevelSeg>0?bevelThickness:0;
    const geometry=new THREE.ExtrudeGeometry(shape,{depth:Math.max(.01,depth-2*bt),steps:1,bevelEnabled:bevelSeg>0,bevelSegments:Math.max(1,bevelSeg),bevelThickness,bevelSize});
    geometry.translate(0,0,-depth/2+bt);
    const positions=geometry.attributes.position.array.slice(),normals=geometry.attributes.normal.array.slice();
    partData.push({positions,normals,groups:geometry.groups.map(group=>({...group,start:group.start+vertexCount}))});
    vertexCount+=positions.length/3;geometry.dispose();
  }
  const positions=new Float32Array(vertexCount*3),normals=new Float32Array(vertexCount*3),groups=[];
  let offset=0;
  for(const part of partData){positions.set(part.positions,offset*3);normals.set(part.normals,offset*3);groups.push(...part.groups);offset+=part.positions.length/3}
  const sideNormalSums=new Map();
  for(const group of groups) if(group.materialIndex===1) for(let vertex=group.start;vertex<group.start+group.count;vertex++){
    const offset=vertex*3,key=`${Math.round(positions[offset]*1e5)},${Math.round(positions[offset+1]*1e5)},${Math.round(positions[offset+2]*1e5)}`;
    const sum=sideNormalSums.get(key)||[0,0,0];
    sum[0]+=normals[offset];sum[1]+=normals[offset+1];sum[2]+=normals[offset+2];sideNormalSums.set(key,sum);
  }
  for(const group of groups) if(group.materialIndex===1) for(let vertex=group.start;vertex<group.start+group.count;vertex++){
    const offset=vertex*3,key=`${Math.round(positions[offset]*1e5)},${Math.round(positions[offset+1]*1e5)},${Math.round(positions[offset+2]*1e5)}`,sum=sideNormalSums.get(key),length=Math.hypot(sum[0],sum[1],sum[2])||1;
    normals[offset]=sum[0]/length;normals[offset+1]=sum[1]/length;normals[offset+2]=sum[2]/length;
  }
  const densePositions=[],denseNormals=[],denseGroups=[];
  const faceMaxEdge=model3dTune.face==null?(grid.width>=560?4:grid.width>=380?5:6):model3dTune.face;
  const readVertex=index=>({position:[positions[index*3],positions[index*3+1],positions[index*3+2]],normal:[normals[index*3],normals[index*3+1],normals[index*3+2]]});
  const appendVertex=vertex=>{densePositions.push(...vertex.position);denseNormals.push(...vertex.normal)};
  const middle=(a,b)=>{
    const normal=a.normal.map((value,index)=>value+b.normal[index]),length=Math.hypot(...normal)||1;
    return {position:a.position.map((value,index)=>(value+b.position[index])/2),normal:normal.map(value=>value/length)};
  };
  const edgeLength=(a,b)=>Math.hypot((a.position[0]-b.position[0])/unit,(a.position[1]-b.position[1])/unit);
  const subdivide=(a,b,c,depth=0)=>{
    const ab=edgeLength(a,b),bc=edgeLength(b,c),ca=edgeLength(c,a),longest=Math.max(ab,bc,ca);
    if(longest<=faceMaxEdge||depth>=12){appendVertex(a);appendVertex(b);appendVertex(c);return}
    if(ab>=bc&&ab>=ca){const m=middle(a,b);subdivide(a,m,c,depth+1);subdivide(m,b,c,depth+1)}
    else if(bc>=ca){const m=middle(b,c);subdivide(b,m,a,depth+1);subdivide(m,c,a,depth+1)}
    else {const m=middle(c,a);subdivide(c,m,b,depth+1);subdivide(m,a,b,depth+1)}
  };
  for(const group of groups){
    const start=densePositions.length/3;
    for(let vertex=group.start;vertex<group.start+group.count;vertex+=3){
      const a=readVertex(vertex),b=readVertex(vertex+1),c=readVertex(vertex+2);
      if(group.materialIndex===0) subdivide(a,b,c);
      else {appendVertex(a);appendVertex(b);appendVertex(c)}
    }
    const count=densePositions.length/3-start;
    if(count) denseGroups.push({start,count,materialIndex:group.materialIndex});
  }
  const finalPositions=new Float32Array(densePositions),finalNormals=new Float32Array(denseNormals),geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(finalPositions,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(finalNormals,3));
  denseGroups.forEach(group=>geometry.addGroup(group.start,group.count,group.materialIndex));
  geometry.computeBoundingSphere();
  return {geometry,positions:finalPositions,normals:finalNormals,groups:denseGroups};
}
function model3DCountTriangles(built) { return built.groups.reduce((sum,group)=>sum+group.count/3,0); }
let threePromise = null;
const loadThree = () => (threePromise = threePromise || import(THREE_URL).catch((e) => { threePromise = null; throw new Error("Library 3D tidak bisa dimuat (jsdelivr). Cek koneksi internet owner."); }));

// Cari langkah paling detail yang masih muat di target segitiga (pencarian biner pada tangga kualitas).
function optimizeMesh(THREE, grid, target, P) {
  const cache = new Map();
  const attempt = (step) => {
    if (!cache.has(step)) { const built = buildModel3DGeometry(THREE, grid, P, MODEL3D_LADDER[step]); cache.set(step, { step, built, triangles: model3DCountTriangles(built) }); }
    return cache.get(step);
  };
  let lo = 0, hi = MODEL3D_LADDER.length - 1, pick = attempt(0), over = false;
  if (pick.triangles > target) {
    const last = attempt(hi);
    if (last.triangles > target) { pick = last; over = true; }
    else { while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (attempt(mid).triangles <= target) hi = mid; else lo = mid; } pick = attempt(hi); }
  }
  for (const e of cache.values()) if (e !== pick) e.built.geometry && e.built.geometry.dispose && e.built.geometry.dispose();
  return { built: pick.built, triangles: pick.triangles, over };
}

// GLB (glTF biner) satu file: JSON + BIN. Mesh putih polos satu material, dengan indeks berurutan.
function buildGLB(built, name) {
  const pos = built.positions, nor = built.normals, vc = pos.length / 3;
  const Idx = vc <= 65535 ? Uint16Array : Uint32Array, idxComp = Idx === Uint16Array ? 5123 : 5125;
  const idx = new Idx(vc);
  for (let i = 0; i < vc; i++) idx[i] = i;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let a = 0; a < 3; a++) { const v = pos[i + a]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
  const posB = pos.byteLength, norB = nor.byteLength, idxB = idx.byteLength;
  const binLen = (posB + norB + idxB + 3) & ~3;
  const bin = new Uint8Array(binLen);
  bin.set(new Uint8Array(pos.buffer, pos.byteOffset, posB), 0);
  bin.set(new Uint8Array(nor.buffer, nor.byteOffset, norB), posB);
  bin.set(new Uint8Array(idx.buffer, idx.byteOffset, idxB), posB + norB);
  const gltf = {
    asset: { version: "2.0", generator: "baxdev telegram bot" }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: 4 }] }],
    materials: [{ name: "White mesh", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 }, doubleSided: true }],
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posB, target: 34962 },
      { buffer: 0, byteOffset: posB, byteLength: norB, target: 34962 },
      { buffer: 0, byteOffset: posB + norB, byteLength: idxB, target: 34963 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vc, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5126, count: vc, type: "VEC3" },
      { bufferView: 2, componentType: idxComp, count: vc, type: "SCALAR", min: [0], max: [vc - 1] }
    ]
  };
  let json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLen = (json.length + 3) & ~3;
  const jsonPad = new Uint8Array(jsonLen).fill(0x20);
  jsonPad.set(json);
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new ArrayBuffer(total), dv = new DataView(out), u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true); u8.set(jsonPad, 20);
  const o = 20 + jsonLen;
  dv.setUint32(o, binLen, true); dv.setUint32(o + 4, 0x004e4942, true); u8.set(bin, o + 8);
  return new Blob([out], { type: "model/gltf-binary" });
}

let meshChain = Promise.resolve();
const withMeshLock = (fn) => { const run = meshChain.then(fn, fn); meshChain = run.catch(() => {}); return run; };

async function makeMesh(blob, name) {
  const P = S.cfg.mesh, THREE = await loadThree();
  let bitmap;
  try { bitmap = await createImageBitmap(blob); } catch (e) { throw new Error("File gambar tidak bisa dibaca. Pakai PNG atau JPG."); }
  try {
    if (bitmap.width > 10000 || bitmap.height > 10000 || bitmap.width * bitmap.height > 40000000) throw new Error("Resolusi gambar terlalu besar (maks 40 megapiksel).");
    const grid = prepareModel3DGrid(bitmap, !!P.removeBg, clamp(P.tol, 12, 110, 48), 12000);
    const r = optimizeMesh(THREE, grid, clamp(P.target, 2000, 30000, 10000), { size: clamp(P.size, 2, 12, 6), depth: clamp(P.depth, 0.2, 3.5, 1), smooth: clamp(P.smooth, 0.3, 2.4, 1.6) });
    const base = String(name || "Mesh").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "Mesh";
    const glb = buildGLB(r.built, base);
    r.built.geometry && r.built.geometry.dispose && r.built.geometry.dispose();
    const unit = clamp(P.size, 2, 12, 6) / Math.max(grid.width, grid.height);
    return { glb, base, triangles: Math.round(r.triangles), over: r.over, w: grid.width * unit, h: grid.height * unit, d: clamp(P.depth, 0.2, 3.5, 1) };
  } finally { bitmap.close && bitmap.close(); }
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
  for (let i = 0; !assetId && data.pending && op && i < 20; i++) {
    await sleep(i < 3 ? 1000 : 2000);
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
const isOwnerId = (id) => String(S.cfg.ownerIds || "").split(/[\s,]+/).filter(Boolean).indexOf(String(id)) > -1;
function rollStats() { const d = wibDay(Date.now()); if (S.stats.day !== d) { S.stats.day = d; S.stats.music = 0; S.stats.mesh = 0; } }
function usageOf(u) { const d = wibDay(Date.now()); if (!u.use || u.use.day !== d) u.use = { day: d, music: 0, mesh: 0 }; return u.use; }
const limitOf = (kind, u) => (kind === "music" ? clamp(S.cfg.musicPerDay, 0, 100000, 3) : clamp(S.cfg.meshPerDay, 0, 100000, 5)) + (u && u.bonus ? clamp(u.bonus[kind], 0, 100000, 0) : 0);
function newUser(id) { id = String(id); return S.users[id] || (S.users[id] = { id, name: "Telegram " + id, username: "", regAt: Date.now(), total: { music: 0, mesh: 0 }, banned: false }); }
function checkLimit(u, kind, id) {
  if (u.busy) return "Masih ada proses yang berjalan. Tunggu selesai dulu.";
  if (isOwnerId(id)) return null;
  rollStats();
  const use = usageOf(u), lim = limitOf(kind, u), label = kind === "music" ? "musik" : "mesh";
  if (lim <= 0) return "Fitur " + label + " sedang dimatikan oleh owner.";
  const wait = clamp(S.cfg.cooldown, 0, 3600, 20) - (Date.now() - (u.lastAt || 0)) / 1000;
  if (wait > 0) return "Tunggu " + Math.ceil(wait) + " detik sebelum upload berikutnya.";
  if (use[kind] >= lim) return "Limit " + label + " hari ini sudah habis (" + use[kind] + "/" + lim + "). Reset tiap 00.00 WIB.";
  if (S.stats.music + S.stats.mesh >= clamp(S.cfg.totalPerDay, 1, 1e6, 300)) return "Kuota harian bot sudah penuh. Coba lagi besok.";
  return null;
}

/* ───────────── Pesan bot (tanpa emoji) ───────────── */
const T = {
  help: () =>
    "<b>BAXDEV Bot</b>\nUpload musik, blast audio dari link, dan ubah gambar jadi mesh Roblox langsung dari Telegram.\n\n" +
    "<b>Mulai</b>\n1. Kirim <code>/roblox ID_atau_username API_KEY</code>\n2. Pilih menu di bawah, atau langsung kirim file audio, link YouTube / TikTok, atau gambar\n\n" +
    "<b>Audio</b>\n/audio  kirim file audio atau link YouTube / TikTok\n/blastaudio  banyak link sekaligus (satu link per baris)\n\n" +
    "<b>Mesh</b>\n/mesh  ubah gambar jadi mesh Roblox\n\n" +
    "<b>Akun dan info</b>\n/roblox  simpan akun Roblox\n/akun  lihat akun tersimpan\n/status  sisa limit hari ini\n/riwayat  10 upload terakhir\n/antrean  cek antrean bot\n/userid  ambil ID Telegram kamu\n/ping  cek bot aktif\n/batal  batalkan perintah menunggu\n/logout  hapus akun dan API key kamu\n\n" +
    "Isi caption pada file untuk memberi nama aset. API key dipakai hanya untuk upload ke akun Roblox kamu, dan pesan /roblox otomatis dihapus dari chat." +
    (S.cfg.welcome ? "\n\n" + esc(S.cfg.welcome) : ""),
  needLogin: () => "Akun Roblox belum diatur.\nKirim: <code>/roblox ID_atau_username API_KEY</code>",
  privateOnly: () => "Gunakan bot ini lewat chat pribadi supaya API key kamu aman.",
  status: (u, id) => {
    rollStats();
    const use = usageOf(u), own = isOwnerId(id), m = limitOf("music", u), k = limitOf("mesh", u);
    return "<b>Status akun</b>\nRoblox: " + (u.robloxId ? esc(u.robloxName || "-") + " (" + esc(u.robloxId) + ")" : "belum diatur") +
      "\nMusik hari ini: " + use.music + (own ? " (tanpa limit)" : " dari " + m) +
      "\nMesh hari ini: " + use.mesh + (own ? " (tanpa limit)" : " dari " + k) +
      (u.bonus && (u.bonus.music || u.bonus.mesh) ? "\nBonus dari owner: +" + (u.bonus.music || 0) + " musik, +" + (u.bonus.mesh || 0) + " mesh per hari" : "") + "\nReset limit: tiap 00.00 WIB";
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
      { command: "audio", description: "Upload musik dari file atau link YouTube / TikTok" },
      { command: "blastaudio", description: "Upload banyak link sekaligus" },
      { command: "mesh", description: "Ubah gambar jadi mesh Roblox" },
      { command: "roblox", description: "Simpan akun: ID atau username, lalu API key" },
      { command: "akun", description: "Lihat akun Roblox tersimpan" },
      { command: "status", description: "Lihat sisa limit" },
      { command: "riwayat", description: "10 upload terakhir" },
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
  const u = S.users[id] || (S.users[id] = { id, regAt: Date.now(), total: { music: 0, mesh: 0 }, banned: false });
  u.name = [from.first_name, from.last_name].filter(Boolean).join(" ") || u.name || id;
  u.username = from.username || "";
  u.seenAt = Date.now();
  return u;
}
function audioInfo(m) {
  const mimeExt = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "audio/opus": "ogg", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/flac": "flac", "audio/x-flac": "flac", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac" };
  const a = m.audio || m.voice || m.document;
  if (!a) return null;
  const nameExt = (String(a.file_name || "").split(".").pop() || "").toLowerCase();
  let ext = /^[a-z0-9]{2,5}$/.test(nameExt) && a.file_name.indexOf(".") > -1 ? nameExt : "";
  if (!ext) ext = mimeExt[String(a.mime_type || "").toLowerCase()] || (m.voice ? "ogg" : "");
  if (m.document && !(String(a.mime_type || "").indexOf("audio/") === 0 || /^(mp3|ogg|oga|wav|flac|m4a|opus|aac)$/.test(ext))) return null;
  if (ext === "oga") ext = "ogg";
  return { file: a, ext, title: a.title || "" };
}
function imageInfo(m) {
  if (m.photo && m.photo.length) { const p = m.photo[m.photo.length - 1]; return { file: p, ext: "jpg", mime: "image/jpeg" }; }
  const d = m.document;
  if (d && /^image\/(png|jpeg|jpg|bmp|webp)$/i.test(d.mime_type || "")) return { file: d, ext: "img", mime: d.mime_type };
  return null;
}
const cleanName = (s, fb) => (String(s || "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 30)) || fb;
const hhmm = () => new Date().toTimeString().slice(0, 5).replace(":", "");

/* ───────────── Link YouTube / TikTok, riwayat, menu tombol ───────────── */
const MENU_CMDS = ["menu", "audio", "blastaudio", "mesh", "akun", "status", "riwayat", "antrean", "userid", "bantuan", "batal", "ping"];
const MENU_KB = { inline_keyboard: [
  [{ text: "Upload Audio", callback_data: "audio" }, { text: "Blast Audio", callback_data: "blastaudio" }],
  [{ text: "Gambar jadi Mesh", callback_data: "mesh" }, { text: "Akun Roblox", callback_data: "akun" }],
  [{ text: "Status Limit", callback_data: "status" }, { text: "Riwayat", callback_data: "riwayat" }],
  [{ text: "Antrean", callback_data: "antrean" }, { text: "ID Telegram", callback_data: "userid" }],
  [{ text: "Bantuan", callback_data: "bantuan" }]
] };
const kb1 = (t, c) => ({ text: t, callback_data: c });
const BACK_KB = { inline_keyboard: [[kb1("Kembali ke Menu", "menu")]] };
const PEND_KB = { inline_keyboard: [[kb1("Batal", "batal")], [kb1("Kembali ke Menu", "menu")]] };
const REFRESH_KB = (c) => ({ inline_keyboard: [[kb1("Segarkan", c), kb1("Menu", "menu")]] });
const DONE_KB = { inline_keyboard: [[kb1("Riwayat", "riwayat"), kb1("Menu", "menu")]] };
const LINKS_DONE_KB = { inline_keyboard: [[kb1("Riwayat", "riwayat"), kb1("Upload Audio", "audio")], [kb1("Menu", "menu")]] };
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
  if (MENU_CMDS.indexOf(c) < 0) return;
  dispatchMessage({ message_id: q.message.message_id, from: q.from, chat: q.message.chat, date: Math.floor(Date.now() / 1000), text: "/" + c, viaCb: true });
}
function linkKind(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (/^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/.test(h)) return "yt";
    if (/^(www\.|m\.|vm\.|vt\.)?tiktok\.com$/.test(h)) return "tt";
  } catch (e) { /* bukan URL */ }
  return null;
}
function extractLinks(text) {
  const seen = new Set(), out = [];
  (String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || []).forEach((x) => { x = x.replace(/[),.;]+$/, ""); if (!seen.has(x)) { seen.add(x); out.push(x); } });
  return out;
}
const shortLink = (l) => String(l).replace(/^https?:\/\/(www\.)?/i, "").slice(0, 38);
function pushHist(u, kind, name, assetId) {
  u.hist = Array.isArray(u.hist) ? u.hist : [];
  u.hist.unshift({ t: Date.now(), kind, name: String(name || "").slice(0, 40), assetId: assetId ? String(assetId) : "" });
  if (u.hist.length > 15) u.hist.length = 15;
}
async function fetchLinkAudio(url, kind, slot, n, maxBytes) {
  const path = kind === "yt" ? "/api/youtube-download" : "/api/tiktok-download";
  const res = await api(path, { method: "POST", json: kind === "yt" ? { url, slot, queue: n } : { url } });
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
  if (!valid.length) { await send(chat, "Link tidak dikenali. Bot ini hanya menerima link YouTube dan TikTok."); return; }
  const cap = blast ? (isOwnerId(id) ? 30 : clamp(S.cfg.blastMax, 1, 30, 10)) : 1;
  let list = valid.slice(0, cap), notes = [];
  if (valid.length > list.length) notes.push((valid.length - list.length) + " link dilewati (maksimal " + cap + " per perintah)");
  if (links.length > valid.length) notes.push((links.length - valid.length) + " link dilewati karena bukan YouTube atau TikTok");
  if (!isOwnerId(id)) {
    rollStats();
    const left = Math.max(1, limitOf("music", u) - usageOf(u).music);
    if (list.length > left) { notes.push((list.length - left) + " link dilewati karena sisa limit musik hari ini " + left); list = list.slice(0, left); }
  }
  if (E.queue.length >= MAX_QUEUE) { await send(chat, "Antrean bot sedang penuh. Coba lagi beberapa menit lagi."); return; }
  u.busy = true; u.pend = null;
  E.queue.push({ kind: "links", chat, id, u, links: list, notes, maxBytes: Math.min(20, clamp(S.cfg.maxMb, 1, 20, 15)) * 1048576 });
  renderStatus();
  pump();
}
async function runLinks(j) {
  const { u, chat, links, notes } = j;
  const rows = links.map((l) => ({ l, label: "", st: "menunggu" }));
  let msg = null, ok = 0, fail = 0;
  const view = (head, tail) => "<b>" + head + "</b>\n" + rows.map((r, i) => (i + 1) + ". " + esc(r.label || shortLink(r.l)) + "\n    " + r.st).join("\n") + (notes && notes.length ? "\n\n" + esc(notes.join(". ")) + "." : "") + (tail ? "\n\n" + tail : "");
  const upd = (head, tail, kb) => (msg ? edit(chat, msg.message_id, view(head, tail), kb ? { reply_markup: kb } : undefined).catch(() => {}) : Promise.resolve());
  try {
    msg = await send(chat, view("Diterima: " + links.length + " link"));
    for (let i = 0; i < links.length; i++) {
      const r = rows[i];
      try {
        r.st = "mengunduh dan convert..."; await upd("Memproses " + (i + 1) + " dari " + links.length);
        const a = await fetchLinkAudio(r.l, linkKind(r.l), i, links.length, j.maxBytes);
        r.label = cleanName(a.title, "Audio " + hhmm() + "-" + (i + 1));
        r.st = "mengunggah ke Roblox..."; await upd("Memproses " + (i + 1) + " dari " + links.length);
        const mime = { mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac" }[a.ext];
        const up = await robloxUpload(u, { blob: a.blob, filename: "audio." + a.ext, name: r.label, assetType: "Audio", mime });
        rollStats();
        const use = usageOf(u);
        use.music++; u.total.music = (u.total.music || 0) + 1; S.stats.music++; S.stats.totalMusic++;
        pushHist(u, "musik", r.label, up.assetId);
        r.st = up.assetId ? "berhasil, ID: <code>" + esc(up.assetId) + "</code>" : "terkirim, masih diproses Roblox";
        addLog("music", "Link audio " + (up.assetId ? "berhasil: " + r.label + " (" + up.assetId + ")" : "terkirim: " + r.label), j.id);
        ok++;
      } catch (e) {
        const reason = maskKey(e && e.message, u) || "Terjadi kesalahan.";
        r.st = "gagal: " + esc(reason.slice(0, 120));
        addLog("gagal", "Link audio gagal: " + reason, j.id);
        fail++;
      }
      await upd("Memproses " + (i + 1) + " dari " + links.length);
      if (i < links.length - 1) await sleep(1500);
    }
    u.lastAt = Date.now();
    const left = isOwnerId(j.id) ? "tanpa limit" : Math.max(0, limitOf("music", u) - usageOf(u).music) + " lagi hari ini";
    await upd("Selesai: " + ok + " berhasil, " + fail + " gagal", "Sisa musik: " + left + (ok ? "\nDipakai di Roblox: <code>rbxassetid://ID</code>" : ""), LINKS_DONE_KB);
  } catch (e) {
    addLog("gagal", "Blast audio gagal: " + (e && e.message), j.id);
    send(chat, "<b>Gagal</b>\n" + esc(maskKey(e && e.message, u))).catch(() => {});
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
  const audio = !cmd && audioInfo(m), image = !cmd && !audio && imageInfo(m);

  if (cmd === "menu") { u.pend = null; await ui(m, "<b>BAXDEV Bot</b>\nPilih menu di bawah.", MENU_KB); return; }
  if (cmd === "start" || cmd === "help" || cmd === "bantuan") { u.pend = null; await ui(m, T.help(), MENU_KB); return; }
  if (cmd === "ping") { await ui(m, "Pong. Bot aktif" + (E.startedAt ? " selama " + fmtUp(Date.now() - E.startedAt) : "") + ".", REFRESH_KB("ping")); return; }
  if (cmd === "batal") {
    const qi = E.queue.findIndex((j) => j.u === u);
    if (qi > -1) { E.queue.splice(qi, 1); u.busy = false; renderStatus(); }
    const had = !!u.pend || qi > -1; u.pend = null;
    await ui(m, had ? "Dibatalkan." : "Tidak ada perintah yang menunggu. Proses yang sudah berjalan tidak bisa dibatalkan.", BACK_KB); return;
  }
  if (cmd === "antrean") { await ui(m, "<b>Antrean bot</b>\nSedang berjalan: " + E.active + "\nMenunggu: " + E.queue.length + "\nProses kamu: " + (u.busy ? "ada yang berjalan atau mengantre" : "tidak ada"), REFRESH_KB("antrean")); return; }
  if (cmd === "akun") {
    await ui(m, "<b>Akun Roblox</b>\n" + (u.robloxId ? esc(u.robloxName || "-") + " (" + esc(u.robloxId) + ")\nAPI key: tersimpan di bot\n\nKirim /logout untuk menghapus." : "Belum diatur.\nKirim: <code>/roblox ID_atau_username API_KEY</code>"), BACK_KB); return;
  }
  if (cmd === "riwayat") {
    const h = Array.isArray(u.hist) ? u.hist : [];
    const okH = h.filter((x) => x.assetId), pendH = h.filter((x) => !x.assetId);
    let t = "<b>Riwayat upload</b>";
    if (!h.length) t += "\nBelum ada upload.";
    else {
      if (okH.length) {
        t += "\nID yang berhasil (ketuk ID untuk menyalin):\n" + okH.map((x, i) => (i + 1) + ". " + esc(x.kind) + " | " + esc(x.name || "-") + "\n    <code>" + esc(x.assetId) + "</code> | " + fmtTime(x.t)).join("\n");
        t += "\n\nSemua ID:\n<code>" + okH.map((x) => esc(x.assetId)).join("\n") + "</code>";
      } else t += "\nBelum ada upload yang berhasil dengan ID.";
      if (pendH.length) t += "\n\nMasih diproses Roblox (cek Creator Hub):\n" + pendH.map((x) => "- " + esc(x.name || "-") + " | " + fmtTime(x.t)).join("\n");
    }
    await ui(m, t, REFRESH_KB("riwayat")); return;
  }
  if (cmd === "mesh") { u.pend = null; await ui(m, "<b>Gambar jadi Mesh</b>\nKirim gambar sekarang. PNG transparan kirim sebagai File (bukan Foto) agar hasilnya rapi. Isi caption untuk nama aset.", BACK_KB); return; }
  if (cmd === "audio") {
    const links = extractLinks(cm && cm[2] || "");
    if (links.length) { await startLinks(chat, u, id, links, links.length > 1); return; }
    u.pend = { mode: "audio", at: Date.now() };
    await ui(m, "<b>Upload Audio</b>\nKirim file audio (mp3, ogg, wav, flac) atau link YouTube / TikTok sekarang.", PEND_KB); return;
  }
  if (cmd === "blastaudio" || cmd === "blast") {
    const links = extractLinks(cm && cm[2] || "");
    if (links.length) { await startLinks(chat, u, id, links, true); return; }
    u.pend = { mode: "blast", at: Date.now() };
    await ui(m, "<b>Blast Audio</b>\nKirim beberapa link YouTube / TikTok, satu link per baris (maksimal " + (isOwnerId(id) ? 30 : clamp(S.cfg.blastMax, 1, 30, 10)) + " per perintah). Bisa juga langsung: <code>/blastaudio</code> lalu link di baris berikutnya.", PEND_KB); return;
  }
  if (cmd === "status") { await ui(m, T.status(u, id), REFRESH_KB("status")); save(); return; }
  if (cmd === "logout") { delete u.robloxId; delete u.robloxName; delete u.apiKey; save(); addLog("akun", "Logout: " + u.name, id); await send(chat, "Akun Roblox dan API key kamu sudah dihapus dari bot.", { reply_markup: BACK_KB }); return; }
  if (cmd === "roblox") { await cmdRoblox(chat, m, u, cm[2] || ""); return; }
  if (cmd) { await send(chat, "Perintah tidak dikenal. Kirim /help untuk bantuan."); return; }
  const pendMode = u.pend && Date.now() - u.pend.at < 300000 ? u.pend.mode : "";
  if (!pendMode) u.pend = null;
  if (audio || image) u.pend = null;
  const msgLinks = !audio && !image ? extractLinks(text) : [];
  if (msgLinks.length && msgLinks.some(linkKind)) {
    if (stale) { await send(chat, "Pesan ini dikirim saat bot sedang offline. Kirim ulang link-nya."); return; }
    await startLinks(chat, u, id, msgLinks, msgLinks.filter(linkKind).length > 1 || pendMode === "blast");
    return;
  }
  if (pendMode && text && !audio && !image) { await send(chat, "Kirim link YouTube / TikTok" + (pendMode === "audio" ? " atau file audio" : "") + ".", { reply_markup: PEND_KB }); return; }
  if (!audio && !image) { if (text || m.sticker || m.video || m.voice) await send(chat, "Kirim file audio atau link YouTube / TikTok untuk upload musik, atau gambar untuk dijadikan mesh. Ketik /menu untuk pilihan."); return; }
  if (stale) { await send(chat, "File ini dikirim saat bot sedang offline. Kirim ulang file-nya."); return; }
  if (!u.robloxId || !u.apiKey) { await send(chat, T.needLogin()); return; }

  const kind = audio ? "music" : "mesh";
  const info = audio || image;
  if (kind === "music" && !/^(mp3|ogg|wav|flac)$/.test(info.ext)) { await send(chat, "Format ." + esc(info.ext || "?") + " tidak didukung Roblox. Pakai mp3, ogg, wav, atau flac."); return; }
  const maxBytes = Math.min(20, clamp(S.cfg.maxMb, 1, 20, 15)) * 1048576;
  if (info.file.file_size && info.file.file_size > maxBytes) { await send(chat, "File terlalu besar. Batas " + Math.round(maxBytes / 1048576) + " MB."); return; }
  const deny = checkLimit(u, kind, id);
  if (deny) { await send(chat, esc(deny)); return; }
  if (E.queue.length >= MAX_QUEUE) { await send(chat, "Antrean bot sedang penuh. Coba lagi beberapa menit lagi."); return; }

  const base = String((info.file.file_name || info.title || "").replace(/\.[^.]+$/, ""));
  const name = cleanName(m.caption || info.title || base, (kind === "music" ? "Musik " : "Mesh ") + hhmm());
  u.busy = true;
  E.queue.push({ kind, chat, id, u, fileId: info.file.file_id, ext: info.ext, name, maxBytes });
  renderStatus();
  pump();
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
    "\n\nSekarang kirim file audio untuk musik, atau gambar untuk mesh.");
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
  const { u, chat, kind } = j;
  let msg = null;
  const upd = (t, kb) => (msg ? edit(chat, msg.message_id, t, kb ? { reply_markup: kb } : undefined).catch(() => {}) : Promise.resolve());
  try {
    msg = await send(chat, "<b>Diterima</b>\n" + esc(j.name) + "\nMengunduh file...");
    const blob = await downloadTg(j.fileId, j.maxBytes);
    let r, extra = "";
    if (kind === "music") {
      await upd("<b>Memproses</b>\n" + esc(j.name) + "\nMengunggah musik ke Roblox...");
      const mime = { mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac" }[j.ext];
      r = await robloxUpload(u, { blob, filename: "audio." + j.ext, name: j.name, assetType: "Audio", mime });
    } else {
      await upd("<b>Memproses</b>\n" + esc(j.name) + "\nMembuat mesh dari gambar...");
      const mesh = await withMeshLock(() => makeMesh(blob, j.name));
      await upd("<b>Memproses</b>\n" + esc(j.name) + "\nMesh siap (" + mesh.triangles.toLocaleString("id-ID") + " segitiga). Mengunggah ke Roblox...");
      r = await robloxUpload(u, { blob: mesh.glb, filename: mesh.base + ".glb", name: j.name, assetType: "Model", mime: "model/gltf-binary" });
      extra = "\nUkuran: " + mesh.w.toFixed(1) + " x " + mesh.h.toFixed(1) + " x " + mesh.d.toFixed(1) + " studs\nSegitiga: " + mesh.triangles.toLocaleString("id-ID") + (mesh.over ? " (masih di atas target optimasi)" : "");
    }
    rollStats();
    const use = usageOf(u);
    use[kind]++; u.total[kind] = (u.total[kind] || 0) + 1; u.lastAt = Date.now();
    S.stats[kind]++; S.stats[kind === "music" ? "totalMusic" : "totalMesh"]++;
    const label = kind === "music" ? "Musik" : "Mesh";
    pushHist(u, kind === "music" ? "musik" : "mesh", j.name, r.assetId);
    const left = isOwnerId(j.id) ? "tanpa limit" : Math.max(0, limitOf(kind, u) - use[kind]) + " lagi hari ini";
    if (r.assetId) {
      addLog(kind, label + " berhasil: " + j.name + " (" + r.assetId + ")", j.id);
      await upd("<b>" + label + (kind === "music" ? " berhasil diunggah" : " berhasil dibuat") + "</b>\nNama: " + esc(j.name) + "\nAsset ID: <code>" + esc(r.assetId) + "</code>\n" +
        (kind === "music" ? "Dipakai di Roblox: <code>rbxassetid://" + esc(r.assetId) + "</code>" : "Tipe: Model berisi MeshPart. Ambil lewat Toolbox, Inventori, Models di Roblox Studio.") + extra + "\n\nSisa " + (kind === "music" ? "musik" : "mesh") + ": " + left, DONE_KB);
    } else {
      addLog(kind, label + " terkirim, masih diproses Roblox: " + j.name, j.id);
      await upd("<b>Terkirim ke Roblox</b>\nNama: " + esc(j.name) + "\nRoblox masih memproses aset ini. Cek Creator Hub beberapa saat lagi untuk ID-nya." + extra + "\n\nSisa " + (kind === "music" ? "musik" : "mesh") + ": " + left, DONE_KB);
    }
  } catch (e) {
    const reason = maskKey(e && e.message, u) || "Terjadi kesalahan.";
    addLog("gagal", (kind === "music" ? "Musik" : "Mesh") + " gagal: " + reason, j.id);
    if (msg) await upd("<b>Gagal</b>\n" + esc(j.name) + "\n" + esc(reason) + "\n\nLimit kamu tidak berkurang.", DONE_KB); else send(chat, "<b>Gagal</b>\n" + esc(reason)).catch(() => {});
  } finally { u.busy = false; save(); renderUsers(); renderStats(); }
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
  $("btStToday").textContent = S.stats.music + S.stats.mesh;
  $("btStMusic").textContent = S.stats.totalMusic;
  $("btStMesh").textContent = S.stats.totalMesh;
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
      '<div class="meta">Hari ini: musik ' + use.music + ", mesh " + use.mesh + (u.bonus && (u.bonus.music || u.bonus.mesh) ? " | Bonus: +" + (u.bonus.music || 0) + " musik, +" + (u.bonus.mesh || 0) + " mesh/hari" : "") + " | Total: musik " + (u.total.music || 0) + ", mesh " + (u.total.mesh || 0) + (u.seenAt ? " | " + esc(fmtT(u.seenAt)) : "") + "</div></div>" +
      '<div class="btns"><button class="btn small" type="button" data-bt="fill" data-id="' + esc(u.id) + '">Isi ID</button>' +
      (u.bonus && (u.bonus.music || u.bonus.mesh) ? '<button class="btn small" type="button" data-bt="nobonus" data-id="' + esc(u.id) + '">Hapus bonus</button>' : "") +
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
  const c = S.cfg, m = c.mesh;
  $("btToken").value = c.token;
  if ($("btCloud")) $("btCloud").checked = !S.cloudOff;
  $("btOpen").checked = !!c.open; $("btAuto").checked = !!c.autoStart; $("btAwake").checked = !!c.keepAwake; $("btRemoveBg").checked = !!m.removeBg;
  $("btMusic").value = c.musicPerDay; $("btMeshLim").value = c.meshPerDay; $("btTotal").value = c.totalPerDay; $("btCool").value = c.cooldown; $("btMaxMb").value = c.maxMb;
  $("btOwnerIds").value = c.ownerIds; $("btWelcome").value = c.welcome;
  $("btDepth").value = m.depth; $("btSize").value = m.size; $("btSmooth").value = m.smooth; $("btTarget").value = String(m.target); $("btTol").value = m.tol;
}
function saveCfg() {
  const c = S.cfg;
  c.open = $("btOpen").checked; c.autoStart = $("btAuto").checked; c.keepAwake = $("btAwake").checked;
  c.musicPerDay = clamp($("btMusic").value, 0, 100000, 3); c.meshPerDay = clamp($("btMeshLim").value, 0, 100000, 5);
  c.totalPerDay = clamp($("btTotal").value, 1, 1e6, 300); c.cooldown = clamp($("btCool").value, 0, 3600, 20); c.maxMb = clamp($("btMaxMb").value, 1, 20, 15);
  c.ownerIds = String($("btOwnerIds").value || "").replace(/[^\d,\s]/g, "").trim(); c.welcome = String($("btWelcome").value || "").trim().slice(0, 300);
  c.mesh = {
    depth: clamp($("btDepth").value, 0.2, 3.5, 1), size: clamp($("btSize").value, 2, 12, 6), smooth: clamp($("btSmooth").value, 0.3, 2.4, 1.6),
    target: clamp($("btTarget").value, 2000, 30000, 10000), removeBg: $("btRemoveBg").checked, tol: clamp($("btTol").value, 12, 110, 48)
  };
  save(true); fillForm();
  setMsg($("btCfgMsg"), "Pengaturan disimpan. Langsung berlaku untuk pesan berikutnya.", "ok");
  if (E.running && !c.keepAwake) releaseAwake(); else holdAwake();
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
  const mu = clamp($("btLimMusic").value, 0, 100000, 0), me = clamp($("btLimMesh").value, 0, 100000, 0);
  if (!mu && !me) { setMsg(msg, "Isi tambahan musik atau mesh minimal 1.", "err"); return; }
  const b = u.bonus || (u.bonus = { music: 0, mesh: 0 });
  b.music = Math.min(100000, (b.music || 0) + mu); b.mesh = Math.min(100000, (b.mesh || 0) + me);
  save(true); renderUsers(); renderStats();
  addLog("limit", "Limit ditambah untuk " + u.name + " (" + id + "): +" + mu + " musik, +" + me + " mesh. Total bonus: " + b.music + " musik, " + b.mesh + " mesh per hari");
  let note = "";
  if (E.running) {
    try { await send(id, "Owner menambah limit kamu: +" + mu + " musik, +" + me + " mesh per hari.\nTotal limit sekarang: " + limitOf("music", u) + " musik, " + limitOf("mesh", u) + " mesh per hari."); note = " Pengguna sudah diberi tahu lewat bot."; }
    catch (e) { note = " Pengguna belum diberi tahu (dia belum pernah memulai chat dengan bot)."; }
  }
  setMsg(msg, "Bonus " + id + ": " + b.music + " musik, " + b.mesh + " mesh per hari (total limit " + limitOf("music", u) + " / " + limitOf("mesh", u) + ")." + note, "ok");
}
function userAction(act, id) {
  const u = S.users[id]; if (!u) return;
  if (act === "reset") { u.use = { day: wibDay(Date.now()), music: 0, mesh: 0 }; u.lastAt = 0; setMsg($("btUserMsg"), "Limit " + u.name + " direset.", "ok"); }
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
window.BXBOT = { start: startBot, stop: stopBot, state: () => S, engine: E, buildGLB, makeMesh };   // untuk debugging di console
