// data/shops.json -> data/seed.sql (位置情報や記録は消さずに店舗情報だけ更新する)
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("..", import.meta.url);
const shops = JSON.parse(readFileSync(new URL("data/shops.json", root), "utf8"));
const q = (v) => `'${String(v).replaceAll("'", "''")}'`;

const sql = shops.map((s) => {
  const values = [s.id, s.name, s.pref, s.area, JSON.stringify(s.genres), s.status, s.note, JSON.stringify(s.episodes)];
  return `INSERT INTO shops (id,name,pref,area,genres,status,note,episodes) VALUES (${values.map(q).join(",")})
ON CONFLICT(id) DO UPDATE SET name=excluded.name,pref=excluded.pref,area=excluded.area,genres=excluded.genres,status=excluded.status,note=excluded.note,episodes=excluded.episodes;`;
});
writeFileSync(new URL("data/seed.sql", root), sql.join("\n") + "\n");
console.log(`seed.sql: ${sql.length} shops`);
