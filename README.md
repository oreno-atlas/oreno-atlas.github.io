<div align="center">
  <img src="atlas-icon-192.png" alt="Atlas icon" width="112" />
  <h1>Atlas</h1>
  <p>大切な記録を、ひとつの場所に。</p>
  <p>
  <img src="https://img.shields.io/badge/JavaScript-d6a916?logo=javascript&logoColor=white" alt="JavaScript" />
  <img src="https://img.shields.io/badge/GitHub%20Pages-475569?logo=github&logoColor=white" alt="GitHub Pages" />
  <img src="https://img.shields.io/badge/OneDrive-0078d4" alt="OneDrive" />
  <img src="https://img.shields.io/badge/AES--GCM-38785c" alt="AES-GCM" />
  </p>
  <a href="https://oreno-atlas.github.io/"><img src="https://img.shields.io/badge/アプリを開く-Atlas-514da3?style=for-the-badge" alt="アプリを開く" /></a>
  <p><a href="#主な機能">主な機能</a> · <a href="#初期設定">初期設定</a> · <a href="#プライバシー">プライバシー</a></p>
</div>

---

## 概要

個人の文書、経歴、所有物、指示書をまとめて管理するWebアプリです。日々の記録から大切な原本まで、必要なときに探せるよう整理できます。

## 主な機能

| 機能 | 内容 |
| :--- | :--- |
| 文書管理 | 原本を見ながら文書名・分類・日付・備考を直接編集。 |
| 経歴管理 | 個人の経歴を時系列で整理。 |
| 所有物管理 | 購入日、修理・メンテナンス、取扱説明書などを管理。 |
| 指示書 | 文章を登録・検索し、全文コピーやTXT出力。 |
| 横断検索 | 登録した記録を探し、関連する文書や所有物を確認。 |

## 初期設定

Microsoft Entraで個人Microsoftアカウント対応のSPAを登録し、委任権限 `Files.ReadWrite.AppFolder` とリダイレクトURI `https://oreno-atlas.github.io/` を設定します。Atlasの設定にClient IDを入力してMicrosoftアカウントを接続し、機密文書・経歴を管理する場合は暗号化保管庫を作成または解除してください。

対応ブラウザでは、ブラウザのメニューからホーム画面に追加して利用できます。

## プライバシー

データはAtlas専用のOneDriveアプリフォルダーに保存します。機密文書・経歴とその原本はブラウザで暗号化します。所有物・取扱説明書・指示書は一般領域に暗号化せず保存するため、指示書等に認証情報を登録しないでください。共有端末では復号鍵を記憶しないでください。このブラウザを記憶した場合は、同じ鍵で暗号化した表示専用キャッシュをブラウザ内に保持し、次回起動時の通信中に先行表示します。最新情報を取得するまで編集できません。手動ロック・ログアウト・アカウント切替で記憶とキャッシュを無効化します。

## 旧データを使う場合

全端末の旧アプリで未保存の入力を控え、転送が終了したことを確認してから新しいアプリに切り替えてください。同じOneDriveで旧アプリと併用しないでください。

旧文書を開くと全ての原本が文書にまとまります。以前の名称・日付・注記は備考に引き継ぎます。各領域の初回保存で新しい索引が有効になります。旧索引と旧ロックは変更しません。原本の保存先は共通なので、旧索引単独ではバックアップになりません。

旧アプリが後から書き込んだ場合は上書きを防ぐため読み書きを停止します。両方の索引と原本を保存して内容を照合してください。保存の中断で参照されないファイルが残る場合があります。OneDrive上の管理ファイルやフォルダーは手動で削除・改名しないでください。

## 技術構成

Node.js と npm が必要です。リポジトリのルートで実行します。

```bash
npm ci
npm run build
npm start
```

ブラウザで [http://localhost:5400/](http://localhost:5400/) を開きます。ローカルで認証する場合は `http://localhost:5400/` もSPAに登録します。更新履歴はアプリの設定画面から確認できます。

開発時の指針は [AGENTS.md](AGENTS.md) を参照してください。

従来の詳細な技術仕様・開発記録は [整理前のREADME](https://github.com/oreno-atlas/oreno-atlas.github.io/blob/08ad921bded98aeb52075790e2ccc9224a524767/README.md) を参照できます。

---

<div align="center">
  <sub>Atlas · Personal Web Project · 2026</sub>
</div>
