# Fit Log - ジム・ピラティス記録PWA

GitHub Pagesで動かすための静的PWAです。サーバーやデータベースは不要です。

## 機能

- ジム、ピラティス、ストレッチ、有酸素、その他の記録
- 日付、内容、時間、強度、メモの保存
- 月間カレンダー表示
- 選択日の記録一覧
- 履歴の編集・削除
- 今月の回数、種別別回数、継続週数の表示
- ご褒美設定（週N回達成でテキストご褒美をお祝い表示）
- 進捗バー付きご褒美一覧、達成履歴の保存
- **Web Share API対応：iPhoneなら共有シート経由でiCloud Driveへ直接保存可能**
- **最終バックアップからの経過日数表示・30日超過時のリマインダー**
- JSONエクスポート / インポート（ご褒美・達成履歴も含む）
- Service Workerによるオフライン表示

## GitHub Pagesへの配置

1. GitHubで新規リポジトリを作る。
2. このフォルダの中身をそのままアップロードする。
3. リポジトリの `Settings` → `Pages` を開く。
4. `Build and deployment` で `Deploy from a branch` を選ぶ。
5. Branchを `main`、folderを `/root` にして保存する。
6. 表示されたURLをスマホで開く。

## iPhoneでホーム画面に追加

1. SafariでGitHub PagesのURLを開く。
2. 共有ボタンを押す。
3. 「ホーム画面に追加」を選ぶ。

## 注意

- 記録はブラウザのlocalStorageに保存されます。
- 端末変更、ブラウザ変更、Webサイトデータ削除をすると記録は引き継がれません。
- 定期的に「保存」タブからJSONを書き出してください。
- 複数端末同期をしたい場合は、Firebase / Supabase / Google Sheets APIなどのバックエンドが必要です。


## v4 changes
- 5タブ表示崩れを修正
- クイック記録を追加
- iPhone向けホーム画面追加案内を追加
- 表示月と今月の表記ズレを修正
- 継続週数が月曜朝に0へ落ちにくいよう修正
- Service Worker cache version updated to v4
