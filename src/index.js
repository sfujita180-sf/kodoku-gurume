import { currentEmail } from "./auth.js";
import { geocodeBatch, googlePhoto, relocate } from "./geo.js";
import { stripJpegMetadata } from "./jpeg.js";
import { readLimited, sameOrigin, secure } from "./security.js";

const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status, error) => json({ error }, status);
const now = () => Math.floor(Date.now() / 1000);
const MAX_PHOTO = 5 * 1024 * 1024;
const PHOTOS_PER_DAY = 100; // 1人あたり。保存先の使いすぎを防ぐ

async function currentUser(env, email) {
  const name = email.split("@")[0].slice(0, 30);
  await env.DB.prepare("INSERT OR IGNORE INTO users (email,id,name) VALUES (?,?,?)").bind(email, crypto.randomUUID(), name).run();
  const user = await env.DB.prepare("SELECT id,name FROM users WHERE email=?").bind(email).first();
  const admins = (env.ADMIN_EMAILS || env.DEV_USER || "").toLowerCase().split(",").map((s) => s.trim());
  return { ...user, admin: admins.includes(email.toLowerCase()) };
}

const toShop = (r) => ({ ...r, genres: JSON.parse(r.genres), episodes: JSON.parse(r.episodes) });

async function listShops(env, me) {
  const [shops, reactions, visits, covers, comments, visitors] = await env.DB.batch([
    env.DB.prepare("SELECT id,name,pref,area,genres,status,note,episodes,place_id,lat,lng FROM shops"),
    env.DB.prepare("SELECT shop_id, kind, COUNT(*) AS n, MAX(user_id=?) AS mine FROM reactions GROUP BY shop_id, kind").bind(me.id),
    env.DB.prepare("SELECT shop_id, COUNT(*) AS n, MAX(user_id=?) AS mine, AVG(rating) AS rating FROM visits GROUP BY shop_id").bind(me.id),
    env.DB.prepare("SELECT shop_id, id, MAX(created_at) FROM photos GROUP BY shop_id"),
    env.DB.prepare("SELECT shop_id, COUNT(*) AS n FROM comments GROUP BY shop_id"),
    env.DB.prepare("SELECT DISTINCT v.shop_id, u.id, u.name FROM visits v JOIN users u ON u.id=v.user_id"),
  ]);
  const extra = new Map();
  const at = (id) => extra.get(id) ?? extra.set(id, { likes: 0, liked: false, starred: false, visits: 0, visited: false, rating: null, comments: 0, visitors: [] }).get(id);
  for (const r of reactions.results) {
    if (r.kind === "like") Object.assign(at(r.shop_id), { likes: r.n, liked: !!r.mine });
    else at(r.shop_id).starred = !!r.mine; // 「行きたい」は自分の分だけ見せる
  }
  for (const v of visits.results) Object.assign(at(v.shop_id), { visits: v.n, visited: !!v.mine, rating: v.rating });
  for (const c of comments.results) at(c.shop_id).comments = c.n;
  for (const v of visitors.results) at(v.shop_id).visitors.push({ id: v.id, name: v.name });
  for (const p of covers.results) at(p.shop_id).cover = p.id;
  return shops.results.map((r) => ({ ...toShop(r), ...at(r.id) }));
}

async function shopRecords(env, shopId, me) {
  const q = (sql) => env.DB.prepare(sql).bind(shopId);
  const [visits, photos, comments] = await env.DB.batch([
    q("SELECT v.id, v.visited_on, v.rating, v.memo, v.user_id, v.created_by, u.name FROM visits v JOIN users u ON u.id=v.user_id WHERE shop_id=? ORDER BY visited_on DESC, created_at DESC"),
    q("SELECT p.id, p.user_id, u.name FROM photos p JOIN users u ON u.id=p.user_id WHERE shop_id=? ORDER BY created_at DESC"),
    q("SELECT c.id, c.body, c.created_at, c.user_id, u.name FROM comments c JOIN users u ON u.id=c.user_id WHERE shop_id=? ORDER BY created_at"),
  ]);
  // mine: 削除できる / me: 自分自身の記録
  const own = (rows) => rows.map(({ user_id, created_by, ...r }) => ({ ...r, me: user_id === me.id, mine: user_id === me.id || created_by === me.id }));
  return { visits: own(visits.results), photos: own(photos.results), comments: own(comments.results) };
}

const shopExists = async (env, id) => !!(await env.DB.prepare("SELECT 1 FROM shops WHERE id=?").bind(id).first());
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? "") && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function api(request, env, me, path) {
  const method = request.method;
  const body = async () => {
    const bytes = await readLimited(request, 16 * 1024);
    try { return JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) ?? {}; } catch { return {}; }
  };
  let m;

  if (method === "GET" && path === "/api/me") {
    return json({ ...me, mapsKey: env.GOOGLE_MAPS_KEY || "", mapId: env.GOOGLE_MAP_ID || "DEMO_MAP_ID" });
  }
  if (method === "PUT" && path === "/api/me") {
    const name = text((await body()).name, 30);
    if (!name) return fail(400, "名前を入力してください");
    await env.DB.prepare("UPDATE users SET name=? WHERE id=?").bind(name, me.id).run();
    return json({ name });
  }
  // 家族全員と、その訪問履歴(巡礼帳)
  if (method === "GET" && path === "/api/family") {
    const [members, visits] = await env.DB.batch([
      env.DB.prepare("SELECT id, name FROM users ORDER BY name"),
      env.DB.prepare("SELECT shop_id, user_id, visited_on, rating FROM visits ORDER BY visited_on DESC, created_at DESC"),
    ]);
    return json({ members: members.results, visits: visits.results });
  }
  if (method === "GET" && path === "/api/shops") return json(await listShops(env, me));

  if ((m = path.match(/^\/api\/shops\/([0-9a-f]+)(?:\/(\w+))?$/))) {
    const [, id, sub] = m;
    if (!(await shopExists(env, id))) return fail(404, "店がありません");
    if (method === "GET" && !sub) return json(await shopRecords(env, id, me));

    if (method === "GET" && sub === "gphoto") {
      const shop = await env.DB.prepare("SELECT place_id FROM shops WHERE id=?").bind(id).first();
      return json(await googlePhoto(env, shop.place_id));
    }

    if (method === "PUT" && sub === "reaction") {
      const { kind, on } = await body();
      if (kind !== "like" && kind !== "star") return fail(400, "kind が不正です");
      const sql = on
        ? "INSERT OR IGNORE INTO reactions (shop_id,user_id,kind) VALUES (?,?,?)"
        : "DELETE FROM reactions WHERE shop_id=? AND user_id=? AND kind=?";
      await env.DB.prepare(sql).bind(id, me.id, kind).run();
      return json({ ok: true });
    }
    if (method === "POST" && sub === "visits") {
      const b = await body();
      if (!isDate(b.visited_on)) return fail(400, "訪問日を入力してください");
      const rating = Number.isInteger(b.rating) && b.rating >= 1 && b.rating <= 5 ? b.rating : null;
      const insert = "INSERT INTO visits (id,shop_id,user_id,visited_on,rating,memo,created_at,created_by)";
      const statements = [env.DB.prepare(`${insert} VALUES (?,?,?,?,?,?,?,?)`)
        .bind(crypto.randomUUID(), id, me.id, b.visited_on, rating, text(b.memo, 2000), now(), me.id)];
      // 一緒に行った人の分。実在するユーザーだけを対象にし、同じ日の記録があれば増やさない
      const companions = [...new Set(Array.isArray(b.companions) ? b.companions : [])]
        .filter((u) => typeof u === "string" && u !== me.id).slice(0, 10);
      for (const user of companions) {
        statements.push(env.DB.prepare(`${insert} SELECT ?1,?2,id,?4,NULL,'',?5,?6 FROM users WHERE id=?3
          AND NOT EXISTS (SELECT 1 FROM visits WHERE shop_id=?2 AND user_id=?3 AND visited_on=?4)`)
          .bind(crypto.randomUUID(), id, user, b.visited_on, now(), me.id));
      }
      await env.DB.batch(statements);
      return json({ ok: true }, 201);
    }
    if (method === "POST" && sub === "comments") {
      const comment = text((await body()).body, 1000);
      if (!comment) return fail(400, "コメントを入力してください");
      await env.DB.prepare("INSERT INTO comments (id,shop_id,user_id,body,created_at) VALUES (?,?,?,?,?)")
        .bind(crypto.randomUUID(), id, me.id, comment, now()).run();
      return json({ ok: true }, 201);
    }
    if (method === "POST" && sub === "photos") {
      // ブラウザ側で縮小した JPEG だけを受け付ける。撮影位置などはここでも取り除く
      const today = await env.DB.prepare("SELECT COUNT(*) AS n FROM photos WHERE user_id=? AND created_at > ?").bind(me.id, now() - 86400).first();
      if (today.n >= PHOTOS_PER_DAY) return fail(429, "今日はこれ以上写真を追加できません");
      const upload = await readLimited(request, MAX_PHOTO);
      if (!upload) return fail(413, "写真が大きすぎます");
      const bytes = stripJpegMetadata(upload);
      if (!bytes) return fail(415, "JPEG のみ対応です");
      const photoId = crypto.randomUUID();
      await env.PHOTOS.put(photoId, bytes, { httpMetadata: { contentType: "image/jpeg" } });
      await env.DB.prepare("INSERT INTO photos (id,shop_id,user_id,created_at) VALUES (?,?,?,?)").bind(photoId, id, me.id, now()).run();
      return json({ id: photoId }, 201);
    }
    // 管理者: 位置が違う店を検索語を指定して取り直す
    if (method === "POST" && sub === "locate") {
      if (!me.admin) return fail(403, "管理者のみ");
      const query = text((await body()).query, 200);
      if (!query) return fail(400, "検索語を入力してください");
      return json(await relocate(env, id, query));
    }
  }

  if ((m = path.match(/^\/api\/photos\/([0-9a-f-]+)$/)) && method === "GET") {
    const obj = await env.PHOTOS.get(m[1]);
    if (!obj) return fail(404, "写真がありません");
    return new Response(obj.body, {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" },
    });
  }

  // 削除は本人の分だけ
  if ((m = path.match(/^\/api\/(visits|comments|photos)\/([0-9a-f-]+)$/)) && method === "DELETE") {
    const [, table, id] = m;
    const owner = table === "visits" ? "(user_id=?2 OR created_by=?2)" : "user_id=?2";
    const res = await env.DB.prepare(`DELETE FROM ${table} WHERE id=?1 AND ${owner}`).bind(id, me.id).run();
    if (!res.meta.changes) return fail(404, "削除できません");
    if (table === "photos") await env.PHOTOS.delete(id);
    return json({ ok: true });
  }

  if (method === "POST" && path === "/api/admin/geocode") {
    if (!me.admin) return fail(403, "管理者のみ");
    return json(await geocodeBatch(env));
  }
  return fail(404, "not found");
}

async function route(request, env) {
  const email = await currentEmail(request, env);
  if (!email) return new Response("ログインが必要です", { status: 401 });
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
  if (!sameOrigin(request, url)) return fail(403, "bad origin");
  try {
    return await api(request, env, await currentUser(env, email), url.pathname);
  } catch (e) {
    console.error(e); // 詳細はログにだけ残す
    return fail(500, "エラーが起きました。時間をおいて試してください");
  }
}

export default {
  async fetch(request, env) {
    return secure(await route(request, env));
  },
  async scheduled(_event, env, ctx) {
    if (env.GOOGLE_SERVER_KEY) ctx.waitUntil(geocodeBatch(env, 40));
  },
};
