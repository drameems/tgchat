# tgchat · Cloudflare Worker 最小验证

每 1 分钟触发一次 Cron，向 Telegram 发送一条「定时测试：现在是 <北京时间>」到 chat_id `8849027314`；另提供 `GET /ping` 用于确认部署成功。

```
tgchat/
  wrangler.toml      # Worker 配置 + Cron Trigger: ["* * * * *"]
  src/index.js       # fetch(/ping) 与 scheduled 处理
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

8 个用例：`/ping`、404、北京时间格式化、文案、sendMessage 请求地址与消息体、缺 Token、失败时错误信息不含 Token、scheduled 使用 `event.scheduledTime` 且 chat_id 正确。测试使用 mock fetch，不会真的发消息。

## 注意

- Cloudflare 免费账户 Cron Trigger 的最小粒度是 **1 分钟**，本配置正好命中下限；每次触发都会消耗一次 Worker 请求。
- 不需要时在 Dashboard 停用或 `npx wrangler delete` 删除，避免每分钟骚扰 Telegram。
