# BYOX platform 実装仕様 v1

作成: 2026-12-02 / 根拠: `byox-platform-plan.md` + `platform-details-decisions.md`（全項目決定済み）
対象リポジトリ: 新規 `byoxp/platform`

## 1. 確定事項の要約

| 項目 | 決定 |
| --- | --- |
| スコープ | カタログ + 進捗パネル。サーバ側再採点はしない |
| 基盤 | Cloudflare Workers 1本、workers.dev で開始、独自ドメイン後付け |
| 実装 | Hono (TypeScript)、サーバ描画 HTML、CSS 1枚、vanilla JS 最小限 |
| DB | D1 (SQLite) |
| 認証 | GitHub OAuth 自前実装（認可コードフロー）、セッションは署名付き Cookie + D1 |
| 教材開始 | Fork 統一 |
| カタログの正 | `byoxp/byox/courses.yaml` + 各教材の `course.yaml`、追加は PR |
| 進捗取り込み | パネル表示時 + 手動更新で GitHub API → Artifact の result.json。手動アップロードも可 |
| UI | 日本語。カタログ/詳細は公開、進捗はログイン必須。進捗データは本人のみ |

## 2. ルート

| メソッド / パス | 認証 | 内容 |
| --- | --- | --- |
| `GET /` | 不要 | カタログ一覧。言語・トピック・難易度で絞り込み（JS でクライアント側フィルタ、初期表示は全件サーバ描画） |
| `GET /courses/:id` | 不要 | 教材詳細: 概要、前提知識、想定時間、ステージ一覧（docs へリンク）、「Fork して始める」ボタン、ログイン中なら自分の進捗サマリ |
| `GET /auth/login` | 不要 | GitHub OAuth へリダイレクト（state 生成・保存） |
| `GET /auth/callback` | 不要 | code → token 交換、ユーザー upsert、セッション発行、`/me` へ |
| `POST /auth/logout` | 必須 | セッション破棄 |
| `GET /me` | 必須 | マイ進捗: 受講中教材 × ステージ合格マトリクス、最終採点日時、run へのリンク、「更新」ボタン |
| `POST /me/refresh` | 必須 | 全受講教材について Fork 検出 → 最新 run の Artifact 取り込み（§5） |
| `POST /me/refresh/:courseId` | 必須 | 教材単位の取り込み |
| `GET /me/upload` | 必須 | result.json アップロード画面（教材選択 + ファイル） |
| `POST /me/upload` | 必須 | アップロードされた result.json を検証して保存（§5.3） |
| `GET /health` | 不要 | 死活確認（バージョンと D1 疎通） |

管理画面は作らない。教材の追加・修正は `byoxp/byox` への PR のみ。

## 3. D1 スキーマ

```sql
CREATE TABLE users (
  github_id   INTEGER PRIMARY KEY,
  login       TEXT NOT NULL,
  avatar_url  TEXT,
  created_at  TEXT NOT NULL,          -- ISO 8601
  updated_at  TEXT NOT NULL
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,      -- ランダム ID (Cookie には id + 署名)
  github_id    INTEGER NOT NULL REFERENCES users(github_id),
  access_token TEXT NOT NULL,         -- GitHub API 呼び出し用。暗号化は Workers Secrets の鍵で検討 (v1 は平文保存し D1 アクセスを Worker のみに限定)
  expires_at   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE courses_cache (
  id              TEXT PRIMARY KEY,   -- course.yaml の id
  repo            TEXT NOT NULL,      -- "byoxp/shell"
  title           TEXT NOT NULL,
  description     TEXT,
  language        TEXT,
  topics          TEXT,               -- JSON 配列
  difficulty      TEXT,               -- beginner | intermediate | advanced
  prerequisites   TEXT,
  estimated_hours REAL,
  stages          TEXT,               -- JSON 配列 [{id, title, doc}]
  result_schema   INTEGER,
  synced_at       TEXT NOT NULL
);

CREATE TABLE progress (
  github_id   INTEGER NOT NULL REFERENCES users(github_id),
  course_id   TEXT NOT NULL,
  fork_repo   TEXT,                   -- 検出した Fork の "owner/repo"
  summary_status TEXT,                -- pass | fail | build_error
  passed      INTEGER NOT NULL DEFAULT 0,
  total       INTEGER NOT NULL DEFAULT 0,
  stages      TEXT,                   -- JSON 配列 [{id, status, passed, total}]
  last_run_url TEXT,
  last_commit  TEXT,
  source      TEXT,                   -- github-actions | upload
  graded_at   TEXT,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (github_id, course_id)
);

CREATE TABLE result_snapshots (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  github_id   INTEGER NOT NULL,
  course_id   TEXT NOT NULL,
  source      TEXT NOT NULL,          -- github-actions | upload
  run_url     TEXT,
  commit_sha  TEXT,
  result_json TEXT NOT NULL,          -- 確定仕様 (schema_version=2) の全文
  graded_at   TEXT,
  imported_at TEXT NOT NULL
);
CREATE INDEX idx_snapshots_user_course ON result_snapshots(github_id, course_id, imported_at);
```

方針: 表示は `progress`（最新集計）だけを読む。`result_snapshots` は履歴・監査用で、画面からは直接読まない。

## 4. GitHub OAuth

1. `/auth/login`: `state` を生成して Cookie (短命・署名付き) に保存し、`https://github.com/login/oauth/authorize` へ。スコープは `read:user repo`（U5 リサーチで確定: Artifact ダウンロードには公式 docs 上 `repo` が必須で、`public_repo` では不足。`repo` は読み書きを含む広い権限だが読み取り専用の代替が無く、token はサーバ側のみ保持し読み取りにだけ使う。理由はログイン画面に明記）。認証方式は OAuth App（GitHub App は反転条件つきで不採用、詳細は決定シート U5）。
2. `/auth/callback`: state 照合 → `POST /login/oauth/access_token` → `GET /user` でユーザー確定 → users upsert、sessions 発行。
3. セッション Cookie: `HttpOnly; Secure; SameSite=Lax`、有効期限 30 日、Worker 側で署名検証。
4. Client ID / Secret は Workers Secrets。ローカル開発は `.dev.vars`（gitignore）。

## 5. 進捗取り込み

### 5.1 Fork 検出

- `GET /user/repos?affiliation=owner` から、名前がカタログ教材の repo 名と一致し、`fork=true` かつ `parent.full_name` が教材 repo と一致するものを選ぶ。
- 見つからなければ「未開始」表示 + Fork 導線リンク。手動で repo を紐付ける UI は v1 では作らない。

### 5.2 Actions Artifact 取り込み（主経路）

1. `GET /repos/{fork}/actions/workflows` で grade ワークフロー（ファイル名 `grade.yml`）を特定。
2. `GET /repos/{fork}/actions/workflows/{id}/runs?status=completed&per_page=1` で最新完了 run。
3. 既に取り込み済みの run id なら何もしない（`progress.last_run_url` と比較ではなく、snapshot の run_url で判定）。
4. `GET /repos/{fork}/actions/runs/{run_id}/artifacts` → result artifact の download URL → zip 取得 → `result.json` を展開。
5. §6 の検証（schema_version=2 のみ）を通し、`result_snapshots` 追加 + `progress` 更新。検証に落ちた結果は取り込まず、理由を `/me` に表示する。
6. 失敗時（Artifact 期限切れ 410 等）はエラーにせず「取得できませんでした。手動アップロードも使えます」と `/me` に表示。

レート制限対策: 取り込みはユーザー操作起点のみ。同一ユーザーの refresh は 60 秒間隔未満なら前回結果を返す。

### 5.4 進捗への反映（U1 / U4 仮決定）

- progress は「最新 run のコピー」ではなく、**ステージごとのベストマージ**: 取り込んだ result の各ステージについて、既存 progress の同ステージより良い結果（pass > fail > build_error、同 status なら passed テスト数が多い方）だけを採用する。一度 pass したステージは後の fail で後退しない。
- 全体 summary（passed / total / status）はマージ後のステージ群から platform 側で再計算する。result 自身の summary は snapshot にそのまま残す。
- 部分採点の result（stages が部分集合）は、含まれるステージだけを同じマージで反映する（U4）。
- 最新 run の素の結果は `progress.last_run_url` 等と snapshot で参照でき、画面では「最終 run の結果」と「現在の進捗（ベスト）」を区別して出す。

### 5.3 手動アップロード（副経路）

- ファイルサイズ上限 1MB、JSON パース + §6 の検証。通過しなければ取り込まない。旧形式（schema_version=1）の場合は変換せず、「最新の教材で再採点してください」と返して弾く。
- `project` が選択した教材と一致しない場合は警告して取り込まない。
- source は `upload` として記録。progress への反映は §5.4 のベストマージに従う。

## 6. result.json 検証（単一スキーマ）

- 形式は1つだけ: `result-json-spec.md`（確定仕様、`schema_version == 2`）。全教材の grader がこれで出力する。
- platform は検証だけを行う: 必須フィールド・型・`status` の列挙値をチェックし、通らなければ取り込まない。**変換・アダプタは作らない**（2026-12-02 ユーザー決定: 全部仕様側に合わせる）。
- 分岐は `status` のみ、`reason` は表示用。
- 仕様の正は byoxp/byox 側の文書、検証コードの正は platform 側とする。Actions の run URL / commit は snapshot の別カラムで保持し、result.json 自体は改変しない。

## 7. カタログ同期

- リクエスト時: Workers Cache から `courses.yaml`（byoxp/byox の raw）を取得（TTL 1時間）。 miss なら fetch して各教材の `course.yaml` を並列取得し、`courses_cache` を更新。
- fetch 全滅時: `courses_cache` の前回内容で表示を継続（カタログが落ちないことを優先）。
- Cron Triggers（1日1回）でも同じ同期を回し、キャッシュを温める。

## 8. リポジトリ構成 (byoxp/platform)

```
platform/
  wrangler.toml            # Worker + D1 binding + Cron
  package.json             # hono, fflate, yaml 程度に留める
  src/
    index.tsx              # Hono アプリとルート定義
    auth.ts                # OAuth + セッション
    github.ts              # GitHub API クライアント (Fork検出, runs, artifacts)
    catalog.ts             # courses.yaml / course.yaml 取得と同期
    validate.ts            # result.json 検証 (schema_version=2 のみ)
    ingest.ts              # 取り込み (Actions / upload 共通)
    views/                 # サーバ描画テンプレート (catalog, course, me, upload)
    styles.css
  migrations/              # D1 SQL
  test/                    # validate の検証テスト (適合/不適合サンプル)
```

依存は最小に: 本番依存は hono / fflate / yaml の3つを目安とし、増やす場合は理由を PR に書く。

## 9. 実装順序

1. **Phase 0 先行分**: result.json 確定仕様（byoxp/byox）と、shell / httpd の grader を仕様に合わせる移行（§6、移行チェックリストは result-json-spec.md）。platform の前提。
2. platform repo 作成（作成権限の実地確認を兼ねる）+ wrangler 雛形 + D1 作成。
3. カタログ表示（認証なし部分）: `/`, `/courses/:id`、カタログ同期。
4. OAuth + セッション + `/me` 空画面。
5. 取り込み: Fork 検出 → Artifact → 検証 → progress 表示。
6. 手動アップロード。
7. workers.dev にデプロイし、shell の実 Fork で通し確認（Fork → push → Actions → パネル反映）。

## 10. 未決（実装時に決める、小）

- GitHub OAuth App の作成（byoxp org 名義）と callback URL（workers.dev 確定後）。
- access_token の保存方式（v1 は D1 平文 + アクセス制限で開始し、暗号化は要否を運用後に判断）。
- デザインの詳細（CSS のみで作る範囲で実装時に確定）。
