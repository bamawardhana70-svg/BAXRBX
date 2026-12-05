import { requireUser, isOwnerBot } from "../_lib/auth.js";

// Cloudflare Pages Function — POST /api/tg-file   body JSON: { token, path }
//
// Unduhan file Telegram (api.telegram.org/file/bot<token>/<path>) tidak mengirim header CORS, jadi browser owner
// sering gagal mengambilnya langsung ("Gagal mengunduh file dari Telegram"). Bot Telegram di panel /owner memanggil
// endpoint ini sebagai jalur cadangan: server mengambil file lalu meneruskannya apa adanya.
// Hanya untuk bot owner (header X-BX-Bot + token Firebase owner). Host tujuan dikunci ke api.telegram.org.

export async function onRequestPost({ request }) {
  const denied = await requireUser(request);
  if (denied) return denied;
  if (!(await isOwnerBot(request))) return json({ ok: false, message: "Endpoint ini hanya untuk bot owner." }, 403);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, message: "Body harus JSON." }, 400); }
  const token = String((body && body.token) || "");
  const path = String((body && body.path) || "");
  if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(token)) return json({ ok: false, message: "Token bot tidak valid." }, 400);
  if (!/^[A-Za-z0-9_\-./]{1,300}$/.test(path) || path.indexOf("..") > -1 || path.charAt(0) === "/") {
    return json({ ok: false, message: "Path file Telegram tidak valid." }, 400);
  }

  let res;
  try {
    res = await fetch("https://api.telegram.org/file/bot" + token + "/" + path, { cache: "no-store" });
  } catch {
    return json({ ok: false, message: "Server tidak bisa menghubungi Telegram. Coba lagi." }, 502);
  }
  if (!res.ok) return json({ ok: false, message: "Telegram menolak unduhan file (HTTP " + res.status + ")." }, 502);
  if (Number(res.headers.get("content-length") || 0) > 20 * 1048576) return json({ ok: false, message: "File melebihi 20 MB." }, 413);

  return new Response(res.body, {
    headers: { "content-type": "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" }
  });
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
