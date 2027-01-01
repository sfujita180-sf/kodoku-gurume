// Cloudflare Access が付ける JWT を検証する。設定が無ければ誰も通さない。
const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));
let cache = { at: 0, keys: [], domain: "" };

async function accessKeys(domain, kid) {
  const fresh = cache.domain === domain && Date.now() - cache.at < 3600_000;
  // 知らない kid が続けて来ても、取り直しは1分に1回まで
  const unknown = !cache.keys.some((k) => k.kid === kid) && Date.now() - cache.at > 60_000;
  if (!fresh || unknown) {
    const res = await fetch(`https://${domain}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error("certs fetch failed");
    cache = { at: Date.now(), keys: (await res.json()).keys, domain };
  }
  return cache.keys;
}

export async function verifyAccessJwt(token, { domain, aud }, now = Date.now()) {
  try {
    const [h, p, sig] = token.split(".");
    const header = json(h);
    const payload = json(p);
    if (header.alg !== "RS256") return null;
    if (payload.iss !== `https://${domain}`) return null;
    if (![].concat(payload.aud).includes(aud)) return null;
    if (!payload.exp || payload.exp * 1000 < now) return null;
    const jwk = (await accessKeys(domain, header.kid)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(sig), new TextEncoder().encode(`${h}.${p}`));
    return ok && payload.email ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function currentEmail(request, env) {
  // ローカル開発専用。.dev.vars にだけ書き、本番には設定しない。localhost 以外では無効
  const host = new URL(request.url).hostname;
  if (env.DEV_USER && (host === "localhost" || host === "127.0.0.1")) return env.DEV_USER;
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  return verifyAccessJwt(token, { domain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD });
}
