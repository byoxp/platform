# byoxp/platform

BYOX 学習プラットフォーム本体。教材カタログと学習者の進捗パネルを提供する。

- 構成: Cloudflare Workers 1本 + Hono (TypeScript、サーバ描画) + D1
- 認証: GitHub OAuth（スコープ `read:user repo`）
- 進捗取り込み: 学習者の Fork の GitHub Actions Artifact（result.json）+ 手動アップロード

## ドキュメント

| 文書 | 内容 |
| --- | --- |
| [docs/system-design.md](docs/system-design.md) | 全体設計（正） |
| [docs/implementation-plan.md](docs/implementation-plan.md) | 実装計画・タスク管理（issue と対応） |
| [docs/platform-spec-v1.md](docs/platform-spec-v1.md) | 実装仕様の原案 |
| [AGENTS.md](AGENTS.md) | 実装エージェント向けの作業規約 |

契約仕様（result.json / course.yaml / ワークフロー）と教材カタログの index は [byoxp/byox](https://github.com/byoxp/byox) にある。教材は [byoxp/shell](https://github.com/byoxp/shell)、[byoxp/httpd](https://github.com/byoxp/httpd)。
