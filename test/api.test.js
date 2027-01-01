// 権限と入力チェックを、実際の Worker と SQLite で確かめる(データはすべて架空)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import { stripJpegMetadata } from "../src/jpeg.js";

function d1(db) {
  const statement = (sql, args = []) => {
    const run = (method) => db.prepare(sql)[method](...args);
    return {
      bind: (...a) => statement(sql, a),
      first: async () => run("get") ?? null,
      all: async () => ({ results: run("all") }),
      run: async () => ({ meta: { changes: Number(run("run").changes) } }),
      query: /^\s*SELECT/i.test(sql),
    };
  };
  return { prepare: (sql) => statement(sql), batch: async (list) => Promise.all(list.map((s) => (s.query ? s.all() : s.run()))) };
}

function setup() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  db.exec("INSERT INTO shops (id,name,genres,episodes) VALUES ('abc123','テスト食堂','[]','[]')");
  const files = new Map();
  const env = { DB: d1(db), PHOTOS: { put: async (k, v) => files.set(k, v), get: async () => null, delete: async (k) => files.delete(k) },
    ASSETS: { fetch: async () => new Response("asset") } };
  const call = async (user, method, path, body, headers = {}) => {
    const isBytes = body instanceof Uint8Array;
    const res = await worker.fetch(new Request(`http://localhost${path}`, {
      method, body: body && !isBytes ? JSON.stringify(body) : body,
      headers: { Origin: "http://localhost", ...headers },
    }), { ...env, DEV_USER: user });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
  };
  return { call, files };
}

test("ログインしていなければ、画面もAPIも返さない", async () => {
  const env = {};
  for (const path of ["/", "/app.js", "/api/shops"]) {
    // localhost 以外では DEV_USER が効かない
    const res = await worker.fetch(new Request(`https://example.com${path}`), { ...env, DEV_USER: "a@example.com" });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  }
});

test("他サイトからの呼び出しを拒否する", async () => {
  const { call } = setup();
  assert.equal((await call("a@example.com", "GET", "/api/shops", null, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await call("a@example.com", "POST", "/api/shops/abc123/comments", { body: "x" }, { Origin: "https://evil.example" })).status, 403);
});

test("他人の記録は削除できず、記録した人と本人は削除できる", async () => {
  const { call } = setup();
  const b = (await call("b@example.com", "GET", "/api/me")).data;
  await call("c@example.com", "GET", "/api/me");
  await call("a@example.com", "POST", "/api/shops/abc123/visits", { visited_on: "2027-01-01", companions: [b.id] });
  const visits = async (user) => (await call(user, "GET", "/api/shops/abc123")).data.visits;
  const ofB = (await visits("b@example.com")).find((v) => v.me);
  assert.equal((await call("c@example.com", "DELETE", `/api/visits/${ofB.id}`)).status, 404);
  assert.equal((await call("b@example.com", "DELETE", `/api/visits/${ofB.id}`)).status, 200);
  assert.equal((await visits("a@example.com")).length, 1);
});

test("メールアドレスは応答に含まれない", async () => {
  const { call } = setup();
  await call("taro.secret@example.com", "POST", "/api/shops/abc123/comments", { body: "うまい" });
  for (const path of ["/api/shops", "/api/shops/abc123", "/api/family", "/api/me"]) {
    assert.doesNotMatch(JSON.stringify((await call("taro.secret@example.com", "GET", path)).data), /@example\.com/);
  }
});

test("日付の形式を確認し、管理操作は管理者だけ", async () => {
  const { call } = setup();
  assert.equal((await call("a@example.com", "POST", "/api/shops/abc123/visits", { visited_on: "2027-02-31" })).status, 400);
  const res = await worker.fetch(new Request("http://localhost/api/admin/geocode", { method: "POST", headers: { Origin: "http://localhost" } }),
    { DB: d1(new DatabaseSync(":memory:")), DEV_USER: "a@example.com", ADMIN_EMAILS: "boss@example.com" });
  assert.notEqual(res.status, 200);
});

// SOI, Exif(APP1), 量子化表, 走査データ, EOI, 末尾の余分なデータ
const seg = (marker, text) => [0xff, marker, 0, text.length + 2, ...Buffer.from(text)];
const jpeg = new Uint8Array([0xff, 0xd8, ...seg(0xe1, "Exif GPS=35.0,139.0"), ...seg(0xdb, "table"), ...seg(0xda, "hd"),
  1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9, ...Buffer.from("TRAILING-GPS")]);

test("写真の撮影位置などを取り除いて保存する", async () => {
  const out = Buffer.from(stripJpegMetadata(jpeg));
  assert.ok(!out.includes("GPS"));
  assert.ok(out.includes("table"));
  assert.deepEqual([...out.subarray(-10)], [1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 0xff, 0xd9]);
  assert.equal(stripJpegMetadata(new Uint8Array([1, 2, 3])), null);
  const { call, files } = setup();
  assert.equal((await call("a@example.com", "POST", "/api/shops/abc123/photos", jpeg)).status, 201);
  assert.ok(!Buffer.from([...files.values()][0]).includes("GPS"));
});
