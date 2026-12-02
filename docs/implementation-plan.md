# BYOX platform 実装計画（完全版）

作成: 2026-12-02 / 全体設計は `system-design.md`、本書は「実行管理」の正。タスクは GitHub issue で管理する（§5）。
状態の凡例: ✅ 完了 / 🔶 本体完了・残小物 / ⬜ 未着手 / ✋ ユーザー手作業が必要

## 1. 前提条件（最初に潰す）

Muse の GitHub App の権限で判明した制約（2026-12-02 実証）:

- repo の新規作成は App からできない（org の Administration 権限なし）→ **repo 作成はユーザー手作業**。
- `.github/workflows/` 配下は App から書けない（Workflows 権限なし）→ **ワークフローファイルの作成・変更はユーザー手作業**（中身は Muse が用意する）。
- それ以外のファイルは App 経由で読み書きできる（byox / shell / httpd で実証済み）。

| # | 前提 | 担当 | 状態 |
| --- | --- | --- | --- |
| P1 | byoxp/platform repo を作成（public、空でよい） | ✋ ユーザー | ⬜ |
| P2 | byoxp/grader-workflow repo を作成（public、空でよい）※ 0-4 着手時 | ✋ ユーザー | ⬜ |
| P3 | shell / httpd の grade.yml の Artifact 名を `result` に変更（各1行） | ✋ ユーザー | ⬜ |
| P4 | Cloudflare アカウントとデプロイ手段（API トークンを Secure Vault 経由で渡す、または wrangler login の代替手順を決める） | ✋ ユーザー + Muse | ⬜（1-1 着手時） |
| P5 | GitHub OAuth App ×2（dev / prod、byoxp org 名義）を作成し client_id / secret を Secure Vault 経由で共有 | ✋ ユーザー + Muse | ⬜（1-3 着手時、callback URL はデプロイ先確定後） |

## 2. 未決事項の初期値（これで計画を閉じる。変更は issue で扱う）

| 項目 | 初期値 |
| --- | --- |
| U6 token 保存 | D1 平文 + アクセスは Worker のみに限定。暗号化は v1 リリース後に再評価 |
| U7 語彙 | language / topics は自由文字列。difficulty のみ列挙（beginner/intermediate/advanced）で検証 |
| U8 run 判定 | `GITHUB_ACTIONS=true` → github-actions、`CI=true` → other-ci、他は local。commit は `GITHUB_SHA` → `git rev-parse HEAD` → null（shell/httpd の grade.py に実装済み） |
| U9 出所表示 | /me の各教材に最終取り込み経路（Actions / アップロード）を小さく表示する |
| U10 サイト名 | 仮称「BYOX」。タイトル等は定数1箇所に集約し、公開前に差し替える |
| デプロイ先 | workers.dev サブドメイン。独自ドメインは v1 リリース後 |
| staging 環境 | 作らない。dev（ローカル）/ prod（workers.dev）の2環境 |

## 3. タスク一覧（issue 分解）

### Phase 0: 契約

| ID | タスク | 依存 | 担当 | 完了条件 | 状態 |
| --- | --- | --- | --- | --- | --- |
| 0-1 | byox に specs 3本 + courses.yaml を配置 | - | Muse | repo 上に配置され内容が仕様と一致 | ✅ (commit 1dff3a79) |
| 0-2 | shell の grader を v2 へ移行 | 0-1 | Muse + ✋(grade.yml 1行) | ローカル/CI の result.json が v2 検証を通る。Artifact 名が result | 🔶 本体 ✅、grade.yml は P3 |
| 0-3 | httpd の grader を v2 へ移行 | 0-1 | Muse + ✋(grade.yml 1行) | 同上 + `--stage` 部分結果が仕様の形 | 🔶 本体 ✅、grade.yml は P3 |
| 0-4 | grader-workflow に reusable workflow を作成し両教材を呼び出し側へ | P2, P3 | ✋(ファイル配置) + Muse(中身) | 両教材の Actions が reusable 経由で動き、Summary と Artifact `result` が出る | ⬜ |

### Phase 1: platform 土台

| ID | タスク | 依存 | 担当 | 完了条件 | 状態 |
| --- | --- | --- | --- | --- | --- |
| 1-1 | platform repo 初期化: wrangler 雛形 + D1 作成 + migrations 0001 + /health | P1, P4 | Muse | ローカルで /health が返り、雛形が repo にある。リモート D1 と deploy は P4 確定後 | ⬜ |
| 1-2 | カタログ同期（catalog.ts）とカタログ/詳細画面 | 1-1, 0-2, 0-3 | Muse | shell/httpd が一覧と詳細に表示され、docs と Fork へ辿れる。同期失敗時に前回表示が維持される | ⬜ |
| 1-3 | GitHub OAuth + セッション + ログイン画面（スコープ説明つき） | 1-1, P5 | Muse | 実アカウントでログイン/ログアウトでき、セッションが30日有効 | ⬜ |

### Phase 2: 進捗

| ID | タスク | 依存 | 担当 | 完了条件 | 状態 |
| --- | --- | --- | --- | --- | --- |
| 2-1 | validate.ts + merge.ts と単体テスト（フィクスチャは shell/httpd の実出力） | 0-2, 0-3 | Muse | 適合/不適合/部分結果/ビルド失敗の全フィクスチャでテスト green | ⬜ |
| 2-2 | 取り込み（Actions 経路: Fork 検出→run→Artifact→検証→保存）と /me | 1-2, 1-3, 2-1 | Muse | 自分の Fork の push が /me に反映される。60秒スロットルと冪等性が効く | ⬜ |
| 2-3 | 手動アップロード経路（/me/upload） | 2-1 | Muse | ローカル result.json で進捗が反映され、旧形式が理由つきで弾かれる | ⬜ |
| 2-4 | デプロイと実地チェックリスト（system-design §11）消化 | 2-2, 2-3, P3 | Muse + ユーザー | workers.dev で公開され、実地項目が全部通る | ⬜ |

### Phase 3 以降（v1 の外、issue は作らない）

grader 用 Dockerfile と他 CI 実証、course-template と3本目の教材、U6 暗号化の再評価、独自ドメイン。

## 4. 進め方のルール

- 依存のないタスクは並行可: 1-1 と 2-1 は並行できる（2-1 は platform repo を待たず staging で先行可能）。
- 各タスクは「完了条件を満たしたことを示す証跡（コミット、テスト結果、画面）」を issue に残して閉じる。
- 仕様変更は先に byox の specs と本書を直し、issue には差分へのリンクを貼る。

## 5. issue 運用

- 置き場所: **byoxp/platform の issue**（2026-12-02 ユーザー決定: platform repo を先に作り、issue はそちらに置く）。
- ラベル: `phase-0` / `phase-1` / `phase-2` / `manual`（ユーザー手作業）/ `blocked`。
- issue 本文の型: 目的 / やること（チェックリスト）/ 完了条件 / 依存（#番号リンク）/ 担当。
- 前提タスク P1–P5 も issue 化し、`manual` ラベルを付ける。
