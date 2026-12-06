import { requireUser } from "../_lib/auth.js";

// Cloudflare Pages Function — POST /api/tiktok-download
//
// Convert link TikTok -> audio lewat API theresav:
//   GET https://api.theresav.eu/api/download/tiktok?url=<link tiktok>   (header x-apikey)
// Bentuk respons API belum dipastikan, jadi parser-nya longgar: dicari link audio (key mirip
// music / audio / mp3 / sound) di JSON, atau API boleh langsung membalas file audio.
//
// API key: env THERESAV_API_KEY (disarankan). Kalau kosong dipakai key bawaan di bawah.
//
// Sama seperti /api/youtube-download: function ini SELALU membalas byte audio
// (content-type audio/*) kalau berhasil, jadi client cukup satu request
// same-origin. Judul dititipkan lewat header X-Audio-Title (URL-encoded).

const TT_API = "https://api.theresav.eu/api/download/tiktok";
const DEFAULT_KEY = "U8LwW";
const MAX_BYTES = 20 * 1024 * 1024; // batas file audio Roblox
const API_TIMEOUT_MS = 60000;
const TIKTOK_HOSTS = new Set(["tiktok.com", "m.tiktok.com", "vm.tiktok.com", "vt.tiktok.com"]);

function isTiktokUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return TIKTOK_HOSTS.has(u.hostname.toLowerCase().replace(/^www\./, ""));
  } catch {
    return false;
  }
}

function apiKey(env) {
  return String((env && env.THERESAV_API_KEY) || "").trim() || DEFAULT_KEY;
}

export async function onRequestPost(context) {
  try {
    return await handle(context);
  } catch (err) {
    return json({ ok: false, message: err && err.message ? err.message : "Kesalahan server saat convert TikTok." }, 502);
  }
}

// Cari link audio di JSON bebas bentuk. Utamakan key audio/music/mp3/sound; abaikan gambar dan video.
function findAudioUrl(root) {
  const found = [];
  (function walk(v, key, depth) {
    if (depth > 6 || v == null) return;
    if (typeof v === "string") {
      if (/^https:\/\//i.test(v) && !/\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(v)) found.push({ key: String(key).toLowerCase(), url: v });
      return;
    }
    if (Array.isArray(v)) { v.forEach((x) => walk(x, key, depth + 1)); return; }
    if (typeof v === "object") Object.keys(v).forEach((k) => walk(v[k], k, depth + 1));
  })(root, "", 0);
  const audio = found.filter((f) => /(music|audio|mp3|sound)/i.test(f.key) && !/(cover|thumb|image|avatar|icon)/i.test(f.key));
  return audio.length ? audio[0].url : "";
}

function findTitle(root) {
  let out = "";
  (function walk(v, depth) {
    if (out || depth > 5 || v == null || typeof v !== "object") return;
    if (!Array.isArray(v)) {
      for (const k of ["title", "desc", "description", "caption", "name"]) {
        if (typeof v[k] === "string" && v[k].trim()) { out = v[k].trim(); return; }
      }
    }
    Object.keys(v).forEach((k) => walk(v[k], depth + 1));
  })(root, 0);
  return out;
}

function pickMessage(d) {
  for (const k of ["message", "msg", "error", "detail"]) {
    if (typeof d[k] === "string" && d[k].trim()) return d[k].trim().slice(0, 200);
  }
  return "";
}

function audioResponse(res, type, title) {
  const declared = Number(res.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) {
    res.body && res.body.cancel().catch(() => {});
    return json({ ok: false, message: "Audio melebihi batas 20MB Roblox." });
  }
  const headers = { "content-type": /^audio\//.test(type) ? type : "audio/mpeg" };
  if (title) headers["x-audio-title"] = encodeURIComponent(String(title).slice(0, 200));
  return new Response(res.body, { status: 200, headers });
}

async function handle(context) {
  const { request, env } = context;

  const denied = await requireUser(request);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, message: "Body permintaan tidak valid (bukan JSON)." }, 400);
  }

  const url = String(body.url || "").trim();
  if (!url) return json({ ok: false, message: "url wajib diisi." }, 400);
  if (!isTiktokUrl(url)) return json({ ok: false, message: "URL harus berasal dari tiktok.com." }, 400);

  let up;
  try {
    up = await fetch(`${TT_API}?url=${encodeURIComponent(url)}`, {
      headers: { "x-apikey": apiKey(env), accept: "*/*" },
      signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
  } catch (err) {
    const timeout = err && (err.name === "TimeoutError" || err.name === "AbortError");
    return json({ ok: false, message: timeout ? "API convert TikTok terlalu lama merespons." : "Tidak bisa menghubungi API convert TikTok." });
  }

  const type = (up.headers.get("content-type") || "").toLowerCase();
  if (up.ok && /^audio\//.test(type)) return audioResponse(up, type, "");

  let data = null;
  try { data = await up.json(); } catch { /* bukan JSON */ }
  if (!up.ok) {
    let msg = data && typeof data === "object" ? pickMessage(data) : "";
    if (up.status === 401 || up.status === 403) msg = msg || "API key TikTok ditolak. Cek THERESAV_API_KEY.";
    return json({ ok: false, message: `Convert TikTok gagal: ${msg || "API membalas HTTP " + up.status + "."}` });
  }
  if (!data || typeof data !== "object") return json({ ok: false, message: "Respons API convert TikTok bukan JSON yang dikenali." });
  if (data.success === false || data.status === false || data.ok === false) {
    return json({ ok: false, message: `Convert TikTok gagal: ${pickMessage(data) || "video tidak ditemukan atau privat."}` });
  }

  const audioUrl = findAudioUrl(data);
  if (!audioUrl) return json({ ok: false, message: "Video ini tidak menyediakan audio." });
  const title = findTitle(data);

  let fileRes;
  try {
    fileRes = await fetch(audioUrl, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch (err) {
    return json({ ok: false, message: "Gagal mengunduh audio TikTok: " + (err && err.message ? err.message : "network error") });
  }
  if (!fileRes.ok) return json({ ok: false, message: `Gagal mengunduh audio TikTok (HTTP ${fileRes.status}).` });

  const upstreamType = (fileRes.headers.get("content-type") || "").toLowerCase();
  if (/^(text\/|application\/json)/.test(upstreamType)) {
    return json({ ok: false, message: "Sumber audio TikTok tidak mengembalikan file audio." });
  }
  return audioResponse(fileRes, upstreamType, title);
}

export async function onRequestGet() {
  return json({ ok: false, message: "Gunakan POST." }, 405);
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json" }
  });
}
