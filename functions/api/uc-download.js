import { requireUser, isOwnerBot } from "../_lib/auth.js";

// Cloudflare Pages Function — POST /api/uc-download   body JSON: { url }
//
// Dipakai perintah /uc di bot Telegram (panel /owner). Server memanggil API ucdrive
//   GET https://api.theresav.eu/api/download/ucdrive?url=<link>   (header x-apikey)
// lalu meneruskan VIDEO-nya apa adanya ke bot, supaya API key tidak pernah sampai ke browser.
//
// API key: env THERESAV_API_KEY (disarankan, Pages > Settings > Variables and Secrets).
// Kalau env tidak diisi, dipakai key bawaan di bawah supaya fitur langsung jalan.
//
// Respons API bisa berupa (a) langsung file video, atau (b) JSON berisi link video. Dua-duanya ditangani.
// Sukses: video/* (+ header X-Video-Title URL-encoded). Gagal: JSON { ok:false, message }.
// Hanya untuk bot owner (header X-BX-Bot + token Firebase owner), sama seperti /api/tg-file.

const UC_API = "https://api.theresav.eu/api/download/ucdrive";
const DEFAULT_KEY = "U8LwW";
const API_TIMEOUT_MS = 120000;
const FILE_TIMEOUT_MS = 120000;
const MAX_BYTES = 50 * 1048576;   // batas upload bot Telegram untuk sendVideo

export async function onRequestPost({ request, env }) {
  const denied = await requireUser(request);
  if (denied) return denied;
  if (!(await isOwnerBot(request))) return json({ ok: false, message: "Endpoint ini hanya untuk bot owner." }, 403);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, message: "Body harus JSON." }, 400); }
  const link = String((body && body.url) || "").trim();
  let parsed;
  try { parsed = new URL(link); } catch { return json({ ok: false, message: "Link tidak valid." }, 400); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return json({ ok: false, message: "Link harus diawali http:// atau https://." }, 400);

  const key = String((env && env.THERESAV_API_KEY) || "").trim() || DEFAULT_KEY;

  let up;
  try {
    up = await fetch(UC_API + "?url=" + encodeURIComponent(parsed.href), {
      headers: { "x-apikey": key, accept: "*/*" },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
      cache: "no-store"
    });
  } catch (err) {
    return json({ ok: false, message: isTimeout(err) ? "API UC terlalu lama merespons. Coba lagi." : "Tidak bisa menghubungi API UC." }, 502);
  }

  const type = (up.headers.get("content-type") || "").toLowerCase();

  // (a) API langsung mengirim file video.
  if (up.ok && /^(video\/|application\/octet-stream|binary\/)/.test(type)) {
    return passVideo(up, type, titleFromDisposition(up.headers.get("content-disposition")));
  }

  // (b) JSON (atau error).
  let text = "";
  try { text = await up.text(); } catch { /* kosong */ }
  let data = null;
  try { data = JSON.parse(text); } catch { /* bukan JSON */ }

  if (!up.ok) {
    let msg = data && typeof data === "object" ? pickMessage(data) : "";
    if (up.status === 401 || up.status === 403) msg = msg || "API key ucdrive ditolak. Cek THERESAV_API_KEY.";
    if (up.status === 429) msg = msg || "Limit API UC habis. Coba lagi nanti.";
    return json({ ok: false, message: msg || "API UC membalas HTTP " + up.status + "." }, up.status === 429 ? 429 : 502);
  }
  if (!data || typeof data !== "object") return json({ ok: false, message: "API UC membalas format yang tidak dikenal." }, 502);
  if (data.success === false || data.status === false || data.ok === false) {
    return json({ ok: false, message: pickMessage(data) || "API UC menolak link ini." }, 502);
  }

  const media = findMediaUrl(data);
  if (!media) return json({ ok: false, message: pickMessage(data) || "API UC tidak mengembalikan link video." }, 502);
  const title = findTitle(data);

  let file;
  try {
    file = await fetch(media, { signal: AbortSignal.timeout(FILE_TIMEOUT_MS), cache: "no-store" });
  } catch (err) {
    return json({ ok: false, message: isTimeout(err) ? "Download video terlalu lama." : "Gagal mengunduh video dari hasil API UC." }, 502);
  }
  if (!file.ok) return json({ ok: false, message: "Download video gagal (HTTP " + file.status + ")." }, 502);
  const ft = (file.headers.get("content-type") || "").toLowerCase();
  if (/^(text\/|application\/json)/.test(ft)) {
    file.body && file.body.cancel().catch(() => {});
    return json({ ok: false, message: "Link hasil API UC bukan file video (kemungkinan halaman peringatan atau akses file dibatasi)." }, 502);
  }
  return passVideo(file, ft, title || titleFromDisposition(file.headers.get("content-disposition")) || titleFromUrl(media));
}

function passVideo(res, type, title) {
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_BYTES) {
    res.body && res.body.cancel().catch(() => {});
    return json({ ok: false, message: "Video " + (len / 1048576).toFixed(1) + " MB melebihi batas Telegram 50 MB.", tooBig: true }, 413);
  }
  const headers = {
    "content-type": /^video\//.test(type) ? type.split(";")[0] : "video/mp4",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  };
  if (len) headers["x-video-size"] = String(len);
  if (title) headers["x-video-title"] = encodeURIComponent(String(title).slice(0, 120));
  return new Response(res.body, { status: 200, headers });
}

// Cari link video di JSON bebas bentuk: utamakan key yang mirip "download/url/link/video", abaikan thumbnail.
const KEY_RANK = ["download_url", "downloadurl", "download", "direct", "video", "url", "link", "file", "result", "data"];
function findMediaUrl(root) {
  const found = [];
  (function walk(v, key, depth) {
    if (depth > 6 || v == null) return;
    if (typeof v === "string") {
      if (/^https:\/\//i.test(v) && !/(thumb|image|cover|poster|icon|avatar|preview)/i.test(key) && !/\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(v)) found.push({ key: String(key).toLowerCase(), url: v });
      return;
    }
    if (Array.isArray(v)) { v.forEach((x) => walk(x, key, depth + 1)); return; }
    if (typeof v === "object") Object.keys(v).forEach((k) => walk(v[k], k, depth + 1));
  })(root, "", 0);
  if (!found.length) return "";
  const rank = (k) => { const i = KEY_RANK.findIndex((r) => k === r || k.indexOf(r) > -1); return i < 0 ? 99 : i; };
  found.sort((a, b) => rank(a.key) - rank(b.key));
  return found[0].url;
}

function findTitle(root) {
  let out = "";
  (function walk(v, depth) {
    if (out || depth > 5 || v == null || typeof v !== "object") return;
    if (!Array.isArray(v)) {
      for (const k of ["title", "name", "filename", "fileName", "file_name"]) {
        if (typeof v[k] === "string" && v[k].trim()) { out = v[k].trim(); return; }
      }
    }
    Object.keys(v).forEach((k) => walk(v[k], depth + 1));
  })(root, 0);
  return out;
}

function pickMessage(d) {
  for (const k of ["message", "msg", "error", "detail", "description"]) {
    if (typeof d[k] === "string" && d[k].trim()) return d[k].trim().slice(0, 200);
  }
  if (d.error && typeof d.error === "object" && typeof d.error.message === "string") return d.error.message.slice(0, 200);
  return "";
}

function titleFromDisposition(h) {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(h || "");
  if (!m) return "";
  try { return decodeURIComponent(m[1]).replace(/\.[A-Za-z0-9]{2,4}$/, ""); } catch { return m[1].replace(/\.[A-Za-z0-9]{2,4}$/, ""); }
}

function titleFromUrl(u) {
  try {
    const last = new URL(u).pathname.split("/").filter(Boolean).pop() || "";
    return decodeURIComponent(last).replace(/\.[A-Za-z0-9]{2,4}$/, "");
  } catch { return ""; }
}

function isTimeout(err) {
  return err && (err.name === "TimeoutError" || err.name === "AbortError");
}

export async function onRequestGet() {
  return json({ ok: false, message: "Gunakan POST." }, 405);
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" }
  });
}
