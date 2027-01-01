// 画面に依存しない絞り込みと距離の計算
export function distanceKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export const isClosed = (s) => s.status === "closed";

// 年ごとに分かれている特別編・配信版はまとめて扱う
export const seasonOf = (series) =>
  series.startsWith("特別編") ? "特別編" : series.startsWith("配信") ? "配信" : series.startsWith("劇映画") ? "劇映画" : series;
export const seasonLabel = (key) => key.replace(/^Season/, "シーズン");
const ORDER = ["特別編", "配信", "劇映画"];
export const compareSeason = (a, b) => (ORDER.indexOf(a) - ORDER.indexOf(b)) || a.localeCompare(b, "ja", { numeric: true });
export const episodeIn = (shop, season) => shop.episodes.find((e) => seasonOf(e.series) === season) ?? shop.episodes[0];
const aired = (e) => {
  const [, month = 0, day = 0] = /(\d+)月\s*(\d+)日/.exec(e.date ?? "") ?? [];
  return (e.year ?? 0) * 10000 + Number(month) * 100 + Number(day);
};

export function filterShops(shops, f, here) {
  const words = (f.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const out = shops.filter((s) => {
    if (f.openOnly && isClosed(s)) return false;
    if (f.genre && !s.genres.includes(f.genre)) return false;
    if (f.pref && (s.pref || "その他") !== f.pref) return false;
    if (f.series && !s.episodes.some((e) => seasonOf(e.series) === f.series)) return false;
    if (f.mine === "starred" && !s.starred) return false;
    if (f.mine === "visited" && !s.visited) return false;
    if (f.mine === "unvisited" && s.visited) return false;
    if (!words.length) return true;
    const hay = [s.name, s.pref, s.area, ...s.genres, ...s.episodes.flatMap((e) => [e.title, e.dishes])]
      .join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  if (here) {
    for (const s of out) s.km = s.lat == null ? null : distanceKm(here, s);
    out.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
  } else if (f.series) {
    out.sort((a, b) => aired(episodeIn(a, f.series)) - aired(episodeIn(b, f.series))); // 放送順
  }
  return out;
}
