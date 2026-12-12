import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { formatBeijing, buildText, sendMessage } from '../src/index.js';

const okJson = { ok: true, result: { message_id: 1 } };

test('fetch /ping 返回 ok', async () => {
  const res = await worker.fetch(new Request('https://tgchat.example.com/ping'));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('fetch 其它路径返回 404', async () => {
  const res = await worker.fetch(new Request('https://tgchat.example.com/other'));
  assert.equal(res.status, 404);
});

test('formatBeijing 输出北京时间', () => {
  assert.equal(formatBeijing(new Date('2026-12-12T13:00:38Z')), '2026-12-12 21:00:38');
  assert.equal(formatBeijing(new Date('2026-12-12T16:30:00Z')), '2026-12-13 00:30:00');
});

test('buildText 文案', () => {
  assert.equal(buildText(new Date('2026-12-12T13:00:38Z')), '定时测试：现在是 2026-12-12 21:00:38（北京时间）');
});

test('sendMessage 请求地址/消息体正确，token 只出现在 URL 里', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(okJson), { status: 200 });
  };
  await sendMessage('TOKEN123', { text: 'hi', fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.telegram.org/botTOKEN123/sendMessage');
  assert.deepEqual(JSON.parse(calls[0].init.body), { chat_id: 8849027314, text: 'hi', disable_web_page_preview: true });
});

test('sendMessage 缺 token 直接报错且不发请求', async () => {
  let called = false;
  await assert.rejects(() => sendMessage('', { text: 'x', fetchImpl: async () => ((called = true), new Response('{}')) }), /TG_TOKEN/);
  assert.equal(called, false);
});

test('sendMessage 失败时抛错且错误信息不含 token', async () => {
  const fakeFetch = async () => new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 });
  await assert.rejects(
    () => sendMessage('SECRET_TOKEN', { text: 'x', fetchImpl: fakeFetch }),
    (err) => /HTTP 401/.test(err.message) && !err.message.includes('SECRET_TOKEN'),
  );
});

test('scheduled 使用 event.scheduledTime 并发送到 8849027314', async () => {
  // 用全局 fetch 拦截真实网络
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(okJson), { status: 200 });
  };
  try {
    let waited = null;
    const ctx = { waitUntil: (p) => (waited = p) };
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-12T13:00:00Z') }, { TG_TOKEN: 'T' }, ctx);
    await waited;
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /api\.telegram\.org\/botT\/sendMessage$/);
    assert.equal(calls[0].body.chat_id, 8849027314);
    assert.equal(calls[0].body.text, '定时测试：现在是 2026-12-12 21:00:00（北京时间）');
  } finally {
    globalThis.fetch = origFetch;
  }
});
