# Atlas 開発指針

## 責務・構成

- 個人の文書・経歴・所有物・指示書を管理する静的Webアプリ。`index.html`・`style.css`・`app.js` が画面、`cloud.js` がMicrosoft接続、`graph.js` がGraph通信、`vault.js` が保管庫。`app.bundle.js` はビルド生成物。`server.mjs` はローカル開発用。

## 維持すべき仕様

- Atlas固有のOneDrive AppFolderをデータ正本とする。一般領域は `general/data.json`・`general/manuals/<uuid>.bin`、暗号化領域は `vault/index.enc`・`vault/files/<uuid>.enc`。所有物・取扱説明書・指示書は一般領域、経歴・その他の文書・機密文書との関連付けは暗号化領域。平文側に機密文書ID・名称を格納せず、分類変更で保存区分を自動変換しない。
- `atlas-index-v1`・`atlas-original-v1` はPBKDF2-SHA256（310,000回）から非抽出AES-256-GCM鍵を導出し、用途・原本IDをAADで認証する。破損・未知形式・権限エラーを空データとして保存しない。試作版IndexedDBの自動移行・消去やサンプル自動生成を復活させない。
- MSALは固定依存からビルドし、リダイレクトURIはルート。前回アカウントを優先し、起動時の再認証を無限反復せず、保存途中にリダイレクトしない。明示ログアウト後に自動接続しない。記憶鍵は明示選択の非抽出CryptoKeyのみ、手動ロックで他タブへ通知し記憶を解除する。
- 一般・暗号化領域ごとの `atlas-write-lock`、ETag、条件付き書込み、原本先行・索引確定後の整理を維持。署名付き転送URLにGraphトークンを送らない。結果不明の書込みを再送・強制解除せず、未保存変更を保持する。復旧時は全端末の処理終了・セッション失効・保存結果を確認し、索引や原本を削除してロック解除しない。
- PC・スマートフォンの共通操作、設定への認証・保管庫操作の集約、ナイトモード、日付・版・原本の既存ルールを尊重。不要な通知・確認・重複操作を増やさない。OneDrive以外へのオフライン永続保存を追加しない。

## 開発・公開

- 最新main・ローカル差分・既存PRを確認。Node.js 22以上（CIは24）。`npm ci`、`npm run build`、`npm test`、`npm run verify`（ビルド＋テスト）、`npm start`。ローカルは `http://localhost:5400/` を使用する。E2Eは `scripts/e2e-atlas.py`（隔離環境のPlaywrightと架空データ）。
- PagesはルートのHTML・バンドル・CSS・Manifest・アイコンを配信する。MSALバンドル、CSP、依存ロック、`.gitleaks.toml` の限定例外を維持し、依存更新時は例外を見直す。`app.bundle.js` とビルドで更新するHTMLの整合性を保つ。
- アプリ変更では影響に応じた検証と既存CI・公開監査を行う。README/AGENTS等だけの変更ではローカルのアプリビルド・回帰・E2Eは不要。差分・リンク・公開内容を確認する。CIとGitフックは迂回しない。
- 公開単位でSemVerを適用し、`package.json`・lockfile・`release-notes.json` を同期。確認済みの公開日だけを記載し、ビルドでバンドル参照を更新する。文書のみの変更ではバージョンを上げない。
- 実文書、個人データ、認証情報、鍵をGitに入れない。明示した変更だけをステージし、既存の追跡ファイル・Gitleaks検査と差分を確認する。許可なくコミット・公開・利用者のブラウザ操作を行わず、PR・必須チェック・マージ後はmain同期と今回のブランチ整理を行う。
