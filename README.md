# 孤独のグルメ 巡礼帳

ドラマ『孤独のグルメ』に登場した店を、家族や仲間でめぐるためのアプリです。
**非公式のファンプロジェクト**で、テレビ局・原作者・出演者・各店舗とは関係ありません。

| 一覧とシーズン切り替え | 行った記録 | 巡礼帳 |
|---|---|---|
| <img src="docs/list.png" width="240" alt="一覧"> | <img src="docs/record.png" width="240" alt="記録"> | <img src="docs/book.png" width="240" alt="巡礼帳"> |

画面の名前と記録はすべて架空のデモデータです。

## できること

- Google マップ上で店を探す。現在地から近い順、シーズン・ジャンル・エリア・キーワードで絞り込み
- 訪問日・評価・メモ・写真の記録、一緒に行った人の分もまとめて記録
- いいね、行きたいリスト、コメント
- メンバーごとの達成状況と足あと
- スマホのホーム画面に追加

## 構成

Cloudflare Workers(静的ファイルと API)、D1(記録)、R2(写真)、Access(ログイン)。
フロントエンドはビルド不要の素の JavaScript です。実行時の npm 依存はありません。

## 用意するもの

Node.js 22.13 以上、Python 3、Cloudflare アカウント(R2 を有効化)、Google Cloud アカウント(請求の有効化が必要)。

## ローカルで動かす

    npm install
    cp wrangler.jsonc.example wrangler.jsonc
    npm run data      # Wikipedia から店舗データを作る
    echo 'DEV_USER=you@example.com' > .dev.vars   # localhost だけで有効な仮ログイン
    npm run db:local
    npm run dev

地図を出すには `.dev.vars` に `GOOGLE_MAPS_KEY`(ブラウザ用)と `GOOGLE_SERVER_KEY`(サーバー用)を足します。

## 公開する

1. `npx wrangler login`
2. `npx wrangler d1 create kodoku-gurume` を実行し、database_id を `wrangler.jsonc` に書く
3. `npx wrangler r2 bucket create kodoku-gurume-photos`
4. Google Cloud で **Maps JavaScript API** と **Places API (New)** を有効化し、キーを2つ作る
   - ブラウザ用: HTTP リファラーを公開 URL に限定し、Maps JavaScript API のみ許可
   - サーバー用: Places API (New) のみ許可
   - 予算アラートと割り当ての上限を設定する
5. `npx wrangler secret put GOOGLE_MAPS_KEY` と `npx wrangler secret put GOOGLE_SERVER_KEY`
6. `npm run db:remote && npm run deploy`
7. この Worker の Cloudflare Access を有効化し、使う人のメールアドレスだけを許可する
8. Access の team domain と AUD を `wrangler.jsonc` に書いて再デプロイし、管理者のアドレスを `npx wrangler secret put ADMIN_EMAILS` で登録する
9. 管理者でログインし、巡礼帳の「店の位置情報を取得する」を押す

手順 8 が終わるまで、アプリは誰も通しません。

## セキュリティとプライバシー

- すべてのリクエストで Access の署名付きトークンを検証します。画面のファイルも対象です
- API は同じオリジンからの呼び出しだけを受け付けます。CSP などの防御ヘッダーを付けます
- 写真はブラウザで縮小し、サーバーでも Exif(撮影位置など)を取り除きます
- メールアドレスは他のメンバーに渡しません。表示名の初期値はアドレスの @ より前なので、必要なら変更してください
- **信頼できる少人数向け**の設計です。メンバーは互いの記録・写真・コメントを見られ、一緒に行った記録を相手の分として登録できます。不特定多数への公開には向きません
- 地図と店の写真は Google に、文字フォントは Google Fonts に、利用者のブラウザが直接アクセスします

## 料金の目安

小人数なら Cloudflare と Google の無料枠に収まる想定ですが、保証はできません。
Google の店舗写真は課金対象なので、月900回で自動的に止めます(`src/geo.js` の `PHOTO_LIMIT`)。

## データと利用条件

- 店舗データはリポジトリに含めていません。`npm run data` が[日本語版 Wikipedia の記事](https://ja.wikipedia.org/wiki/%E5%AD%A4%E7%8B%AC%E3%81%AE%E3%82%B0%E3%83%AB%E3%83%A1_(%E3%83%86%E3%83%AC%E3%83%93%E3%83%89%E3%83%A9%E3%83%9E))([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.ja))から、放送回・地名・店名・料理名を抜き出し、ジャンルを付けて作ります。生成したデータを配る場合は同じライセンスに従ってください
- `docs/` の画面に写る店舗情報も同じ出典です
- Google から取得して保存するのは place_id と緯度経度(30日以内)だけです。店舗写真は保存しません
- 誤りや閉店の反映漏れがあります。訪問前に確認し、撮影や訪問はお店のルールに従ってください

## テスト

    npm test

## ライセンス

コードは [MIT](LICENSE)。Wikipedia 由来の情報と Google のコンテンツには、それぞれの条件が適用されます。
