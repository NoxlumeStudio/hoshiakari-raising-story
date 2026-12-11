# エルゼン王国 星灯りの育成物語

エルゼン王国の王都リーヴェルクで36ターン（6年間）の未来を育むファンタジー育成シミュレーションゲームです。
単一の静的コードベース（GitHub Pages対応・バンドラ不要）で、**通常のブラウザ版**と**PWA（インストール型Webアプリ）版**の両方を提供します。

---

## ローカル起動・検証

```bash
npm run dev       # http://localhost:3000 でローカル確認
npm run pwa:sync  # PWAアセット一覧・ハッシュ・sw.js のバージョンを自動更新
npm run build     # pwa:sync + 構文チェック
npm run lint      # 全JSファイルの構文チェック
```

---

## PWA 構成と仕組み

| ファイル | 役割 |
|---|---|
| `manifest.webmanifest` | アプリ名・短縮名・固有ID（`./`）・相対スコープ・横画面指定・アイコン定義 |
| `assets/icons/*` | `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180x180), `favicon-32.png` |
| `sw.js` | 当該ゲーム専用スコープ（`./`）の Service Worker。コア資産のアトミック事前キャッシュ、ハッシュ付きメディアキャッシュ、安全な待機型アップデートを担当 |
| `pwa-version.json` | 全コアファイルおよび `assets/` 内素材のコンテンツハッシュ・バージョン一覧（自動生成） |
| `pwa.js` | インストールボタン（`beforeinstallprompt` / iOS手順案内）、自動アップデート検知・安全なタイミング適用、オフライン表示、セーブ引き継ぎ（JSON出力・復元） |
| `whole-canvas.js` | 1672×941 比率維持スケーリング、セーフエリア対応、ブラウザ版／PWA版・スマホ／PC判別、スマホPWA版でのフルスクリーンボタン非表示・横画面案内 |
| `scripts/update-pwa-assets.mjs` | ファイル変更を検出して `pwa-version.json` と `sw.js` の埋め込みマニフェストを自動同期 |

---

## 継続的な開発・アップデート公開手順（GitHub Pages）

今後の機能追加・テキスト修正・画像や音楽の差し替え・バグ修正時は、以下の手順で公開してください。ユーザーによるアプリの再インストールは不要です。

1. ゲームのコード（`game.js`, `*.css`, `*.html` 等）や素材（`assets/*`）を通常どおり編集・追加・削除する。
2. 公開前に以下を実行する：
   ```bash
   npm run build
   ```
   - `scripts/update-pwa-assets.mjs` が全ファイルのSHA-256ハッシュを再計算し、`pwa-version.json` と `sw.js` 内の `PWA_MANIFEST` およびバージョンID（`v1-<hash>`）を自動更新します。
3. 変更ファイル一式（`sw.js` と `pwa-version.json` を含む）をコミットして GitHub Pages の公開ブランチへプッシュする。
4. 既存ユーザーのPWAは、オンラインでの次回起動時・バックグラウンド復帰時・オンライン復帰時に最新版を自動検知します。
   - **プレイ中は強制リロードしません**。タイトル画面（またはエンディング完了後）などの安全なタイミングで「新しいバージョンが利用可能です」と通知され、「今すぐ更新」で安全に最新版へ切り替わります。
   - 更新後は不要になった旧バージョンのキャッシュ（`elsen-starlight-cache-*`）および変更・削除されたメディアキャッシュのみが自動削除されます。

---

## セーブデータの保護と引き継ぎ

セーブデータはブラウザの `localStorage` に以下のキーで保存されており、Service Worker のキャッシュ更新・削除処理からは完全に分離されています。

- `lumiere_raising_v1`: 育成進行・パラメータ・所持金・イベント・エンディング記録
- `elsen-bgm-preferences-v1`: BGM ON/OFF・音量設定
- `elsen-se-preferences-v1`: SE ON/OFF・音量設定

> **iPhone / iPad の仕様に関する注意**
> iOS / iPadOS では、Safari（ブラウザ版）とホーム画面に追加したアプリ（PWA版）で `localStorage` が別領域として分離される場合があります。Safariで遊んでいたセーブデータをPWA版へ移行する場合は、タイトル画面の **「セーブ引き継ぎ」** から引き継ぎコードをコピー（または `.json` 保存）し、PWA版の「セーブ引き継ぎ」から復元してください。

---

## 同じドメインの他作品との干渉防止

- Service Worker の登録スコープは `./`、マニフェストの `id` / `scope` / `start_url` もすべて相対パス（`./`）で設定しており、GitHub Pages のサブディレクトリ構成（例: `https://<user>.github.io/<repo>/`）でも正常動作します。
- キャッシュ名はすべて固有プレフィックス `elsen-starlight-cache-` で管理し、他作品のキャッシュや保存データは一切参照・削除しません。
