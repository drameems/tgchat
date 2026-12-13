import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { formatBeijing, buildText, buildManualText, sendMessage, scrubToken } from '../src/index.js';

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
    (err) => /HTTP 401/.test(err.message) && /Unauthorized/.test(err.message) && !err.message.includes('SECRET_TOKEN'),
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

// ---------------- /send 与 POST / ----------------

function withFetch(stub, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = stub;
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      globalThis.fetch = orig;
    });
}

function capLogs(fn) {
  const logs = [];
  const origLog = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.log = origLog;
    })
    .then((v) => {
      void v;
      return logs;
    });
}

test('GET /send 成功：返回 Telegram 原始 JSON、200、日志一行', async () => {
  const tgJson = { ok: true, result: { message_id: 42, chat: { id: 8849027314 } } };
  const calls = [];
  const logs = await capLogs(() =>
    withFetch(
      async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return new Response(JSON.stringify(tgJson), { status: 200 });
      },
      async () => {
        const res = await worker.fetch(new Request('https://tgchat.example.com/send'), { TG_TOKEN: 'TKN' });
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), tgJson);
        assert.equal(calls.length, 1);
        assert.match(calls[0].url, /^https:\/\/api\.telegram\.org\/botTKN\/sendMessage$/);
        assert.equal(calls[0].body.chat_id, 8849027314);
        assert.match(calls[0].body.text, /^手动测试：现在是 \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}（北京时间）$/);
      },
    ),
  );
  assert.deepEqual(logs, ['[tgchat] send result: ok']);
});

test('GET /send 失败：返回 Telegram JSON、502、日志含错误描述', async () => {
  const tgJson = { ok: false, error_code: 400, description: 'Bad Request: chat not found' };
  const logs = await capLogs(() =>
    withFetch(
      async () => new Response(JSON.stringify(tgJson), { status: 400 }),
      async () => {
        const res = await worker.fetch(new Request('https://tgchat.example.com/send'), { TG_TOKEN: 'TKN' });
        assert.equal(res.status, 502);
        assert.deepEqual(await res.json(), tgJson);
      },
    ),
  );
  assert.deepEqual(logs, ['[tgchat] send result: Bad Request: chat not found']);
});

test('GET /send 未配置 TG_TOKEN：502，响应与日志不含伪造内容', async () => {
  const logs = await capLogs(async () => {
    const res = await worker.fetch(new Request('https://tgchat.example.com/send'), {});
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.match(body.description, /TG_TOKEN/);
  });
  assert.deepEqual(logs, ['[tgchat] send result: 缺少环境变量 TG_TOKEN']);
});

test('GET /send 网络异常 / 非 JSON：502 且不含 token', async () => {
  const logs = await capLogs(() =>
    withFetch(
      async (url) => {
        throw new Error('network down ' + url);
      },
      async () => {
        const res = await worker.fetch(new Request('https://tgchat.example.com/send'), { TG_TOKEN: 'SECRET_TKN' });
        assert.equal(res.status, 502);
        const body = await res.json();
        assert.ok(!JSON.stringify(body).includes('SECRET_TKN'));
      },
    ),
  );
  assert.equal(logs.length, 1);
  assert.ok(!logs[0].includes('SECRET_TKN'));

  const logs2 = await capLogs(() =>
    withFetch(
      async () => new Response('<html>bad gateway</html>', { status: 502 }),
      async () => {
        const res = await worker.fetch(new Request('https://tgchat.example.com/send'), { TG_TOKEN: 'TKN' });
        assert.equal(res.status, 502);
        assert.equal((await res.json()).ok, false);
      },
    ),
  );
  assert.match(logs2[0], /^\[tgchat\] send result: Telegram 返回非 JSON/);
});

test('POST / 返回 200 ok；GET / 仍 404', async () => {
  const res = await worker.fetch(new Request('https://tgchat.example.com/', { method: 'POST', body: '{"update_id":1}' }), {});
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
  const g = await worker.fetch(new Request('https://tgchat.example.com/', { method: 'GET' }), {});
  assert.equal(g.status, 404);
});

test('scrubToken 抹掉 token 与 bot<id>:<token>', () => {
  assert.equal(scrubToken('aBOT123:abc def', 'BOT123:abc'), 'a*** def');
  assert.equal(scrubToken('https://api.telegram.org/bot123456:AAH-f_x/sendMessage', 'zzz'), 'https://api.telegram.org/bot***/sendMessage');
});

test('buildManualText 文案', () => {
  assert.equal(buildManualText(new Date('2026-12-12T13:00:38Z')), '手动测试：现在是 2026-12-12 21:00:38（北京时间）');
});
