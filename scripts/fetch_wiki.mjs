// 日本語版 Wikipedia の記事本文(wikitext)を data/raw/drama.wiki に保存する
import { mkdirSync, writeFileSync } from "node:fs";

const title = "孤独のグルメ_(テレビドラマ)";
const url = `https://ja.wikipedia.org/w/index.php?title=${encodeURIComponent(title)}&action=raw`;
const res = await fetch(url, { headers: { "User-Agent": "kodoku-gurume-data/1.0" } });
if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
const dir = new URL("../data/raw/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("drama.wiki", dir), await res.text());
console.log("data/raw/drama.wiki を保存しました");
