// Google Places API (New) で店の位置を調べる
// 保存してよいものだけを取得する(place_id と、30日以内の緯度経度)
const FIELDS = ["id", "location"];
const STALE = 25 * 86400; // 緯度経度の保持は30日以内という規約に合わせ、25日で取り直す

async function lookup(shop, key) {
  const byId = shop.place_id && !shop.geo_query;
  const res = await fetch(
    byId ? `https://places.googleapis.com/v1/places/${encodeURIComponent(shop.place_id)}` : "https://places.googleapis.com/v1/places:searchText",
    {
      method: byId ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": FIELDS.map((f) => (byId ? f : `places.${f}`)).join(","),
      },
      body: byId ? undefined : JSON.stringify({
        textQuery: shop.geo_query || `${shop.name} ${shop.pref} ${shop.area}`,
        languageCode: "ja",
        pageSize: 1,
      }),
    },
  );
  if (byId && res.status === 404) return undefined; // ID が無効になった
  if (!res.ok) throw new Error(`Places API ${res.status}`);
  const body = await res.json();
  return byId ? body : body.places?.[0];
}

// 1軒分を取得して保存する。失敗しても他の店の処理は止めない
async function locateShop(env, shop, now) {
  try {
    const p = await lookup(shop, env.GOOGLE_SERVER_KEY);
    await env.DB.prepare("UPDATE shops SET place_id=?, lat=?, lng=?, geo_query=NULL, geo_at=? WHERE id=?")
      .bind(p?.id ?? null, p?.location?.latitude ?? null, p?.location?.longitude ?? null, now, shop.id).run();
    return !!p;
  } catch (e) {
    console.error(shop.id, e);
    // 翌日また試す。30日を超えた座標は持ち続けない
    await env.DB.prepare(`UPDATE shops SET lat = CASE WHEN geo_at > ?1 - 30 * 86400 THEN lat END,
      lng = CASE WHEN geo_at > ?1 - 30 * 86400 THEN lng END, geo_at = ?1 - ?2 WHERE id = ?3`)
      .bind(now, STALE - 86400, shop.id).run();
    return false;
  }
}

const requireKey = (env) => {
  if (!env.GOOGLE_SERVER_KEY) throw new Error("GOOGLE_SERVER_KEY が未設定です");
  return Math.floor(Date.now() / 1000);
};

// 指定した1軒を、指定の検索語で取り直す
export async function relocate(env, id, query) {
  const now = requireKey(env);
  const shop = await env.DB.prepare("SELECT * FROM shops WHERE id=?").bind(id).first();
  return { found: await locateShop(env, { ...shop, geo_query: query }, now) ? 1 : 0 };
}

// 未取得または古いものを limit 件だけ処理する(Worker のサブリクエスト上限対策)
export async function geocodeBatch(env, limit = 20) {
  const now = requireKey(env);
  // geo_query='-' は「別の店を指すので地図に載せない」の印
  const due = "(geo_at IS NULL OR geo_at < ?1) AND IFNULL(geo_query,'') <> '-'";
  const { results } = await env.DB.prepare(`SELECT * FROM shops WHERE ${due} ORDER BY geo_at LIMIT ?2`).bind(now - STALE, limit).all();
  let found = 0;
  for (const shop of results) if (await locateShop(env, shop, now)) found++;
  const rest = await env.DB.prepare(`SELECT COUNT(*) AS n FROM shops WHERE ${due}`).bind(now - STALE).first();
  return { processed: results.length, found, remaining: rest.n };
}

// 写真は月1000回まで無料。超えないように余裕を持って止める
export const PHOTO_LIMIT = 900;

// "//maps.google.com/..." の形も届く。https 以外は使わない
const httpsUrl = (uri) => {
  const url = uri?.startsWith("//") ? `https:${uri}` : uri;
  return url?.startsWith("https://") ? url : "";
};

async function getJson(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Places API ${res.status}`);
  return res.json();
}

// Google マップの店の写真を1枚返す。写真と写真名は規約上保存できないので毎回取り直す
export async function googlePhoto(env, placeId) {
  const key = env.GOOGLE_SERVER_KEY;
  if (!key || !placeId) return {};
  // 写真名の取得(photos だけの指定)は無料
  const place = await getJson(`https://places.googleapis.com/v1/places/${placeId}`, { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "photos" });
  const photo = place.photos?.[0];
  if (!photo) return {};
  // 上限に達していれば行が更新されず、何も返らない
  // 請求の月の区切りは太平洋時間
  const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).format(new Date());
  const ok = await env.DB.prepare(
    "INSERT INTO api_usage (month, photos) VALUES (?1, 1) ON CONFLICT(month) DO UPDATE SET photos = photos + 1 WHERE photos < ?2 RETURNING photos",
  ).bind(month, PHOTO_LIMIT).first();
  if (!ok) return { limited: true };
  const media = await getJson(`https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=900&maxHeightPx=900&skipHttpRedirect=true`, { "X-Goog-Api-Key": key });
  const author = photo.authorAttributions?.[0];
  return { url: media.photoUri, author: author?.displayName ?? "", authorUrl: httpsUrl(author?.uri) };
}
