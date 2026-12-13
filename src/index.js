// tgchat —— Cloudflare Worker 最小验证
// - fetch:     GET  /ping → "ok"（部署存活检查）
//              GET  /send → 立刻发一条“手动测试：现在是 <北京时间>”，返回 Telegram 完整 JSON
//              POST /     → 200 "ok"（不处理内容，避免 Telegram webhook 重试刷日志）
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

/** 手动测试用的文本 */
export function buildManualText(date = new Date()) {
  return `手动测试：现在是 ${formatBeijing(date)}（北京时间）`;
}

/** 从响应文本里抹掉可能出现的 token（双保险，正常不会出现） */
export function scrubToken(text, token) {
  let s = String(text ?? '');
  if (token) s = s.split(token).join('***');
  s = s.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot***');
  return s;
}

/**
 * 调用 Telegram sendMessage，返回 Telegram 的完整 JSON 与 HTTP 状态。
 * @param {string} token
 * @param {{text: string, chatId?: number, fetchImpl?: typeof fetch}} opts
 * @returns {Promise<{ httpStatus: number, body: any, raw: string }>}
 */
export async function callSendMessage(token, { text, chatId = CHAT_ID, fetchImpl = fetch } = {}) {
  if (!token) {
    return { httpStatus: 0, body: { ok: false, description: '缺少环境变量 TG_TOKEN' }, raw: '' };
  }
  const url = `${TG_API}/bot${token}/sendMessage`;
  let res;
  let raw = '';
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    raw = await res.text();
  } catch (err) {
    return { httpStatus: 0, body: { ok: false, description: `请求 Telegram 失败：${scrubToken(err?.message || err, token)}` }, raw };
  }
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch {
    body = { ok: false, description: `Telegram 返回非 JSON：${String(raw).slice(0, 300)}` };
  }
  return { httpStatus: res.status, body, raw };
}

/**
 * 调用 Telegram sendMessage，成功返回 result，失败抛错（错误信息不含 token）。
 * @param {string} token
 * @param {{text: string, chatId?: number, fetchImpl?: typeof fetch}} opts
 */
export async function sendMessage(token, opts = {}) {
  const { httpStatus, body } = await callSendMessage(token, opts);
  if (!body?.ok) {
    const httpPart = httpStatus ? `HTTP ${httpStatus} ` : '';
    throw new Error(`Telegram sendMessage 失败：${httpPart}${body?.description || '未知错误'}`);
  }
  return body.result;
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** GET /send：立刻发一条手动测试消息，原样返回 Telegram JSON */
export async function handleSend(env) {
  const text = buildManualText(new Date());
  const { body } = await callSendMessage(env?.TG_TOKEN, { text });
  const ok = !!(body && body.ok === true);
  const desc = ok ? 'ok' : body?.description || 'unknown error';
  console.log(`[tgchat] send result: ${scrubToken(desc, env?.TG_TOKEN)}`);
  return jsonResponse(body ?? { ok: false, description: 'empty response' }, ok ? 200 : 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = (request.method || 'GET').toUpperCase();
    if (url.pathname === '/ping') {
      return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    if (url.pathname === '/send' && method === 'GET') {
      return handleSend(env);
    }
    if (url.pathname === '/' && method === 'POST') {
      // 不处理内容：直接 2xx，避免 Telegram 认为失败后重试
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
          console.error(`[tgchat] 发送失败：${scrubToken(err.message, env.TG_TOKEN)}`);
          throw err;
        },
      ),
    );
  },
};
