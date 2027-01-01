import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { distanceKm, filterShops } from "../public/lib.js";
import { verifyAccessJwt } from "../src/auth.js";

const shop = (o) => ({ name: "a", pref: "東京都", area: "", genres: ["中華"], status: "open", episodes: [{ series: "Season1", title: "", dishes: "餃子" }], ...o });

test("距離: 東京駅-新宿駅は約6km", () => {
  const d = distanceKm({ lat: 35.6812, lng: 139.7671 }, { lat: 35.6896, lng: 139.7006 });
  assert.ok(d > 5.5 && d < 6.5);
});

test("絞り込みと近い順", () => {
  const list = [shop({ name: "遠", lat: 36, lng: 140 }), shop({ name: "閉", status: "closed" }), shop({ name: "近", lat: 35.7, lng: 139.7 }), shop({ name: "未取得" })];
  const out = filterShops(list, { openOnly: true, q: "餃子", genre: "中華" }, { lat: 35.7, lng: 139.7 });
  assert.deepEqual(out.map((s) => s.name), ["近", "遠", "未取得"]);
  assert.equal(filterShops(list, { genre: "カレー" }).length, 0);
});

test("シーズン: 特別編はまとめ、放送順に並べる", () => {
  const ep = (series, year, date) => ({ series, year, date, title: "", dishes: "" });
  const list = [shop({ name: "後", episodes: [ep("Season1", 2012, "3月1日")] }), shop({ name: "先", episodes: [ep("Season1", 2012, "1月5日")] }),
    shop({ name: "特", episodes: [ep("特別編（2023年）", 2023, "12月31日")] })];
  assert.deepEqual(filterShops(list, { series: "Season1" }).map((s) => s.name), ["先", "後"]);
  assert.deepEqual(filterShops(list, { series: "特別編" }).map((s) => s.name), ["特"]);
});

const DATA = new URL("../data/shops.json", import.meta.url);
test("抽出データ: 必須項目があり id が重複しない", { skip: !existsSync(DATA) && "npm run data の後に実行" }, () => {
  const shops = JSON.parse(readFileSync(DATA));
  assert.ok(shops.length >= 250);
  assert.equal(new Set(shops.map((s) => s.id)).size, shops.length);
  for (const s of shops) {
    assert.ok(s.name && s.genres.length && s.episodes.length, s.name);
    assert.doesNotMatch(s.name, /[\[\]{}<>|]/);
  }
});

test("Access JWT: 正しい署名だけを通す", async () => {
  const alg = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const pair = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const cfg = { domain: "t.cloudflareaccess.com", aud: "aud1" };
  const sign = async (claims) => {
    const data = `${enc({ alg: "RS256", kid: "k1" })}.${enc({ iss: `https://${cfg.domain}`, aud: ["aud1"], exp: Date.now() / 1000 + 60, email: "A@example.com", ...claims })}`;
    const sig = await crypto.subtle.sign(alg.name, pair.privateKey, new TextEncoder().encode(data));
    return `${data}.${Buffer.from(sig).toString("base64url")}`;
  };
  assert.equal(await verifyAccessJwt(await sign({}), cfg), "a@example.com");
  assert.equal(await verifyAccessJwt(await sign({ aud: ["other"] }), cfg), null);
  assert.equal(await verifyAccessJwt(await sign({ exp: 1 }), cfg), null);
  const [h, , s] = (await sign({})).split(".");
  assert.equal(await verifyAccessJwt(`${h}.${enc({ email: "evil@example.com" })}.${s}`, cfg), null);
});
