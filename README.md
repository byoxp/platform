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

## ローカル開発

Node.js 22.12 以降と npm が必要です。

```sh
npm ci
npm run db:migrate
npm run dev
```

ブラウザで `http://localhost:8787` を開くと教材カタログを表示します。`/health` で D1 との接続を確認できます。

ログインを試す場合は、開発用の GitHub OAuth App を作り、コールバック URL を `http://localhost:8787/auth/callback` に設定します。`.dev.vars.example` を `.dev.vars` にコピーし、Client ID、Client Secret、32 バイト以上のランダムな署名鍵を設定してから開発サーバーを再起動します。署名鍵は `openssl rand -hex 32` で生成できます。

```sh
npm run typecheck
npm test
```

テストでは shell と httpd の grader の実出力を使います。HTTP ルートの結合テストはローカル D1 と GitHub のモックで動きます。

## 本番デプロイ

1. `npx wrangler d1 create byox-platform` で本番 D1 を作成し、`wrangler.toml` の `database_id` を発行された ID に置き換えます。
2. 本番用 GitHub OAuth App のコールバック URL を `https://<Worker のホスト名>/auth/callback` に設定し、`wrangler.toml` の `[vars]` に `BASE_URL` として Worker の URL を設定します。
3. `npx wrangler secret put` で `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`SESSION_SECRET` を登録します。
4. `npx wrangler d1 migrations apply DB --remote`、`npx wrangler deploy` の順で実行します。
5. `/health`、カタログ、GitHub ログインとログアウト、Fork の push から Actions の結果取り込み、ローカル採点結果のアップロードを確認します。

D1 のバックアップは `npx wrangler d1 export DB --remote --output <保存先>` で作成できます。エクスポートにはセッション情報が含まれるため、アクセスを制限してください。
