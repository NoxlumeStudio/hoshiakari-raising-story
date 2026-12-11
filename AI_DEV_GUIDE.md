# AI開発者向けガイド（エルゼン王国 星灯りの育成物語）

このリポジトリを今後 AI や開発者が継続改修する際、既存のゲーム体験・PWA機能・自動アップデート・セーブデータを壊さないための必須ルールをまとめています。

## 1. アーキテクチャ不変条件

- **共通コードベース**: ブラウザ版とPWA版は同一ファイルで提供する（分岐版や別ビルドを作らない）。
- **GitHub Pages サブディレクトリ互換**:
  - `index.html`, `desktop-game.html`, `manifest.webmanifest`, `sw.js`, `pwa.js`, `whole-canvas.js` 内のパスは**すべて相対パス（`./...`）**を維持すること。
  - ルート絶対パス（`/assets/...`, `/sw.js`, `/manifest.webmanifest` 等）は使用禁止。
- **画面構成**:
  - `index.html` が外枠シェル（`whole-canvas.js` + `pwa.js`）として `desktop-game.html` を `<iframe id="game-frame">` に1672×941比率維持で配置する。
  - `game.js` 等の既存ゲームロジック・乱数・イベント・育成バランスは、明示的な依頼がない限り変更しない。
  - ブラウザネイティブの `window.alert` / `window.confirm` は iframe やフルスクリーンと相性が悪いため使わず、`game.js` 内の `openSystemDialog` を使う。

## 2. キャッシュ管理と他作品隔離ルール

- キャッシュプレフィックスは必ず **`elsen-starlight-cache-`** を使用する。
- `sw.js` の `activate` イベントでは、`name.startsWith('elsen-starlight-cache-')` に一致する旧キャッシュのみを削除すること。他作品のキャッシュを全削除するコードは絶対に書かない。
- `sw.js` の `fetch` ハンドラは `self.location.href` 基準のスコープ配下（同一オリジンかつ同一ディレクトリ配下）のリクエストのみを対象とする。

## 3. 自動アップデート安全ルール

- `sw.js` の `install` イベント内で **無条件に `self.skipWaiting()` を呼ばないこと**（プレイ中の強制リロードやプログラム・素材のバージョン不一致を防ぐため）。
- 新バージョンはコア資産の全取得・検証成功後に `waiting` 状態になり、`pwa.js` が安全な画面（`title` または `ending-summary`）でのみ更新通知を出し、ユーザー操作で `SKIP_WAITING` を送信して適用する。
- コードまたは `assets/` 内の画像・音楽を変更・追加・削除した場合は、必ず以下を実行して `pwa-version.json` と `sw.js` を同期すること：
  ```bash
  npm run build
  ```
  （単独実行は `npm run pwa:sync`）

## 4. スマートフォンPWA・フルスクリーン制御ルール

- **スマホPWA版（`isSmartphonePWA === true`）**:
  - `#fullscreen-btn` および `#fullscreen-prompt` は非表示（`hidden = true`）とし、余白を残さない。
  - 横画面ロック（`screen.orientation.lock('landscape')`）は必ず `try/catch` で保護し、iOS等非対応端末でエラーを出さない。
  - 縦画面時は `#rotate-guide` に「端末を横向きにしてください」と案内する。
- **PCブラウザ版・PC PWA版・スマホブラウザ版**:
  - 既存のフルスクリーン切り替えボタンを維持する（タイトル画面は右上フルボタン、育成画面はBGMスライダー右横の半透明アイコン、その他ゲーム中はステージ右上内側の半透明アイコン。外枠レターボックスにはUIを置かない）。

## 5. セーブデータ保護ルール

以下の `localStorage` キーおよびデータ形式は維持し、キャッシュ削除処理と混同しないこと：

- `lumiere_raising_v1`
- `elsen-bgm-preferences-v1`
- `elsen-se-preferences-v1`

データ構造を変更する大型アップデートを行う場合は、既存キーからの後方互換マイグレーション処理を必ず実装すること。
