"""日本語版 Wikipedia の各話一覧(wikitext)から店舗データ data/shops.json を作る。

出典: https://ja.wikipedia.org/wiki/孤独のグルメ_(テレビドラマ) (CC BY-SA 4.0)
使うのは 放送回・地名・店名・料理名・閉店/移転の注記 という事実情報のみ。
"""
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data/raw/drama.wiki"
OUT = ROOT / "data/shops.json"

# 上から順に判定するのではなく、該当するジャンルをすべて付ける
GENRES = {
    "ラーメン・麺": r"ラーメン|らーめん|拉麺|つけ麺|担々麺|担担麺|タンメン|ちゃんぽん|まぜそば|油そば|刀削麺|フォー|冷麺|ビャンビャン",
    "そば・うどん": r"(?<!焼き)(?<!焼)(?<!中華)(?<!まぜ)(?<!油)そば(?!飯)|蕎麦|うどん|ほうとう|きしめん",
    "焼肉・ホルモン": r"焼肉|焼き肉|ホルモン|ジンギスカン|カルビ|ハラミ|牛タン",
    "肉料理": r"ステーキ|ハンバーグ|生姜焼|しょうが焼|すき焼|しゃぶ|ローストビーフ|角煮|ソーキ|アグー",
    "とんかつ・揚げ物": r"とんかつ|ロースかつ|ヒレかつ|ひれかつ|かつ定食|カツ定食|カツ丼|かつ丼|唐揚|から揚|からあげ|天ぷら|天丼|フライ定食|コロッケ",
    "魚・寿司": r"寿司|鮨|すし|刺身|刺し身|海鮮|煮魚|煮付|焼き魚|うなぎ|鰻|穴子|まぐろ|マグロ|サバ|さば|鯖|アジフライ|金目",
    "丼・ご飯もの": r"丼|チャーハン|炒飯|焼めし|焼き飯|オムライス|釜飯|おにぎり|炊き込み",
    "定食・食堂": r"定食|食堂|朝ご飯|バイキング",
    "中華": r"中華|餃子|麻婆|回鍋|酢豚|春巻|焼売|シュウマイ|点心|四川|上海|台湾|油淋",
    "カレー": r"カレー|ビリヤニ|タンドリー|マサラ",
    "洋食・西洋料理": r"洋食|パスタ|スパゲ|ナポリタン|ピザ|グラタン|シチュー|オムレツ|イタリア|フレンチ|スペイン|パエリア|ハンバーガー",
    "韓国料理": r"韓国|サムギョプサル|ビビンバ|チゲ|参鶏湯|サムゲタン|キンパ|タッカンマリ|スンドゥブ",
    "アジア・エスニック": r"タイ料理|ガパオ|パッタイ|トムヤム|ベトナム|インドネシア|ネパール|ミャンマー|ウイグル|シシカバブ|ケバブ|メキシコ|ブラジル|ペルー|アルゼンチン|ケソ|モロッコ|ロシア|ジョージア|アフリカ|パキスタン|インド",
    "お好み焼き・鉄板": r"お好み焼|もんじゃ|たこ焼|たこやき|焼きそば|焼そば|鉄板",
    "焼き鳥・居酒屋": r"焼き鳥|焼鳥|やきとり|串焼|もつ煮|おでん|酒場|居酒屋",
    "喫茶・甘味": r"喫茶|カフェ|珈琲|コーヒー|ケーキ|パフェ|大福|まんじゅう|饅頭|おしるこ|あんみつ|かき氷|アイス|和菓子|団子|だんご|パン屋|ベーカリー|サンドイッチ|プリン",
}

PREFS = ("北海道|東京都|京都府|大阪府|(?:青森|岩手|宮城|秋田|山形|福島|茨城|栃木|群馬|埼玉|千葉|神奈川|新潟|富山|石川|"
         "福井|山梨|長野|岐阜|静岡|愛知|三重|滋賀|兵庫|奈良|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|"
         "福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄)県")
TOKYO_WARDS = ("千代田|中央|港|新宿|文京|台東|墨田|江東|品川|目黒|大田|世田谷|渋谷|中野|杉並|豊島|北|荒川|板橋|練馬|足立|葛飾|江戸川")
TOKYO_CITIES = ("八王子|立川|武蔵野|三鷹|青梅|府中|昭島|調布|町田|小金井|小平|日野|東村山|国分寺|国立|福生|狛江|東大和|清瀬|東久留米|武蔵村山|多摩|稲城|羽村|あきる野|西東京")
OVERSEAS = r"韓国|台湾|タイ王国|タイ・|バンコク|フランス|パリ|中国|台北|ソウル|釜山|巨済|高雄|台中"


def clean(text):
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^>]*/>", "", text)
    text = re.sub(r"<ref[^>]*>.*?</ref>", "", text, flags=re.S)
    text = text.replace("{{0}}", "").replace("&amp;", "&")
    while True:
        new = re.sub(r"\{\{[^{}]*\}\}", "", text)
        if new == text:
            break
        text = new
    text = re.sub(r"\[\[(?:[^\[\]|]*\|)?([^\[\]|]*)\]\]", r"\1", text)
    text = re.sub(r"\[https?://\S+\s+([^\]]*)\]", r"\1", text)
    text = re.sub(r"'{2,}", "", text)
    return text


def plain(s):
    s = re.sub(r"<br\s*/?>", " ", s)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"[\s　]+", " ", s).strip(" |→")


def cells(row):
    # 行頭の "|" で始まるセル区切りを "||" にそろえる
    row = re.sub(r"\n[|!](?![-}])", "||", "\n" + row)
    out = []
    for c in re.split(r"\|\|", row):
        # style="..." などの属性を外す
        c = re.sub(r'^\s*\|?\s*(?:(?:rowspan|colspan|style|align)\s*=\s*"?[^|"]*"?\s*)+\|', "", c)
        out.append(c.strip().lstrip("|").strip())
    return [c for c in out if c]


def area_of(title):
    t = title.replace(" ", "")
    pref = re.search(PREFS, t)
    if pref:
        pref = pref.group(0)
    elif re.search(rf"(?:{TOKYO_WARDS})区|(?:{TOKYO_CITIES})市", t):
        pref = "東京都"
    elif re.search(OVERSEAS, t):
        pref = "海外"
    else:
        pref = ""
    # 料理名の手前までを地名とする(「の」より前)
    head = title.split("の")[0].strip()
    return pref, head


def notes_after(tail):
    """店名の直後にある (閉店) (移転) などの注記を集める"""
    seg = re.split(r"→|【|\|\|", tail)[0]
    notes = re.findall(r"[（(]([^（）()]*(?:閉店|移転|閉業|休業|改名|店名)[^（）()]*)[）)]?", seg)
    return " / ".join(plain(n) for n in notes)


def sid(name, pref):
    key = re.sub(r"[\s　]", "", name).lower() + "|" + pref
    return hashlib.sha1(key.encode()).hexdigest()[:10]


def main():
    text = clean(SRC.read_text(encoding="utf-8"))
    body = text[text.index("=== 内容・ゲスト ==="):text.index("== スタッフ ==")]
    sections = re.split(r"\n====\s*(.*?)\s*====\s*\n", body)[1:]
    shops, skipped = {}, []
    for series, section in zip(sections[::2], sections[1::2]):
        year = re.search(r"(20\d\d)年", section)
        year = int(year.group(1)) if year else None
        auto_no = 0
        for row in re.split(r"\n\|-[^\n]*", section):
            row = row.split("\n|}")[0]
            cs = cells(row)
            main_i = next((i for i, c in enumerate(cs) if "【" in c), None)
            if main_i is None:
                if re.search(r"\d+月\d+日", row):
                    skipped.append(f"{series}: {plain(row)[:80]}")
                continue
            auto_no += 1
            content = cs[main_i]
            date = next((plain(c) for c in cs[:main_i] if re.search(r"\d+月\s*\d+日", c)), "")
            ep = next((plain(c) for c in cs[:main_i] if re.search(r"第.+[話夜回]", c)), "")
            title = plain(re.split(r"→", content)[0].split("【")[0])
            pref, area = area_of(title)
            parts = re.split(r"【([^】]+)】", content)
            for i in range(1, len(parts), 2):
                name = plain(parts[i])
                before = parts[i - 1]
                # 特別編は店名の直前に所在地が書かれている
                chunks = [c for c in re.split(r"<br\s*/?>|→", before) if plain(c)]
                place = plain(chunks[-1]) if chunks else ""
                if len(place) < 25 and re.match(rf"(?:{PREFS})|(?:{TOKYO_WARDS})区|台湾|韓国", place):
                    shop_pref, shop_area = area_of(place)
                    before = before[:before.rfind(chunks[-1])]
                else:
                    shop_pref, shop_area = pref, area
                if shop_pref and shop_area.startswith(shop_pref):
                    shop_area = shop_area[len(shop_pref):].strip()
                shop_area = re.sub(r"を経て.*| ソーキそば.*| ドライブイン$", "", shop_area).strip()
                if not shop_pref and re.search(r"編|スペシャル|×|五郎|グルメ|^食$", shop_area):
                    shop_area = ""
                dishes = plain(" ".join(before.split("→")[1:]))
                note = notes_after(parts[i + 1])
                key = sid(name, shop_pref)
                s = shops.get(key)
                if s is None:
                    s = shops[key] = {"id": key, "name": name, "pref": shop_pref, "area": shop_area,
                                      "genres": [], "status": "open", "note": "", "episodes": []}
                if note:
                    s["note"] = note
                    if "閉" in note:
                        s["status"] = "closed"
                    elif "移転" in note:
                        s["status"] = "moved"
                s["episodes"].append({"series": series, "year": year, "no": ep, "date": date,
                                      "title": title, "dishes": dishes})
    # 劇場版は表になっていないため個別に追加する
    key = sid("みかんや", "長崎県")
    shops[key] = {"id": key, "name": "みかんや", "pref": "長崎県", "area": "五島市奈留町", "genres": [], "status": "open", "note": "",
                  "episodes": [{"series": "劇映画 孤独のグルメ", "year": 2025, "no": "", "date": "1月10日", "title": "長崎県五島市のちゃんぽん", "dishes": "ちゃんぽん"}]}
    for s in shops.values():
        words = s["name"] + " " + " ".join(e["title"] + " " + e["dishes"] for e in s["episodes"])
        # 1軒の回はサブタイトルも判定に使い、複数軒の回は店ごとの料理を優先する
        own = s["name"] + " " + " ".join(e["dishes"] or e["title"] for e in s["episodes"])
        s["genres"] = [g for g, pat in GENRES.items() if re.search(pat, own)] \
            or [g for g, pat in GENRES.items() if re.search(pat, words)] or ["その他"]
    # 個人宅は地図に載せない。所在地の県名が省かれている店は補う
    shops = {k: v for k, v in shops.items() if not v["name"].endswith("宅")}
    for v in shops.values():
        if v["name"] == "ちとせ" and not v["pref"]:
            v["pref"], v["area"] = "三重県", "伊勢市"
    data = sorted(shops.values(), key=lambda s: (s["episodes"][0]["year"] or 0))
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print("shops:", len(data), "skipped rows:", len(skipped))
    for line in skipped:
        print("  skip", line, file=sys.stderr)


if __name__ == "__main__":
    main()
