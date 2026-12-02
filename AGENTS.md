# AGENTS.md — byoxp/platform

BYOX 学習プラットフォーム本体（カタログ + 進捗パネル）。Cloudflare Workers + Hono (TypeScript) + D1。

## 最初に読むもの

1. `docs/system-design.md` — 全体設計（構成、モジュール境界、データ契約、実装順序）。全体像の正はこれ。
2. `docs/implementation-plan.md` — 実行計画（前提条件、未決事項の初期値、タスクと完了条件）。
3. `docs/platform-spec-v1.md` — ルート / D1 スキーマ / OAuth / 取り込み手順の原案（D1 は system-design §7 が優先）。
4. 契約仕様の正は byoxp/byox リポジトリ: `specs/result-json.md`（result.json schema_version=2）、`specs/course-yaml.md`、`specs/workflow.md`、`courses.yaml`。

## 作業の進め方

- 作業単位は GitHub issues（#2〜#15）。issue の「完了条件」を満たしたら、証跡（コミット、テスト結果）を issue に残して閉じる。
- 依存関係は issue 本文に書いてある。依存が未完のタスクを先行しない（例外: #12 の 2-1 は repo 雛形なしで先行可）。
- 仕様の解釈に迷ったら、推測で広げず system-design と specs の記述に従う。食い違いを見つけたら実装より先にドキュメント側の修正を提案する。

## 守ること

- 本番依存は hono / fflate / yaml を目安に最小化する。追加する場合は理由を PR に書く。
- result.json は schema_version=2 のみ受け付ける。旧形式の変換・アダプタは作らない（検証で弾く）。
- 進捗はステージごとのベストマージ（docs/system-design.md §6.6）。どの失敗経路でも既存の進捗を巻き戻さない。
- GitHub の access token をブラウザ側に出さない。ログにも出さない。
- サーバ側再採点、webhook、常駐ポーリング、管理画面は v1 の範囲外（system-design §14）。
- UI は日本語。カタログと教材詳細は公開、進捗は本人のみ。

## テスト

- validate / merge / catalog パース / session 署名は単体テストを置く（test/）。
- フィクスチャには byoxp/shell と byoxp/httpd の grade.py が実際に出力する result.json を使う。
