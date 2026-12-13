# tgchat · Cloudflare Worker 最小验证

每 1 分钟触发一次 Cron，向 Telegram 发送一条「定时测试：现在是 <北京时间>」到 chat_id `8849027314`；另提供 `GET /ping` 用于确认部署成功。

```
tgchat/
  wrangler.toml      # Worker 配置 + Cron Trigger: ["* * * * *"]
  src/index.js       # fetch(/ping、/send、POST /) 与 scheduled 处理
  test/              # node --test 单测（不联网）
  .dev.vars.example  # 本地调试变量样例；真实值放 .dev.vars（已 gitignore）
```

## 1. 安装依赖

```bash
cd tgchat
npm install
```

## 2. 登录 Cloudflare

```bash
npx wrangler login
```

浏览器会打开授权页，确认即可（生成 OAuth，不涉及 API Token 明文）。

## 3. 设置 Secret（只做一次，或 Token 更换后重做）

```bash
npx wrangler secret put TG_TOKEN
```

按提示粘贴 Telegram Bot Token（`wrangler secret put` 不会回显、不会落盘到仓库）。线上读取 `env.TG_TOKEN`，代码与 `wrangler.toml` 中都没有 Token。

## 4. 部署

```bash
npx wrangler deploy
```

输出里会给出 Worker 地址，例如 `https://tgchat.<你的子域>.workers.dev`。

## 5. 验证

```bash
# 部署是否成功
curl https://tgchat.<你的子域>.workers.dev/ping
# → ok

# 手动发一条测试消息（把 Telegram 返回的完整 JSON 原样打印出来；ok=true → 200，否则 502）
curl https://tgchat.<你的子域>.workers.dev/send
# → {"ok":true,"result":{"message_id":...,"chat":{"id":8849027314,...},...}}
```

`GET /send` 会向 `8849027314` 发送「手动测试：现在是 <北京时间>」，响应体就是 Telegram 原始 JSON（不含 Token），并在日志里打一行 `[tgchat] send result: ok` 或 `[tgchat] send result: <错误描述>`，可在 Dashboard → Workers & Pages → tgchat → Logs / Observability 里查。

`POST /`（任意路径为根路径的 POST）直接返回 `200 ok` 且不处理内容，避免 Telegram webhook 重试导致日志刷屏；`GET /` 仍是 404。

# 看定时触发日志（最多等 1 分钟，或手动触发一次）
npx wrangler tail
```

也可在 Cloudflare Dashboard → Workers & Pages → tgchat → Settings → Trigger Events → Cron Triggers 里点 **Run** 手动触发一次（名称：Test scheduled event）。

Telegram 里应收到：`定时测试：现在是 2026-12-12 21:00:00（北京时间）`。

> 前提：该 Bot 与 chat_id `8849027314` 有过对话（对方先给 Bot 发过一条消息，或 Bot 在群内），否则 Telegram 会返回 `chat not found`。

## 6. 本地调试（可选）

```bash
cp .dev.vars.example .dev.vars    # 然后填入真实 Token
npm run dev:scheduled             # wrangler dev --test-scheduled
# 另开终端，手动触发一次 scheduled：
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"
curl http://localhost:8787/ping   # → ok
```

`.dev.vars` 已在 `.gitignore` 中，不会被提交。

## 7. 单测

```bash
npm test
```

15 个用例：`/ping`、404、北京时间格式化与文案、sendMessage 请求地址与消息体、缺 Token、失败时错误信息不含 Token、scheduled 使用 `event.scheduledTime`，以及 `GET /send`（成功 200 / 失败 502 / 缺 Token / 网络异常 / 非 JSON，日志一行且不含 Token）、`POST /` 返回 200、`scrubToken` 脱敏。测试使用 mock fetch，不会真的发消息。

## 注意

- Cloudflare 免费账户 Cron Trigger 的最小粒度是 **1 分钟**，本配置正好命中下限；每次触发都会消耗一次 Worker 请求。
- 不需要时在 Dashboard 停用或 `npx wrangler delete` 删除，避免每分钟骚扰 Telegram。
