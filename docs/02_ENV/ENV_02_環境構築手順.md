# 環境構築手順 (Development Environment Setup)

## 前提条件 (Prerequisites)

### 対象者

- 本手順は開発に参加する全メンバーが実施する．
- ホスト OS: Windows 10/11 / macOS / Linux

### 必要なアカウント

- GitHub アカウント（リポジトリへのアクセス権が付与済みであること）
- Supabase アカウント（招待済みであること）
  - ※ プロジェクトの作成は管理者が実施済み（ENV_03 参照）

## Docker Desktop のインストール (Install Docker Desktop)

### Windows の場合

1. Docker Desktop for Windows をインストールする
   - https://www.docker.com/products/docker-desktop/
2. インストール中に「Use WSL 2 instead of Hyper-V」を有効にする
3. インストール後，PC を再起動する
4. Docker Desktop を起動し，正常に動作することを確認する:

```bash
docker --version
```

※ WSL2 が未導入の場合は自動でインストールされる．

### macOS の場合

1. Docker Desktop for Mac をインストールする
   - https://www.docker.com/products/docker-desktop/
2. インストール後，Docker Desktop を起動する
3. 動作確認:

```bash
docker --version
```

### Linux の場合

1. Docker Engine をインストールする:

```bash
sudo apt install -y docker.io
sudo usermod -aG docker $USER
```

2. ターミナルを再起動して反映する:

```bash
docker --version
```

## VSCode と拡張機能のインストール (VSCode Setup)

### VSCode のインストール

- Visual Studio Code をインストールする:
  - https://code.visualstudio.com/

### 必須拡張機能

- Dev Containers（`ms-vscode-remote.remote-containers`）
  - ※ これだけで開始できる．ESLint / Prettier 等はコンテナ内に自動インストールされる．

## リポジトリのクローン (Clone Repository)

### SSH 鍵の設定（未設定の場合）

```bash
ssh-keygen -t ed25519 -C "your-email@example.com"
cat ~/.ssh/id_ed25519.pub
```

- 表示された公開鍵を GitHub > Settings > SSH and GPG keys に登録する．

### クローン

```bash
git clone git@github.com:<org>/<repo>.git
```

※ `<org>/<repo>` は実際のリポジトリパスに置き換える．

## Dev Container の起動 (Open in Dev Container)

### コンテナを開く

1. VSCode でクローンしたフォルダを開く
2. 左下の「><」アイコンをクリック，または `Ctrl+Shift+P` でコマンドパレットを開く
3. 「Dev Containers: Reopen in Container」を選択する

- 初回はイメージのダウンロードと構築に数分かかる．
- 完了後，ターミナルを開くとコンテナ内で作業できる状態になる．

### 自動的にセットアップされるもの

- Node.js 22（LTS）
- npm
- Supabase CLI
- GitHub CLI（`gh`）
- Claude Code CLI
- VSCode 拡張機能: ESLint / Prettier / Claude Code for VSCode

※ ホスト側にこれらをインストールする必要はない．

### Claude Code の初回認証

- コンテナ内のターミナルで以下を実行し，Anthropic アカウントでログインする:

```bash
claude
```

- 初回起動時にブラウザが開き，認証を求められる．
- 認証完了後，`CLAUDE.md` のプロジェクト規約が自動で読み込まれる．

※ VSCode 拡張版も同様に初回認証が必要．

### ライブラリの追加・削除について

- パッケージの追加・削除は必ず Dev Container 内のターミナルで実行する:

```bash
npm install <package-name>
npm uninstall <package-name>
```

- ホスト OS 側で `npm install` を実行しないこと（他メンバーの環境で再現できなくなる）．

## 環境変数の設定 (Environment Variables)

### .env.local の作成

- プロジェクトルートに `.env.local` を作成する:

```bash
cp .env.example .env.local
```

- 以下の値を設定する（管理者から共有される）:

```text
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

※ `.env.local` は `.gitignore` に含まれており，リポジトリにはコミットしない．

## ローカル開発環境の起動 (Start Local Environment)

### Supabase ローカル環境の起動

```bash
supabase start
```

- 初回は Docker イメージのダウンロードに時間がかかる．
- 起動後，ローカルの接続情報が表示される:

```text
API URL: http://localhost:54321
anon key: eyJ...
Studio URL: http://localhost:54323
```

### ローカル用環境変数の上書き（任意）

- ローカル Supabase を使う場合は `.env.local` を以下に変更する:

```text
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<supabase start で表示された anon key>
```

### 開発サーバーの起動

```bash
npm run dev
```

- ブラウザで http://localhost:3000 にアクセスして動作を確認する．
  - ※ ポートは Dev Container が自動転送するため，ホスト側ブラウザからアクセスできる．

### 停止

- 開発サーバー: `Ctrl + C`
- Supabase ローカル環境:

```bash
supabase stop
```

### シードデータの運用

ローカル DB の初期データは `supabase/seed.sql` で管理する．`supabase db reset` を実行するとマイグレーション適用後にシードデータが投入される．

#### DB をシードデータで初期化する

```bash
supabase db reset
```

- マイグレーション → シードの順に実行され，全データがリセットされる．
- 別の Dev Container 環境でも同じコマンドで同一のデータを再現できる．

#### ブラウザでの変更をシードデータに反映する

ブラウザでデバッグ中にデータを変更した場合，以下の手順でシードデータに反映できる:

1. 現在の DB データをダンプする:

```bash
docker exec supabase_db_KarutaMatcher pg_dump -U postgres --data-only --schema=public --inserts --no-owner --no-privileges postgres
```

2. 出力内容を確認し，`supabase/seed.sql` を更新する．

#### シードデータ更新時の注意

- `seed.sql` は固定 UUID を使用しており，テーブル間の参照が追いやすい構造になっている．
- ダンプから丸ごと差し替えると UUID が自動生成値に変わり可読性が下がるため，**小さい変更は手動編集**，**大きく作り直した場合はダンプで差し替え** を推奨する．
- 更新後はコミットして共有すること．

## 動作確認 (Verification)

- 以下を確認できれば環境構築は完了:
  - http://localhost:3000 でアプリが表示される
  - http://localhost:54323 で Supabase Studio が表示される
  - `npm run build` がエラーなく完了する

## トラブルシューティング (Troubleshooting)

### Dev Container のビルドが失敗する

- Docker Desktop が起動しているか確認する．
- コマンドパレットから「Dev Containers: Rebuild Container」を試す．

### supabase start が失敗する

- コンテナ内で Docker が動作しているか確認する:

```bash
docker ps
```

- ポートが競合していないか確認する．

### ポート転送が動作しない

- VSCode の「ポート」タブ（下部パネル）で転送状態を確認する．
- ポートが表示されていない場合は手動で追加する．

### コンテナを最新にしたい

- `devcontainer.json` が更新された場合:
  - コマンドパレットから「Dev Containers: Rebuild Container」を実行する．
