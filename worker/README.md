# 価格調査の中継（Cloudflare Workers）

公開サイト（GitHub Pages）では `server.js` を動かせないので、価格調査の WONDER 中継をここで Cloudflare Workers に置きます。
無料プランで足ります（1 日 10 万リクエスト。価格調査 1 回はカード 1 種あたり 1〜5 リクエスト）。

HTML の解析は `../lib/wonder.js` を `server.js` と共有しているので、WONDER のページ構造が変わったときはそのファイルだけ直します。

## 初回の手順

このフォルダで実行します。

1. 依存を入れる（wrangler だけ）

   ```sh
   npm install
   ```

2. Cloudflare にログインする（ブラウザが開くので「許可」を押す）

   ```sh
   npm run login
   ```

3. 合い言葉を登録する。長めのランダムな文字列を使う（例の作り方: `openssl rand -base64 32`）。
   入力した値は Cloudflare にだけ保存され、このリポジトリには残らない。

   ```sh
   npm run secret
   ```

4. デプロイする。表示された `https://edh-price-relay.<サブドメイン>.workers.dev` が中継の URL

   ```sh
   npm run deploy
   ```

5. 公開サイトの価格調査タブを開き、「公開サイトで使う（中継サーバー）」に URL と合い言葉を入れる。保存はブラウザの localStorage だけ。

## 動作確認

デプロイ直後に、Cloudflare から WONDER に到達できるかを 1 回だけ確かめる（`<URL>` と `<合い言葉>` を置き換える）。

```sh
curl -s -H 'X-Price-Token: <合い言葉>' '<URL>/api/search?card=%E7%A8%B2%E5%A6%BB' | head -c 300
```

`"total":` と `"rows":[` が返れば通っている。`unauthorized` なら合い言葉が違う。

## 設定

- `wrangler.jsonc` の `ALLOWED_ORIGINS`: 中継を使ってよいページの発信元。公開サイトの URL を変えたらここも変える
- 合い言葉を変えるとき: もう一度 `npm run secret` を実行する。古い合い言葉はその場で無効になる
- 手元で中継だけ動かすとき: `.dev.vars.example` を `.dev.vars` にコピーして合い言葉を書き、`npm run dev`（`http://127.0.0.1:8787`）。`.dev.vars` の `ALLOWED_ORIGINS` で手元の画面（`npm start`）からの利用を許可する
- ログを見る: `npm run tail`

## 守っていること

- 合い言葉が合わない要求は何もしないで 401 を返す
- 通信相手は WONDER と、売り場リンクのリダイレクト先（link.cloud-strix.com）だけ
- WONDER への問い合わせは 2 秒以上の間隔、同じ検索は 10 分キャッシュ。WONDER の `robots.txt` は検索ページのクロールを禁止しているので、人が操作したときだけ使う個人利用の前提は変えない
