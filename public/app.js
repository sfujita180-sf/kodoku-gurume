import { compareSeason, episodeIn, filterShops, isClosed, seasonLabel, seasonOf } from "./lib.js";

const $ = (id) => document.getElementById(id);
// 文字列は必ずテキストノードになる(HTML として解釈しない)
function el(tag, props = {}, ...children) {
  const { style, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (style) node.style.cssText = style;
  node.append(...children.flat(Infinity).filter((c) => c != null && c !== false && c !== ""));
  return node;
}
// 定数のアイコンだけを innerHTML で組み立てる
const ICONS = {
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  book: '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM5 18a2 2 0 0 1 2-2h12"/><circle cx="12" cy="10" r="2.5"/>',
  filter: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  route: '<path d="M12 3l9 9-9 9-9-9zM9 14v-2.5A1.5 1.5 0 0 1 10.500 10H15M13 8l2 2-2 2"/>',
  heart: '<path d="M12 20s-7.500-4.600-9-9.500C2 7 4.500 4.500 7.500 4.500c2 0 3.500 1.100 4.500 2.700 1-1.600 2.500-2.700 4.500-2.700 3 0 5.500 2.500 4.500 6-1.500 4.900-9 9.500-9 9.500z"/>',
  star: '<path d="m12 3 2.700 5.600 6.100.8-4.500 4.200 1.200 6.100L12 16.700l-5.500 3 1.200-6.100-4.500-4.200 6.100-.8z"/>',
  comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  share: '<path d="M12 15V3M7 7l5-4 5 4M5 12v8h14v-8"/>',
};
const icon = (name) => {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
};

const GENRES = {
  "ラーメン・麺": ["🍜", 18], "そば・うどん": ["🥢", 40], "焼肉・ホルモン": ["🔥", 6], "肉料理": ["🥩", 350],
  "とんかつ・揚げ物": ["🍤", 32], "魚・寿司": ["🍣", 200], "丼・ご飯もの": ["🍚", 44], "定食・食堂": ["🍱", 24],
  "中華": ["🥟", 10], "カレー": ["🍛", 36], "洋食・西洋料理": ["🍝", 50], "韓国料理": ["🌶️", 356],
  "アジア・エスニック": ["🌏", 150], "お好み焼き・鉄板": ["🥘", 22], "焼き鳥・居酒屋": ["🏮", 14], "喫茶・甘味": ["☕", 28], "その他": ["🍽️", 260],
};
// 「定食」のような場所の分類より、料理の種類を代表にする
const lead = (s) => s.genres.find((g) => g !== "定食・食堂" && g !== "丼・ご飯もの") || s.genres[0];
const emoji = (s) => GENRES[lead(s)]?.[0] ?? "🍽️";
const hue = (s) => `--h:${GENRES[lead(s)]?.[1] ?? 30}`;
const nameHue = (name) => `--h:${[...name].reduce((a, c) => a + c.codePointAt(0) * 47, 0) % 360}`;
// シーズンを選んでいるときは、その回の内容を見せる
const shownEpisode = (s) => episodeIn(s, f.series);
const dishes = (s) => (shownEpisode(s).dishes || shownEpisode(s).title).replace(/[(（][^()（）]*[)）]?/g, "").trim();
const distance = (s) => (here && s.km != null ? (s.km < 1 ? `${Math.round(s.km * 1000)}m` : `${s.km.toFixed(s.km < 10 ? 1 : 0)}km`) : "");

async function api(path, method = "GET", body) {
  const isBlob = body instanceof Blob;
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": isBlob ? body.type : "application/json" } : undefined,
    body: body && !isBlob ? JSON.stringify(body) : body,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw new Error(data?.error || "通信できませんでした。再読み込みしてください");
  return data;
}
let toastTimer;
function toast(message) {
  const t = $("toast");
  // 開いているダイアログの上にも出す
  ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(t);
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}
const guard = (fn) => async (...args) => {
  try { await fn(...args); } catch (e) { toast(e.message); }
};

let me, shops = [], shown = [], here = null, map = null, info = null, hereMarker = null;
const markers = new Map();
const f = { genre: "", pref: "", series: "", mine: "", openOnly: true };

/* ---------- 一覧と地図 ---------- */
// 画面に見えたカードの分だけ Google の写真を読み込む(1枚ごとに利用枠を使う)
const lazyPhotos = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    lazyPhotos.unobserve(target);
    googlePhoto(target.shop).then((g) => {
      // 撮影者名は、開いた先の大きな写真に表示する
      if (g.url) target.append(el("img", { src: g.url, alt: "", referrerPolicy: "no-referrer" }), target.querySelector(".stamp") ?? "");
    });
  }
}, { rootMargin: "100px" });

// いいね・行きたいの切り替え。カードと詳細の両方で使う
async function react(s, kind) {
  const flag = kind === "like" ? "liked" : "starred";
  await api(`/api/shops/${s.id}/reaction`, "PUT", { kind, on: !s[flag] });
  s[flag] = !s[flag];
  if (kind === "like") s.likes += s[flag] ? 1 : -1;
  else if (s[flag]) toast("行きたいリストに入れました");
}
function quick(s) {
  const box = el("div", { className: "quick" });
  const button = (kind, flag, name, label, count) => el("button", {
    type: "button", className: `${kind} ${s[flag] ? "on" : ""}`, ariaLabel: label, ariaPressed: String(!!s[flag]),
    onclick: guard(async () => { await react(s, kind); paint(); render(); }),
  }, icon(name), count || "");
  const paint = () => box.replaceChildren(
    button("star", "starred", "star", "行きたい"),
    button("like", "liked", "heart", "いいね", s.likes),
    el("button", { type: "button", ariaLabel: "コメント", onclick: () => openShop(s, "comments") }, icon("comment"), s.comments || ""));
  paint();
  return box;
}
function thumb(s) {
  const node = el("div", { className: "thumb", style: hue(s) }, emoji(s),
    s.cover && el("img", { src: `/api/photos/${s.cover}`, alt: "", loading: "lazy" }),
    s.visited && el("span", { className: "stamp" }, "済"));
  if (!s.cover && s.place_id) { node.shop = s; lazyPhotos.observe(node); }
  return node;
}
const avatar = (name, small) => el("span", { className: `avatar ${small ? "small" : ""}`, style: nameHue(name), title: name }, [...name][0]);
function card(s) {
  const main = el("button", { className: "card", type: "button", onclick: () => openShop(s) },
    thumb(s),
    el("div", { className: "body" },
      el("h3", {}, s.name),
      el("div", { className: "meta" }, [distance(s), s.area || s.pref, s.genres[0]].filter(Boolean).join(" · ")),
      el("div", { className: "dish" }, dishes(s)),
      s.visitors.length > 0 && el("div", { className: "visitors" },
        s.visitors.map((v) => avatar(v.name, true)), el("span", { className: "meta" }, "が行った")),
      el("div", { className: "pills" },
        isClosed(s) && el("span", { className: "pill red" }, "閉店"),
        s.status === "moved" && el("span", { className: "pill red" }, "移転"),
        s.rating && el("span", { className: "pill gold" }, `★ ${s.rating.toFixed(1)}`),
        el("span", { className: "pill" }, `${seasonLabel(seasonOf(shownEpisode(s).series))} ${shownEpisode(s).no}`))));
  return el("div", { className: "card-wrap" }, main, quick(s));
}

let renderLimit = 40;
function render() {
  shown = filterShops(shops, { ...f, q: $("q").value }, here);
  $("count").textContent = [f.series && seasonLabel(f.series), here ? `近くの ${shown.length} 軒` : `${shown.length} 軒${f.series ? "" : "の名店"}`].filter(Boolean).join("　");
  $("filterBtn").classList.toggle("on", !!(f.pref || f.series || f.mine || !f.openOnly));
  paintCards();
  drawMarkers();
}
function paintCards() {
  $("cards").replaceChildren(...(shown.length
    ? shown.slice(0, renderLimit).map((s) => card(s))
    : [el("div", { className: "empty" }, el("b", {}, "🍽️"), "条件に合う店がありません。しぼり込みをゆるめてみてください")]));
}

function drawMarkers() {
  if (!map) return;
  const { AdvancedMarkerElement } = google.maps.marker;
  const visible = new Set(shown.map((s) => s.id));
  for (const [id, m] of markers) if (!visible.has(id)) { m.map = null; markers.delete(id); }
  for (const s of shown) {
    if (s.lat == null) continue;
    const state = s.visited ? "visited" : s.starred ? "starred" : isClosed(s) ? "closed" : "";
    let m = markers.get(s.id);
    if (!m) {
      m = new AdvancedMarkerElement({ map, position: { lat: s.lat, lng: s.lng }, title: s.name, content: el("div", {}, el("span")), gmpClickable: true });
      m.addEventListener("gmp-click", () => showPreview(s));
      markers.set(s.id, m);
    }
    m.content.className = `pin ${state} ${s.id === selected ? "selected" : ""}`;
    m.content.firstChild.textContent = emoji(s);
  }
}
function showPreview(s) {
  $("preview").replaceChildren(
    el("button", { className: "close", type: "button", ariaLabel: "閉じる", onclick: hidePreview }, icon("x")), card(s));
  $("preview").hidden = false;
  map?.panTo({ lat: s.lat, lng: s.lng });
}
const hidePreview = () => { $("preview").hidden = true; };

/* ---------- 下から引き出すシート ---------- */
function setupSheet() {
  const sheet = $("sheet"), grab = $("grab");
  let start = null;
  grab.onpointerdown = (e) => {
    if (document.body.dataset.view !== "map" || matchMedia("(min-width:900px)").matches) return;
    start = { y: e.clientY, top: new DOMMatrix(getComputedStyle(sheet).transform).m42, moved: 0 };
    grab.setPointerCapture(e.pointerId);
    sheet.classList.add("dragging");
  };
  grab.onpointermove = (e) => {
    if (!start) return;
    start.moved = e.clientY - start.y;
    sheet.style.transform = `translateY(${Math.max(0, Math.min(start.top + start.moved, sheet.offsetHeight - 110))}px)`;
  };
  grab.onpointerup = grab.onpointercancel = () => {
    if (!start) return;
    const order = ["peek", "half", "full"];
    const i = order.indexOf(sheet.dataset.snap);
    const { moved } = start;
    const step = Math.abs(moved) > 260 ? 2 : 1;
    sheet.dataset.snap = Math.abs(moved) < 6 ? (i === 0 ? "half" : "peek") : order[Math.max(0, Math.min(2, i + (moved < 0 ? step : -step)))];
    sheet.style.transform = "";
    sheet.classList.remove("dragging");
    start = null;
  };
  $("cards").onscroll = (e) => {
    const c = e.target;
    if (renderLimit < shown.length && c.scrollTop + c.clientHeight > c.scrollHeight - 600) { renderLimit += 40; paintCards(); }
  };
}
const refresh = () => { renderLimit = 40; hidePreview(); $("cards").scrollTop = 0; render(); };

/* ---------- ジャンルと絞り込み ---------- */
const seasons = () => [...new Set(shops.flatMap((s) => s.episodes.map((e) => seasonOf(e.series))))].sort(compareSeason);

// 選んだシーズンの店が収まるように地図を動かす(海外を含めると引きすぎるので国内だけ)
function fitMap() {
  if (!map) return;
  const points = shown.filter((s) => s.lat != null && s.pref !== "海外");
  if (!f.series || !points.length) return;
  const bounds = new google.maps.LatLngBounds();
  for (const s of points) bounds.extend({ lat: s.lat, lng: s.lng });
  map.fitBounds(bounds, { top: 180, bottom: 200, left: 30, right: 30 });
}
function pickSeason(value) {
  f.series = value;
  paintSeasons();
  refresh();
  fitMap();
}
function paintSeasons() {
  const scroll = $("seasons").scrollLeft;
  $("seasons").replaceChildren(...["", ...seasons()].map((key) => el("button", {
    type: "button", className: `chip ${f.series === key ? "on" : ""}`, ariaPressed: String(f.series === key),
    onclick: () => pickSeason(f.series === key ? "" : key),
  }, key ? seasonLabel(key) : "全シーズン")));
  $("seasons").scrollLeft = scroll;
}

function paintChips() {
  const chip = (label, value) => el("button", {
    type: "button", className: `chip ${f.genre === value ? "on" : ""}`,
    onclick: () => { f.genre = f.genre === value ? "" : value; for (const c of $("chips").children) c.classList.remove("on"); paintChips(); refresh(); },
  }, label);
  const count = Object.keys(GENRES).map((g) => [g, shops.filter((s) => s.genres.includes(g)).length]).filter(([g, n]) => n && g !== "その他");
  const scroll = $("chips").scrollLeft;
  $("chips").replaceChildren(chip("すべて", ""), ...count.sort((a, b) => b[1] - a[1]).map(([g]) => chip(`${GENRES[g][0]} ${g}`, g)));
  $("chips").scrollLeft = scroll;
}

function openFilters() {
  const modal = $("modal");
  const group = (title, key, choices) => {
    const wrap = el("div", { className: "wrap" });
    const paint = () => wrap.replaceChildren(...choices.map(([value, label]) => el("button", {
      type: "button", className: `chip ${f[key] === value ? "on" : ""}`, onclick: () => { f[key] = value; paint(); apply(); if (key === "series") { paintSeasons(); fitMap(); } },
    }, label)));
    paint();
    return [el("h2", {}, title), wrap];
  };
  const done = el("button", { className: "primary", type: "button", onclick: () => modal.close() });
  const apply = () => { refresh(); done.textContent = `${shown.length} 軒を見る`; };
  const prefs = Map.groupBy(shops, (s) => s.pref || "その他");
  modal.replaceChildren(...[
    group("マイリスト", "mine", [["", "すべて"], ["starred", "★ 行きたい"], ["visited", "行った"], ["unvisited", "まだ"]]),
    group("営業状況", "openOnly", [[true, "閉店を除く"], [false, "閉店も表示"]]),
    group("エリア", "pref", [["", "全国"], ...[...prefs].sort((a, b) => b[1].length - a[1].length).map(([p, l]) => [p, `${p} ${l.length}`])]),
    group("放送回", "series", [["", "すべて"], ...seasons().map((x) => [x, seasonLabel(x)])]),
    done,
  ].flat());
  apply();
  modal.showModal();
  modal.scrollTop = 0;
}

/* ---------- 店の詳細 ---------- */
// 長辺1600px の JPEG に縮小する
async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = el("canvas", { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) });
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, ng) => canvas.toBlob((b) => (b ? ok(b) : ng(new Error("写真を変換できません"))), "image/jpeg", 0.85));
}

const mapsUrl = (s) => "https://www.google.com/maps/search/?api=1&query=" +
  encodeURIComponent(`${s.name} ${s.pref} ${s.area}`) +
  (s.place_id ? `&query_place_id=${s.place_id}` : "");
const stars = (n) => n ? el("span", { className: "stars" }, "★".repeat(n)) : null;
const who = (name, ...extra) => el("div", { className: "who" },
  el("span", { className: "avatar", style: nameHue(name) }, [...name][0]), el("strong", {}, name), ...extra);

// 同じ店を開き直しても取り直さない(画面を閉じるまでメモリに持つだけ)
const gphotos = new Map();
let photoLimit = false; // 今月の上限に達したら、それ以上は問い合わせない
function googlePhoto(s) {
  if (!s.place_id || (photoLimit && !gphotos.has(s.id))) return Promise.resolve({});
  if (!gphotos.has(s.id)) gphotos.set(s.id, api(`/api/shops/${s.id}/gphoto`).then((g) => { photoLimit ||= !!g.limited; return g; }).catch(() => { gphotos.delete(s.id); return {}; }));
  return gphotos.get(s.id);
}
// 撮影者の表示は Google の利用条件
const googleSlide = (s, g) => el("figure", {},
  el("img", { src: g.url, alt: `${s.name}の写真(Googleマップ)`, referrerPolicy: "no-referrer" }),
  el("figcaption", {}, "写真: ",
    g.authorUrl ? el("a", { href: g.authorUrl, target: "_blank", rel: "noopener", style: "color:#fff" }, g.author) : g.author,
    " / Google マップ"));

// PC の地図表示では、地図をその店へ動かし、詳細は左の欄に重ねる(地図が隠れないように)
let selected = null;
const sidePanel = () => document.body.dataset.view === "map" && matchMedia("(min-width:900px)").matches;
function select(id) {
  markers.get(selected)?.content.classList.remove("selected");
  selected = id;
  markers.get(selected)?.content.classList.add("selected");
}
function focusMap(s) {
  if (!map || s.lat == null) return toast("この店は地図上の位置が未登録です");
  hidePreview();
  map.setZoom(Math.max(map.getZoom(), 16));
  map.panTo({ lat: s.lat, lng: s.lng });
  select(s.id);
}

async function openShop(s, focus) {
  const dialog = $("detail");
  const hero = el("div", { className: "hero", style: hue(s) }, emoji(s));
  const records = el("div", {});
  const action = (name, label, props = {}, tag = "button") =>
    el(tag, { className: "action", ...(tag === "button" ? { type: "button" } : {}), ...props }, el("i", {}, icon(name)), el("span", {}, label));

  const toggle = (kind, flag, name, label) => {
    const btn = action(name, "");
    const paint = () => { btn.className = `action ${kind} ${s[flag] ? "on" : ""}`; btn.lastChild.textContent = label(); btn.ariaPressed = String(!!s[flag]); };
    btn.onclick = guard(async () => { await react(s, kind); paint(); render(); });
    paint();
    return btn;
  };

  const reload = async () => {
    const r = await api(`/api/shops/${s.id}`);
    // 一覧側の「行った人」も取り直す
    s.visitors = (await api("/api/shops")).find((x) => x.id === s.id)?.visitors ?? [];
    s.cover = r.photos[0]?.id;
    s.visits = r.visits.length;
    s.visited = r.visits.some((v) => v.me);
    const rated = r.visits.filter((v) => v.rating);
    s.rating = rated.length ? rated.reduce((a, v) => a + v.rating, 0) / rated.length : null;
    s.comments = r.comments.length;
    render();
    render();
    const remove = (type, id) => el("button", { className: "meta", type: "button", onclick: guard(async () => {
      if (!confirm("削除しますか？")) return;
      await api(`/api/${type}/${id}`, "DELETE");
      await reload();
    }) }, "削除");

    const g = await googlePhoto(s);
    const slides = [...r.photos.map((p, i) => el("figure", {},
      el("img", { src: `/api/photos/${p.id}`, alt: `${s.name}の写真`, loading: i ? "lazy" : "eager" }),
      el("figcaption", {}, `${p.name} ${i + 1}/${r.photos.length}`,
        p.mine && el("button", { type: "button", style: "color:#fff", onclick: guard(async () => {
          if (!confirm("この写真を削除しますか？")) return;
          await api(`/api/photos/${p.id}`, "DELETE"); await reload();
        }) }, "削除")))), g.url && googleSlide(s, g)].filter(Boolean);
    hero.replaceChildren(slides.length ? el("div", { className: "gallery" }, slides) : emoji(s));

    const comment = el("input", { placeholder: "ひとこと残す", required: true, maxLength: 1000, ariaLabel: "コメント" });
    records.replaceChildren(
      r.visits.length ? el("h2", {}, "巡礼の記録") : "",
      ...r.visits.map((v) => el("div", { className: "box" },
        who(v.name, el("span", { className: "meta" }, v.visited_on.replaceAll("-", "."), v.mine && remove("visits", v.id))),
        stars(v.rating), v.memo && el("div", {}, v.memo))),
      el("h2", { id: "commentHead" }, "コメント"),
      ...r.comments.map((c) => el("div", { className: "box" },
        who(c.name, el("span", { className: "meta" }, c.mine && remove("comments", c.id))), c.body)),
      el("form", { className: "composer", onsubmit: guard(async (e) => {
        e.preventDefault();
        await api(`/api/shops/${s.id}/comments`, "POST", { body: comment.value });
        await reload();
      }) }, comment, el("button", { className: "chip on" }, "送信")),
    );
  };

  dialog.replaceChildren(...[
    el("button", { className: "back", type: "button", ariaLabel: "戻る", onclick: () => dialog.close() }, icon("back")),
    hero,
    el("div", { className: "content" },
      el("h1", {}, s.name),
      el("div", { className: "meta" }, [s.pref, s.area, distance(s)].filter(Boolean).join(" · ")),
      el("div", { className: "pills" },
        isClosed(s) && el("span", { className: "pill red" }, "閉店"),
        s.status === "moved" && el("span", { className: "pill red" }, "移転"),
        s.genres.map((g) => el("span", { className: "pill" }, `${GENRES[g]?.[0] ?? ""} ${g}`))),
      el("div", { className: "actions" },
        action("route", "経路", { href: mapsUrl(s), target: "_blank", rel: "noopener" }, "a"),
        toggle("star", "starred", "star", () => "行きたい"),
        toggle("like", "liked", "heart", () => (s.likes ? `いいね ${s.likes}` : "いいね")),
        action("comment", "コメント", { onclick: () => $("commentHead")?.scrollIntoView({ behavior: "smooth" }) }),
        action("share", "共有", { onclick: guard(async () => {
          const data = { title: s.name, text: `${s.name}（${s.area || s.pref}）`, url: mapsUrl(s) };
          if (navigator.share) await navigator.share(data).catch(() => {});
          else { await navigator.clipboard.writeText(`${data.text} ${data.url}`); toast("コピーしました"); }
        }) })),
      el("a", { className: "gmap", href: mapsUrl(s), target: "_blank", rel: "noopener" }, icon("map"), "Googleマップで写真・口コミを見る"),
      el("h2", {}, "ドラマで食べたもの"),
      s.episodes.map((e) => el("div", { className: "box" },
        el("div", { className: "meta" }, `${e.series} ${e.no}　${e.year ?? ""}年${e.date}放送`),
        el("strong", {}, e.title),
        e.dishes && el("div", {}, e.dishes))),
      records,
      el("h2", {}, "お店の情報"),
      el("div", { className: "box" },
        el("div", {}, [s.pref, s.area].filter(Boolean).join(" ")),
        s.lat == null && el("div", { className: "meta" }, "地図上の位置は未登録です"),
        el("div", { className: "meta" }, "住所と営業時間は Googleマップで確認してください"),
        s.note && el("div", { className: "meta" }, `注記: ${s.note}`),
        el("div", { className: "meta" }, "訪問前に営業状況を確認してください"),
        me.admin && el("button", { type: "button", className: "meta", style: "text-decoration:underline", onclick: guard(async () => {
          const query = prompt("検索語を指定して位置を取り直します", `${s.name} ${s.pref} ${s.area}`);
          if (!query) return;
          await api(`/api/shops/${s.id}/locate`, "POST", { query });
          await load(); dialog.close(); toast("位置を更新しました");
        }) }, "地図の位置が違う"))),
    el("div", { className: "cta" }, el("button", { className: "primary", type: "button", onclick: guard(() => openRecord(s, reload)) }, "行った！を記録する")),
  ]);
  if (dialog.open) dialog.close();
  if (sidePanel()) { dialog.show(); focusMap(s); } else dialog.showModal();
  dialog.scrollTop = 0;
  await guard(reload)();
  if (focus === "comments") $("commentHead")?.scrollIntoView();
}

/* ---------- 記録の入力 ---------- */
async function openRecord(s, done) {
  const modal = $("modal");
  const others = (await api("/api/family")).members.filter((m) => m.id !== me.id);
  const companions = new Set();
  const together = others.length > 0 && el("div", {}, el("div", { className: "meta" }, "一緒に行った人(その人の記録にも残ります)"),
    el("div", { className: "wrap", style: "margin:6px 0 0" }, others.map((m) => el("button", {
      type: "button", className: "chip person", ariaPressed: "false", onclick: (e) => {
        const on = !companions.has(m.id);
        companions[on ? "add" : "delete"](m.id);
        e.currentTarget.classList.toggle("on", on);
        e.currentTarget.ariaPressed = String(on);
      },
    }, avatar(m.name, true), m.name))));
  let rating = 0;
  const rate = el("div", { className: "rate", role: "group", ariaLabel: "評価" }, [1, 2, 3, 4, 5].map((n) =>
    el("button", { type: "button", ariaLabel: `星${n}`, onclick: () => {
      rating = rating === n ? 0 : n;
      [...rate.children].forEach((b, i) => b.classList.toggle("on", i < rating));
    } }, "★")));
  const date = el("input", { type: "date", className: "field", required: true, value: new Date().toLocaleDateString("sv-SE") });
  const memo = el("textarea", { className: "field", placeholder: "何を食べた？ どうだった？", rows: 3, maxLength: 2000 });
  const label = el("span", {}, "📷 写真を追加");
  const file = el("input", { type: "file", accept: "image/*", multiple: true, onchange: () => {
    label.textContent = file.files.length ? `📷 ${file.files.length}枚を選びました` : "📷 写真を追加";
  } });
  const submit = el("button", { className: "primary" }, "スタンプを押す");
  let saved = false; // 写真だけ失敗して再送しても、訪問は二重に登録しない
  const form = el("form", { onsubmit: guard(async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      if (!saved) {
        await api(`/api/shops/${s.id}/visits`, "POST", { visited_on: date.value, rating: rating || null, memo: memo.value, companions: [...companions] });
        saved = true;
      }
      for (const x of file.files) await api(`/api/shops/${s.id}/photos`, "POST", await shrink(x));
    } finally { submit.disabled = false; if (saved) await done(); }
    modal.replaceChildren(
      el("div", { className: "bigstamp" }, "巡礼"),
      el("h2", { style: "text-align:center" }, `${shops.filter((x) => x.visited).length} 軒目を記録しました`),
      el("p", { className: "meta", style: "text-align:center" }, s.name),
      el("button", { className: "primary", type: "button", onclick: () => modal.close() }, "とじる"));
  }) }, rate, date, together, el("label", { className: "pick" }, file, label), memo, submit);
  modal.replaceChildren(
    el("div", { className: "row-between" }, el("h2", {}, s.name),
      el("button", { type: "button", className: "icon-btn", ariaLabel: "閉じる", onclick: () => modal.close() }, icon("x"))),
    form);
  modal.showModal();
}

/* ---------- 巡礼帳 ---------- */
async function paintBook() {
  const family = await api("/api/family");
  const log = family.visits.filter((v) => v.user_id === me.id);
  const byId = new Map(shops.map((s) => [s.id, s]));
  const visited = shops.filter((s) => s.visited);
  const starred = shops.filter((s) => s.starred);
  const pct = (visited.length / shops.length) * 100;
  const show = (patch) => { Object.assign(f, { genre: "", pref: "", series: "", mine: "", openOnly: false }, patch); $("q").value = ""; paintChips(); paintSeasons(); switchView("list"); refresh(); };
  const stat = (n, label, mine) => el("button", { type: "button", className: "stat", onclick: () => show({ mine }) }, el("b", {}, String(n)), label);
  const series = Map.groupBy(shops.flatMap((s) => [...new Set(s.episodes.map((e) => seasonOf(e.series)))].map((name) => ({ name, s }))), (x) => x.name);

  $("book").replaceChildren(...[
    el("div", { className: "cover" },
      el("div", { className: "ring", style: `--p:${pct}%` }, el("div", {}, String(visited.length), el("small", {}, `/ ${shops.length} 軒`))),
      el("div", {},
        el("h1", {}, `${me.name} の`, el("br"), "巡礼帳"),
        el("button", { type: "button", onclick: guard(async () => {
          const name = prompt("表示名", me.name);
          if (name?.trim()) { me.name = (await api("/api/me", "PUT", { name })).name; await paintBook(); }
        }) }, "名前を変える"))),
    el("div", { className: "block" }, el("div", { className: "stats" },
      stat(visited.length, "行った", "visited"), stat(starred.length, "行きたい", "starred"), stat(shops.length - visited.length, "これから", "unvisited"))),
    el("div", { className: "block" }, el("h2", {}, "家族の巡礼"), familyBlock(family, byId)),
    el("div", { className: "block" }, el("h2", {}, "最近の足あと"),
      log.length ? el("div", { style: "display:grid;gap:10px" }, log.slice(0, 10).filter((v) => byId.has(v.shop_id)).map((v) => el("div", {},
        el("div", { className: "meta" }, v.visited_on.replaceAll("-", "."), " ", stars(v.rating)), card(byId.get(v.shop_id)))))
        : el("div", { className: "empty" }, el("b", {}, "👣"), "最初の一軒を記録すると、ここに並びます")),
    el("div", { className: "block" }, el("h2", {}, "スタンプ帳"),
      [...series].sort((a, b) => compareSeason(a[0], b[0])).map(([name, list]) => el("button", { type: "button", className: "series", onclick: () => show({ series: name }) },
        el("div", { className: "row" }, el("span", {}, seasonLabel(name)), el("span", { className: "meta" }, `${list.filter((x) => x.s.visited).length} / ${list.length}`)),
        el("div", { className: "stamps" }, list.map((x) => el("i", { className: x.s.visited ? "got" : "", title: x.s.name })))))),
    me.admin && me.mapsKey && shops.some((s) => s.lat == null) && el("div", { className: "block" },
      el("button", { type: "button", className: "chip", onclick: guard(async (e) => {
        const btn = e.target; btn.disabled = true;
        let r;
        do { r = await api("/api/admin/geocode", "POST"); btn.textContent = `取得中… 残り ${r.remaining} 件`; } while (r.remaining > 0 && r.processed > 0);
        await load(); toast("位置情報を更新しました"); await paintBook();
      }) }, "店の位置情報を取得する")),
    el("p", { className: "note" }, "非公式のファンアプリです。店舗情報の出典: ",
      el("a", { href: "https://ja.wikipedia.org/wiki/%E5%AD%A4%E7%8B%AC%E3%81%AE%E3%82%B0%E3%83%AB%E3%83%A1_(%E3%83%86%E3%83%AC%E3%83%93%E3%83%89%E3%83%A9%E3%83%9E)", target: "_blank", rel: "noopener" }, "Wikipedia"),
      " (CC BY-SA 4.0)"),
  ].filter(Boolean));
}

// 家族ごとの達成数と、全員の最近の足あと
function familyBlock({ members, visits }, byId) {
  const rows = members.map((m) => ({ ...m, count: new Set(visits.filter((v) => v.user_id === m.id && byId.has(v.shop_id)).map((v) => v.shop_id)).size }))
    .sort((a, b) => b.count - a.count);
  const name = new Map(members.map((m) => [m.id, m.name]));
  return el("div", {},
    rows.map((m) => el("div", { className: "member" }, avatar(m.name),
      el("div", { className: "bar" },
        el("div", { className: "row" }, el("strong", {}, m.name), el("span", { className: "meta" }, `${m.count} 軒`)),
        el("div", { className: "track" }, el("i", { style: `width:${(m.count / shops.length) * 100}%` }))))),
    visits.filter((v) => byId.has(v.shop_id)).slice(0, 10).map((v) => el("button", {
      type: "button", className: "foot", onclick: () => openShop(byId.get(v.shop_id)),
    }, avatar(name.get(v.user_id) ?? "?", true),
      el("span", {}, `${name.get(v.user_id) ?? "?"} が ${byId.get(v.shop_id).name}`),
      el("span", { className: "meta" }, v.visited_on.slice(5).replace("-", "/")))));
}

/* ---------- 起動 ---------- */
function switchView(view) {
  document.body.dataset.view = view;
  $("detail").close();
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.view === view);
  hidePreview();
  if (view === "book") guard(paintBook)();
}

function locate() {
  toast("現在地を確認しています…");
  navigator.geolocation.getCurrentPosition((pos) => {
    here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    $("near").classList.add("on");
    if (map) {
      hereMarker ??= new google.maps.marker.AdvancedMarkerElement({ map, content: el("div", { className: "me-dot" }) });
      hereMarker.position = here;
      map.setCenter(here);
      map.setZoom(14);
    }
    refresh();
    if (document.body.dataset.view === "map") $("sheet").dataset.snap = "half";
  }, () => toast("現在地を使えません。位置情報を許可してください"), { enableHighAccuracy: true, timeout: 10000 });
}

async function loadMap() {
  if (!me.mapsKey) {
    $("mapMsg").textContent = "地図は準備中です。下の一覧から探せます。";
    $("mapMsg").hidden = false;
    return;
  }
  await new Promise((ok, ng) => {
    window.onMapsReady = ok;
    document.head.append(el("script", {
      src: `https://maps.googleapis.com/maps/api/js?key=${me.mapsKey}&libraries=marker&language=ja&loading=async&callback=onMapsReady`,
      onerror: () => ng(new Error("地図を読み込めません")),
    }));
  });
  map = new google.maps.Map($("map"), {
    center: here ?? { lat: 35.685, lng: 139.745 }, zoom: 12, mapId: me.mapId,
    disableDefaultUI: true, gestureHandling: "greedy", clickableIcons: false,
    colorScheme: matchMedia("(prefers-color-scheme: dark)").matches ? "DARK" : "LIGHT",
  });
  map.addListener("click", hidePreview);
  const zoomed = () => $("map").classList.toggle("far", map.getZoom() < 13);
  map.addListener("zoom_changed", zoomed);
  zoomed();
  render();
}

async function load() {
  shops = await api("/api/shops");
  paintChips();
  paintSeasons();
  render();
}

guard(async () => {
  const tabs = { map: "地図", list: "一覧", book: "巡礼帳" };
  for (const b of $("tabs").children) {
    b.type = "button";
    b.append(icon(b.dataset.view), tabs[b.dataset.view]);
    b.onclick = () => switchView(b.dataset.view);
  }
  $("filterBtn").append(icon("filter"));
  $("near").append(icon("locate"));
  $("near").onclick = locate;
  $("filterBtn").onclick = openFilters;
  $("q").oninput = refresh;
  $("q").onfocus = () => { if (document.body.dataset.view === "map") $("sheet").dataset.snap = "half"; };
  $("lucky").onclick = () => {
    // 近くの候補があればその中から選ぶ
    const pool = shown.filter((s) => !s.visited && !isClosed(s));
    const from = here ? pool.slice(0, 10) : pool;
    if (!from.length) return toast("候補がありません");
    openShop(from[Math.floor(Math.random() * from.length)]);
  };
  // 背景タップで閉じる
  $("modal").onclick = (e) => { if (e.target === $("modal") && e.clientY < $("modal").getBoundingClientRect().top) $("modal").close(); };
  for (const d of [$("modal"), $("detail")]) d.addEventListener("close", () => document.body.append($("toast")));
  $("detail").addEventListener("close", () => { if (!$("detail").open) select(null); });
  setupSheet();
  me = await api("/api/me");
  await load();
  await loadMap();
})();
