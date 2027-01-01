// 応答ヘッダーと、リクエストの出どころ確認
const CSP = [
  "default-src 'self'",
  // Google Maps JavaScript API が必要とするもの
  "script-src 'self' https://maps.googleapis.com https://maps.gstatic.com blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com",
  "connect-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.google.com",
  "worker-src blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function secure(response) {
  const res = new Response(response.body, response);
  res.headers.set("Content-Security-Policy", CSP);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  // 地図キーのリファラー制限にはオリジンが要る
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Strict-Transport-Security", "max-age=31536000");
  res.headers.set("Permissions-Policy", "geolocation=(self), camera=(), microphone=()");
  res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

// API は自分の画面からの呼び出しだけを受ける(課金される GET もあるので全メソッドで確認)
export function sameOrigin(request, url) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = request.headers.get("Origin");
  if (origin) return origin === url.origin;
  // 書き込みには Origin を必須にする(ブラウザは必ず付ける)
  return request.method === "GET" || request.method === "HEAD";
}

// 大きさの上限を超えた時点で読むのをやめる。超えたら null
export async function readLimited(request, max) {
  if (Number(request.headers.get("Content-Length")) > max) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
