# BYOX 全体設計（実装前提）

作成: 2026-12-02 / この文書が全体像の正。個別仕様の正は各専門文書（§15 トレーサビリティ）。
読み手は「これから実装する人」。迷ったらこの文書の順序と境界に従う。

## 1. 前提と決定の固定点

- v1 スコープ: カタログ + 進捗パネル。サーバ側再採点なし、独自エディタなし、課金なし。
- 実行基盤: Cloudflare Workers 1本 + D1。フレームワークは Hono (TypeScript)。
- 認証: GitHub OAuth App（自前実装）、スコープ `read:user repo`。
- 教材は独立 repo（byoxp/shell, byoxp/httpd, …）。開始は Fork のみ。
- 採点契約: 教材 repo で `make test` → `result.json`（schema_version=2 の単一形式のみ）。
- 進捗の意味: ステージごとのベストマージ（U1 仮決定）。表示の正は D1。
- ここに書いた「仮決定」は全て実装を止めないための初期値であり、変更時はこの文書と専門文書を同じ PR で直す。

## 2. システム構成

```mermaid
flowchart LR
  L[学習者ブラウザ] -->|HTTPS| W[Cloudflare Worker<br/>byoxp/platform]
  W -->|SQL| D[(D1)]
  W -->|OAuth + REST API<br/>user token| GH[GitHub]
  W -->|raw fetch + Cache| BYOX[byoxp/byox<br/>courses.yaml / specs]
  W -->|raw fetch| COURSE[教材 repo<br/>course.yaml]
  GH --> FORK[学習者の Fork]
  FORK -->|push| ACT[GitHub Actions<br/>grade.yml]
  ACT -->|Artifact: result| GH
  L -->|make test / upload| W
```

登場要素はこれだけ。キュー、常駐プロセス、webhook、外部 DB は存在しない。非同期処理は「ユーザーのリクエスト内」と「Cron Triggers（カタログ同期のみ）」に限る。

### 信頼境界

- Worker だけが D1 と GitHub token に触れる。ブラウザに token を渡さない。
- Fork 内 grader の出力は自己申告として扱う（改変可能性を許容し、仕様として明記済み）。
- 教材 repo と byox repo は public 前提。学習者の進捗データは D1 のみ。

## 3. リポジトリ構成と責務

### 3.1 byoxp/byox（メタ）

```
byox/
  courses.yaml            # カタログ index（§4.1）
  specs/
    result-json.md        # result.json 確定仕様（result-json-spec.md が原案）
    course-yaml.md        # course.yaml 仕様（§4.2 が原案）
    workflow.md           # grade ワークフロー契約（§4.4 が原案）
  README.md
```

責務: 契約仕様と index のみ。コードを持たない。

### 3.2 byoxp/platform（新規・本体）

```
platform/
  wrangler.toml
  package.json              # 本番依存: hono, fflate, yaml
  .dev.vars                 # ローカル用（gitignore）
  migrations/
    0001_init.sql           # §7 のスキーマ
  src/
    index.tsx               # エントリ: ルーティングとミドルウェア配線のみ
    env.ts                  # Env 型 (D1 binding, secrets, vars)
    auth.ts                 # OAuth フロー, セッション発行/検証/破棄
    session.ts              # Cookie 署名・検証（auth.ts から分離し単体テスト可能に）
    github.ts               # GitHub API クライアント（§6.3 の表が全て）
    catalog.ts              # courses.yaml / course.yaml 取得・検証・D1 同期
    validate.ts             # result.json 検証（§6.5）
    merge.ts                # ベストマージと summary 再計算（§6.6、純粋関数）
    ingest.ts               # 取り込みパイプライン統合（§6.4）
    views/
      layout.tsx            # 共通レイアウト（ヘッダ, ログイン状態）
      catalog.tsx           # GET /
      course.tsx            # GET /courses/:id
      me.tsx                # GET /me
      upload.tsx            # GET /me/upload と結果表示
      login.tsx             # スコープ説明を含むログイン案内
    public/styles.css
  test/
    validate.test.ts        # 適合/不適合フィクスチャ
    merge.test.ts
    catalog.test.ts
    fixtures/               # shell/httpd の実 result.json（移行後の出力）
```

責務: 表示（カタログ/詳細/進捗）、認証、取り込み。教材本文と採点ロジックは持たない。

### 3.3 教材 repo（shell / httpd / 今後）

```
<course>/
  course.yaml               # §4.2
  Makefile                  # build / test（test が result.json を出す）
  src/                      # 学習者の実装（雛形）
  docs/                     # ステージ教材 + result-json.md は byox/specs への参照に縮小
  tests/grade.py            # result.json schema_version=2 を出力
  .github/workflows/grade.yml  # §4.4 の薄い呼び出し側
```

### 3.4 byoxp/grader-workflow（新規・小）

```
grader-workflow/
  .github/workflows/grade.yml   # workflow_call で受ける reusable workflow 本体
  action/                       # 必要なら composite action（Summary 生成など）
  README.md
```

責務: Actions 実行時の共通手順（checkout → make test → Summary 描画 → Artifact `result` アップロード）。採点そのものは教材側 `make test` にあり、ここには教材知識を持ち込まない。呼び出し側が20行程度に収まることが完成条件。

### 3.5 byoxp/course-template（Phase 4）

3.3 の骨格 + ダミーステージ1つ + grade.py 雛形。v1 実装の範囲外だが、3.3 の形はこれを見越して教材間で揃える。

## 4. データ契約

### 4.1 courses.yaml（カタログ index / byoxp/byox）

```yaml
# 並び順 = カタログの表示順
- id: shell
  repo: byoxp/shell
- id: httpd
  repo: byoxp/httpd
```

index は最小（U2 仮決定）。タイトル等の表示情報は各教材の course.yaml が正で、index に重複させない。

### 4.2 course.yaml（教材 repo ルート）

```yaml
id: shell                          # URL スラッグ、courses.yaml と一致
project: build-your-own-shell      # result.json の project と一致
title: Build Your Own Shell
description: C11 と POSIX API で小さなシェルを作る
repo: byoxp/shell
language: C                        # 表示用文字列（語彙は U7 で当面自由、実装中に整える）
topics: [systems, process, parsing]
difficulty: beginner               # beginner | intermediate | advanced のみ許可
prerequisites: C の基本（変数・ポインタ・関数）、Linux コマンドの初歩
estimated_hours: 6
stages:
  - id: "1"
    title: 外部コマンドの実行
    doc: docs/01-execution.md      # repo 相対パス。詳細ページから GitHub へリンクする
  - id: "2"
    title: 引数と引用符の解析
    doc: docs/02-arguments.md
  # ...
grader:
  command: make test
  result_file: result.json
  result_schema: 2
```

検証ルール（catalog.ts）: 必須フィールド欠落、difficulty の列挙外、stages の id 重複、doc の不在（fetch 時は検証しない、形式のみ）はその教材をカタログから落とし、ログに理由を残す。他教材の表示は止めない。

### 4.3 result.json

`result-json-spec.md` が正（schema_version=2、status 方式、部分採点は stages の部分集合可）。この文書では繰り返さない。

### 4.4 grade ワークフロー契約（U3 仮決定）

呼び出し側（教材 repo の `.github/workflows/grade.yml`）:

```yaml
name: Grade <Course>
on:
  push:
  workflow_dispatch:
jobs:
  grade:
    uses: byoxp/grader-workflow/.github/workflows/grade.yml@v1
```

reusable workflow 本体が行うこと（順序固定）:

1. checkout（対象 commit）
2. `make test` を実行（終了コードはジョブの成否に使わない。成否は result.json が持つ）
3. result.json を Job Summary に描画（ステージ表: status / passed / total、失敗テストの reason）
4. result.json を Artifact 名 **`result`** でアップロード（保持期間は既定）
5. result.json が存在しない/検証形でない場合はジョブを失敗させ、Summary に理由を書く

教材側の移行差分: shell は Artifact 名 `byosh-result` → `result` と grade.yml の共通化、httpd も同様。Actions 以外（ローカル/他 CI）では 1–2 のみが契約で、3–4 は Actions 固有の付加価値と位置づける。

## 5. 画面とルート

| ルート | 認証 | 主なデータ源 | 空/エラー状態 |
| --- | --- | --- | --- |
| `GET /` | 不要 | courses_cache | 教材0件時は「準備中」表示。同期失敗時は前回キャッシュで表示 |
| `GET /courses/:id` | 不要 | courses_cache + (ログイン時) progress | 未知 id は 404。未開始なら Fork ボタン、開始済みなら進捗サマリと `/me` への導線 |
| `GET /auth/login` | 不要 | - | スコープ（read:user repo）と理由を文面で提示してから GitHub へ |
| `GET /auth/callback` | 不要 | GitHub API | state 不一致/拒否はエラー画面 + 再試行導線 |
| `POST /auth/logout` | 必須 | sessions | - |
| `GET /me` | 必須 | progress + courses_cache | 教材ごとに: 未開始（Fork 導線）/ 取り込み済み（ステージ表+最終 run）/ Fork はあるが run なし（Actions 有効化と push の案内） |
| `POST /me/refresh` `POST /me/refresh/:courseId` | 必須 | GitHub API → D1 | 結果は `/me` にフラッシュ表示（成功件数、教材別の失敗理由）。60秒スロットル（§6.4） |
| `GET/POST /me/upload` | 必須 | D1 | 検証エラーは項目単位で表示。旧形式は再採点を促す文面 |
| `GET /health` | 不要 | D1 疎通 | JSON で version と ok 可否 |

レンダリングは全てサーバ側（Hono JSX）。クライアント JS はカタログの絞り込みとアップロードの進捗表示のみ。フォーム送信は通常の POST + リダイレクト（PRG パターン）で統一し、SPA 化しない。

## 6. platform 内部設計

### 6.1 リクエスト処理の共通形

```
index.tsx
  ├─ request id 付与 + ログ
  ├─ session ミドルウェア: Cookie → 署名検証 → sessions 照会 → c.set('user', ...)
  ├─ ルートハンドラ（views + ドメイン関数）
  └─ エラーハンドラ: 既知のドメインエラーは画面表示、未知は 500 + ログ（token や個人情報をログに出さない）
```

認証必須ルートはミドルウェアで寄せ、未ログインは `/auth/login` へ。CSRF は SameSite=Lax + 状態変更は POST のみ + OAuth state 照合で v1 は足りるとし、フォームトークンは入れない（必要になったら追加）。

### 6.2 セッション

- Cookie 値: `<session_id>.<HMAC署名>`。session_id は 128bit ランダム。
- D1 sessions に user、access_token、有効期限（30日）を保持。リクエスト毎に期限切れを掃除する追加処理はせず、検証時に落ちたら未ログイン扱い。
- ログアウト: sessions 行を削除 + Cookie 失効。
- GitHub 側で token が失効していた場合（API 401）: セッションを破棄し、再ログインへ誘導する（§8）。

### 6.3 GitHub API クライアント（github.ts）

使うエンドポイントはこれだけに限定する（増やす場合はこの表を先に直す）:

| 用途 | エンドポイント | 備考 |
| --- | --- | --- |
| token 交換 | `POST github.com/login/oauth/access_token` | code + client_secret |
| ユーザー取得 | `GET /user` | github_id, login, avatar |
| Fork 検出 | `GET /user/repos?affiliation=owner&per_page=100` | fork=true のみ残し、候補ごとに次行 |
| 親 repo 確認 | `GET /repos/{owner}/{repo}` | `parent.full_name` が教材 repo と一致するか（list 応答に parent は無い） |
| ワークフロー特定 | `GET /repos/{fork}/actions/workflows` | `path` が `.github/workflows/grade.yml` のもの |
| 最新 run | `GET /repos/{fork}/actions/workflows/{id}/runs?status=completed&per_page=1` | head_sha と html_url を保持 |
| Artifact 一覧 | `GET /repos/{fork}/actions/runs/{run_id}/artifacts` | 名前 `result` を選ぶ |
| Artifact DL | `GET /repos/{fork}/actions/artifacts/{id}/zip` | リダイレクト先 URL は1分で失効するので取得後すぐダウンロード。fflate で result.json のみ展開 |

共通: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version` を固定値で送る。タイムアウトは fetch の AbortSignal で 10 秒。リトライはしない（ユーザー操作の再実行で足りる）。

### 6.4 取り込みパイプライン（ingest.ts）

入力: (user, course) または (user, アップロードされた JSON)。
Actions 経路の手順:

1. スロットル判定: `progress.last_refresh_at` が60秒以内なら処理せず「更新済み」を返す。
2. Fork 検出（§6.3）。無ければ状態 `not_started` を返して終了（エラーではない）。
3. 最新完了 run を取得。無ければ `no_runs`。
4. 既取り込み判定: result_snapshots に同じ run_url があれば `already_imported` で終了（Artifact DL を省く）。
5. Artifact `result` を DL → result.json 展開。無ければ `no_artifact`、期限切れ等は `artifact_unavailable`。
6. validate.ts で検証。不合格は `invalid_result` + 理由（schema_version 不一致など）。
7. トランザクション的に: result_snapshots へ挿入 → merge.ts で progress を更新 → last_refresh_at / last_run_url / last_commit を更新。
8. 結果ステータスを呼び出し側へ返す（画面表示用）。

アップロード経路は 3–5 を「ファイル読み取り + project 照合」に置き換え、6 以降は共通。冪等性は Actions 経路が run_url、アップロード経路は (graded_at, result のハッシュ) で担保し、同じ内容の再アップロードは snapshot を増やさない。

### 6.5 検証（validate.ts）

- 入力: unknown な JSON。出⼒: 型付き Result オブジェクト or エラー理由の配列。
- チェック: ルート必須フィールドと型、`schema_version === 2`、status の列挙値（summary/stage/test: pass|fail|build_error、build: pass|error）、passed/total の整合（stage 内 tests との一致は警告扱い、取り込みは止めない）、stages の id が course.yaml の定義に含まれること（未知 id は取り込みを止める）。
- 実装は手書き検証（zod 等を入れない）。フィクスチャは移行後の shell/httpd 実出力を test/fixtures に置く。

### 6.6 マージ（merge.ts、純粋関数）

```
mergeProgress(courseStages, current, incoming):
  for stage in courseStages:                      # 教材定義の順序と総数が正
    cur = current.stages[stage.id]                # 無ければ未着手
    inc = incoming.stages.find(id)                # 部分採点なら無い場合がある
    if inc is None: keep cur
    else: keep better(cur, inc)
  better(a, b): statusRank(pass=2, fail=1, build_error=0) が高い方。
                同 rank なら passed が多い方。完全同点なら新しい方。
  summary はマージ後の stages から再計算:
    total  = Σ stage.total（教材定義にあるステージのみ）
    passed = Σ stage.passed
    status = 全ステージ pass なら pass、build_error のみで構成されるなら build_error、他は fail
  未着手ステージは total に数え、passed=0、status は表示上「未着手」として fail と区別する
    （保存形式: stages 配列に含めず、表示時に定義と突き合わせて補う）
```

テスト観点: 後退しないこと、部分結果で他ステージが消えないこと、build_error が pass を上書きしないこと。

### 6.7 カタログ同期（catalog.ts）

- 取得順: courses.yaml（byoxp/byox の raw）→ 各 course.yaml（並列 fetch）。
- キャッシュ層: 第1に Workers Cache API（TTL 1時間、キーに courses.yaml の URL）、第2に D1 courses_cache（表示の実データ）。
- 実行タイミング: リクエスト時にキャッシュが古ければ同期し、Cron（1日1回）でも同期。同期は courses_cache の upsert のみで、削除された教材は index から消えた時点で cache 行も消す。
- 失敗時: 既存 courses_cache で表示継続。新規教材が増えないだけで、カタログ全体は落とさない。
- 同期元 URL は教材 repo のデフォルトブランチ固定（main）。ブランチ規約が変わったらここを直す。

## 7. D1 スキーマ（確定版）

platform-spec-v1 §3 を土台に、スロットル用の列を追加したものが最終形:

```sql
-- users, sessions, courses_cache, result_snapshots は platform-spec-v1 §3 と同一
CREATE TABLE progress (
  github_id       INTEGER NOT NULL REFERENCES users(github_id),
  course_id       TEXT NOT NULL,
  fork_repo       TEXT,
  summary_status  TEXT,               -- マージ後 summary（§6.6 の再計算結果）
  passed          INTEGER NOT NULL DEFAULT 0,
  total           INTEGER NOT NULL DEFAULT 0,
  stages          TEXT,               -- マージ後のステージ結果 JSON [{id, status, passed, total}]
  last_run_url    TEXT,
  last_commit     TEXT,
  last_source     TEXT,               -- github-actions | upload（最後に取り込んだ経路）
  last_graded_at  TEXT,
  last_refresh_at TEXT,               -- スロットル判定用（§6.4-1）
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (github_id, course_id)
);
```

- マイグレーションは 0001_init.sql の1本で開始し、以降は追加ファイルのみ（既存の書き換え禁止）。
- インデックス: result_snapshots の (github_id, course_id, imported_at) と run_url の一意寄り検索用に (github_id, course_id, run_url)。
- D1 のバックアップは `wrangler d1 export` を運用手順に含める（§10）。

## 8. エラー処理方針

| 事象 | 検出 | ユーザーへの見せ方 | システム挙動 |
| --- | --- | --- | --- |
| GitHub token 失効 | API 401 | 「再ログインしてください」 | セッション破棄 |
| レート制限 | API 403 + `x-ratelimit-remaining: 0` | リセット時刻を表示 | 取り込み中断、既存 progress は保持 |
| Fork のワークフロー未有効化 | runs が 404/空 | Actions 有効化の手順を案内 | `no_runs` として記録 |
| Artifact 期限切れ | DL が 410/404 | 手動アップロードへの誘導 | `artifact_unavailable` |
| result 検証不合格 | validate | 理由（version/形式）を表示 | 取り込まない、snapshot も残さない |
| カタログ取得失敗 | fetch 失敗 | 何も見せない（前回表示） | ログのみ |
| D1 エラー | 例外 | 汎用エラー画面 | 500、request id をログ |

原則: 取り込み系の失敗は「進捗が壊れる」方向には倒さない。既存 progress の削除・巻き戻しはどの失敗経路でも起きない。

## 9. 設定とシークレット

wrangler.toml の骨子:

```toml
name = "byox-platform"
main = "src/index.tsx"
compatibility_date = "2026-12-01"   # 実装開始時点で最新の安定値に合わせる
[[d1_databases]]
binding = "DB"
database_name = "byox-platform"
database_id = "<作成後に記入>"
[triggers]
crons = ["0 3 * * *"]               # カタログ同期（JST 昼頃になるよう UTC で調整）
```

| 名前 | 種別 | 内容 |
| --- | --- | --- |
| `GITHUB_CLIENT_ID` | var/secret | OAuth App の client id |
| `GITHUB_CLIENT_SECRET` | secret | OAuth App の client secret |
| `SESSION_SECRET` | secret | Cookie 署名鍵（32byte 以上ランダム） |
| `CATALOG_INDEX_URL` | var | courses.yaml の raw URL |
| `BASE_URL` | var | OAuth callback の基準（環境ごとに変える） |

環境は dev（ローカル wrangler dev + ローカル D1）と prod（workers.dev）の2つで開始し、staging は作らない。OAuth App も dev/prod で2つ作り、callback URL を分ける。

## 10. デプロイと運用

1. 初回: `wrangler d1 create` → database_id を wrangler.toml へ → `wrangler d1 migrations apply --remote` → secrets 登録 → `wrangler deploy` → `/health` 確認。
2. 通常: PR マージ → migrations（あれば）→ deploy。ロールバックは `wrangler rollback`。
3. 監視: Workers のログ（`wrangler tail`）と /health の手動確認のみで開始。アラート基盤は作らない。
4. バックアップ: 月1回を目安に `wrangler d1 export` を手動実行し、結果を安全な場所へ（自動化は運用が回ってから）。

## 11. テスト戦略

| 層 | 対象 | 方法 |
| --- | --- | --- |
| 単体 | validate / merge / catalog パース / session 署名 | vitest、フィクスチャは実 result.json |
| 結合 | ingest（GitHub API はモック） | fetch モックで §6.3 の応答を再現し、冪等性と失敗分岐を確認 |
| 結合 | ルート + D1 | wrangler のローカル D1（miniflare）で主要画面の表示と POST フロー |
| 実地 | 通し確認 | 自分の Fork で shell を: Fork → push → Actions → パネル反映、ローカル採点 → アップロード反映、の2経路 |

モックで済ませないもの: OAuth の実フロー、Artifact DL のリダイレクト挙動、reusable workflow の Summary 描画。これらは実地確認のチェックリストに入れる。

## 12. 実装タスク分解（依存順）

### Phase 0: 契約を repo に置く

| # | タスク | 完了条件 |
| --- | --- | --- |
| 0-1 | byoxp/byox に specs（result-json / course-yaml / workflow）と courses.yaml を配置 | この文書 §4 と一致する内容が repo 上にある |
| 0-2 | shell の grader 移行（result v2、course.yaml 追加、Artifact 名 `result`、grade.yml 共通化） | ローカル `make test` の出力が validate 相当のチェックを通る |
| 0-3 | httpd の grader 移行（同上、boolean→status が本体） | 同上 + `--stage` の部分結果が仕様 §5 の形になる |
| 0-4 | grader-workflow repo に reusable workflow を作成し、両教材から呼ぶ | 両教材の Actions で Summary と Artifact `result` が出る |

### Phase 1–2: platform 本体

| # | タスク | 依存 | 完了条件 |
| --- | --- | --- | --- |
| 1-1 | platform repo 作成 + wrangler/D1 雛形 + /health | 0-1 | workers.dev で /health が返る（repo 作成権限の確認もここで済む） |
| 1-2 | catalog 同期 + カタログ/詳細画面 | 1-1, 0-2/0-3 の course.yaml | shell/httpd が表示され、詳細から docs と Fork へ辿れる |
| 1-3 | OAuth + セッション + ログイン画面 | 1-1 | 実 GitHub アカウントでログイン/ログアウトできる |
| 2-1 | validate + merge + 単体テスト | 0-2/0-3 の実出力 | フィクスチャで全テスト green |
| 2-2 | ingest（Actions 経路）+ /me | 1-2, 1-3, 2-1, 0-4 | 実 Fork の push が /me に反映される |
| 2-3 | アップロード経路 | 2-1 | ローカル result.json で進捗が反映され、旧形式が弾かれる |
| 2-4 | 実地チェックリスト消化 + 文面整備 | 2-2, 2-3 | §11 の実地項目が全部通る |

### Phase 3 以降（v1 の外）

- grader 環境 Dockerfile と他 CI サンプル（脱 Actions の実証）
- course-template と3本目の教材
- U6–U10 の改善（token 暗号化、タグ語彙、出所表示、サイト名/デザイン）

## 13. 仮決定と未決の扱い

- U1–U5 は仮決定として本設計に織り込み済み。変える場合は「どのモジュールに効くか」を §3/§6 の対応箇所で確認してから直す。
- U6（token 暗号化）: v1 は D1 平文 + Worker のみアクセスで開始。暗号化する場合は sessions の読み書き（auth.ts / github.ts の境界）に閉じる。
- U7（語彙）: course.yaml 検証では language/topics を自由文字列とし、difficulty のみ列挙で縛る。教材が5本を超えたら語彙整備を先にやる。
- U8（run の判定）: grader 側の実装指針として `GITHUB_ACTIONS=true` → github-actions、`CI=true` → other-ci、それ以外 local。commit は `git rev-parse HEAD` が失敗したら null。
- U9（出所表示）: データは保持するが v1 の画面では区別しない（最終 run の経路だけ小さく出す余地を layout に残す）。
- U10（サイト名）: 実装開始時点では仮称「BYOX」で画面を組み、公開前に確定する。
- U11/U12（権限と OAuth App 作成）: タスク 1-1 と 1-3 の実行時に検証で確定する。

## 14. やらないこと（再掲・境界の固定）

- サーバ側再採点、webhook 受信、常駐ポーリング、メール送信、管理画面、教材本文のホスティング、学習者同士の機能（ランキング等）、private repo 対応。これらは v1 の設計に穴を開けてまで入れない。

## 15. トレーサビリティ（どの文書が何の正か）

| 対象 | 正 |
| --- | --- |
| 全体像・モジュール境界・実装順序 | この文書 |
| result.json の形式 | result-json-spec.md（→ byoxp/byox の specs/result-json.md） |
| platform のルート/D1 の原案 | platform-spec-v1.md（D1 はこの文書 §7 が優先） |
| 決定の経緯と仮決定 | platform-details-decisions.md |
| フェーズ計画と背景 | byox-platform-plan.md |
| 認証方式の根拠 | research_notes/github-oauth-app-vs-github-app-20261201-2332/report.md |
