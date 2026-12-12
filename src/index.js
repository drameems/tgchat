// tgchat —— Cloudflare Worker 最小验证
// - fetch:     GET /ping → "ok"
// - scheduled: 每个 Cron（* * * * *）向 Telegram 发送一条“定时测试：现在是 <北京时间>”
// Token 只从环境变量 TG_TOKEN 读取（线上为 wrangler secret，本地为 .dev.vars）。

const CHAT_ID = 8849027314;
const TG_API = 'https://api.telegram.org';
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // 北京时间 UTC+8

/** 把时间格式化为北京时间：2026-12-12 21:00:38 */
export function formatBeijing(date = new Date()) {
  const d = new Date(date.getTime() + TZ_OFFSET_MS);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
  );
}

/** 组装要发送的文本 */
export function buildText(date = new Date()) {
  return `定时测试：现在是 ${formatBeijing(date)}（北京时间）`;
}

/**
 * 调用 Telegram sendMessage。
 * @param {string} token
 * @param {{text: string, chatId?: number, fetchImpl?: typeof fetch}} opts
 */
export async function sendMessage(token, { text, chatId = CHAT_ID, fetchImpl = fetch } = {}) {
  if (!token) throw new Error('缺少环境变量 TG_TOKEN');
  const url = `${TG_API}/bot${token}/sendMessage`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok || !data?.ok) {
    // 不把 token 打进日志/异常里
    throw new Error(`Telegram sendMessage 失败：HTTP ${res.status} ${String(raw).slice(0, 300)}`);
  }
  return data.result;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/ping') {
      return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    const text = buildText(new Date(event.scheduledTime ?? Date.now()));
    ctx.waitUntil(
      sendMessage(env.TG_TOKEN, { text }).then(
        () => console.log(`[tgchat] 已发送：${text}`),
        (err) => {
          console.error(`[tgchat] 发送失败：${err.message}`);
          throw err;
        },
      ),
    );
  },
};
