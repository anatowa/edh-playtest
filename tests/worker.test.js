// worker/src/index.js: 合言葉と発信元の検査、入力の検証のテスト（WONDER には接続しない）
const test = require('node:test');
const assert = require('node:assert/strict');

const env = { PRICE_TOKEN: 'secret-token', ALLOWED_ORIGINS: 'https://anatowa.github.io, http://127.0.0.1:8765' };
const ctx = { waitUntil() {} };
const SITE = 'https://anatowa.github.io';

async function call(path, opts) {
    const { handleRequest } = await import('../worker/src/index.js');
    const headers = Object.assign({}, (opts && opts.headers) || {});
    const req = new Request('https://relay.example' + path, { method: (opts && opts.method) || 'GET', headers, body: opts && opts.body });
    return handleRequest(req, Object.assign({}, env, (opts && opts.env) || {}), ctx);
}

test('プリフライト: 許可した発信元だけ CORS ヘッダーを返す', async () => {
    const ok = await call('/api/search', { method: 'OPTIONS', headers: { Origin: SITE } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), SITE);
    assert.match(ok.headers.get('Access-Control-Allow-Headers'), /X-Price-Token/);

    const ng = await call('/api/search', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    assert.equal(ng.status, 403);
    assert.equal(ng.headers.get('Access-Control-Allow-Origin'), null);
});

test('合言葉が無い・違うときは 401 で何もしない', async () => {
    assert.equal((await call('/api/search?card=x', { headers: { Origin: SITE } })).status, 401);
    assert.equal((await call('/api/search?card=x', { headers: { Origin: SITE, 'X-Price-Token': 'wrong' } })).status, 401);
    assert.equal((await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', headers: { Origin: SITE } })).status, 401);
    // 長さだけ同じでも通らない
    assert.equal((await call('/api/search?card=x', { headers: { Origin: SITE, 'X-Price-Token': 'secret-tokeN' } })).status, 401);
});

test('合言葉が未設定なら 500 で知らせる', async () => {
    const res = await call('/api/search?card=x', { headers: { 'X-Price-Token': 'secret-token' }, env: { PRICE_TOKEN: '' } });
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /PRICE_TOKEN/);
});

test('合言葉が合っても許可しない発信元は 403', async () => {
    const res = await call('/api/search?card=x', { headers: { Origin: 'https://evil.example', 'X-Price-Token': 'secret-token' } });
    assert.equal(res.status, 403);
});

test('入力の検証: card なし・壊れた JSON・知らないパス', async () => {
    const auth = { 'X-Price-Token': 'secret-token', Origin: SITE };
    const noCard = await call('/api/search', { headers: auth });
    assert.equal(noCard.status, 400);
    assert.equal(noCard.headers.get('Access-Control-Allow-Origin'), SITE, 'エラー応答にも CORS ヘッダーを付ける');
    assert.equal((await call('/api/resolve', { method: 'POST', body: '{bad', headers: auth })).status, 400);
    assert.equal((await call('/api/resolve', { method: 'POST', body: '{"urls":"x"}', headers: auth })).status, 400);
    assert.equal((await call('/api/resolve', { method: 'GET', headers: auth })).status, 405);
    assert.equal((await call('/other', { headers: auth })).status, 404);
    // Origin ヘッダーの無い要求（curl など）は合言葉だけで通す
    const curl = await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', headers: { 'X-Price-Token': 'secret-token' } });
    assert.equal(curl.status, 200);
    assert.deepEqual(await curl.json(), { urls: {} });
});

test('/api/resolve: リダイレクトのホスト以外の URL は辿らない', async () => {
    const res = await call('/api/resolve', {
        method: 'POST',
        body: JSON.stringify({ urls: ['https://shop.example/item/1', 'javascript:alert(1)', 'not a url', 'ftp://link.cloud-strix.com/x', 42] }),
        headers: { 'X-Price-Token': 'secret-token' }
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { urls: {} });
});

test('/api/resolve: 大きすぎるボディは読み切らずに 413', async () => {
    const auth = { 'X-Price-Token': 'secret-token' };
    const declared = await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', headers: Object.assign({ 'Content-Length': String(10 * 1024 * 1024) }, auth) });
    assert.equal(declared.status, 413, 'Content-Length だけで判断できるものは先に弾く');
    const big = await call('/api/resolve', { method: 'POST', body: '{"urls":["' + 'x'.repeat(300 * 1024) + '"]}', headers: auth });
    assert.equal(big.status, 413);
});

test('/api/search: 同時に来た要求も WONDER へは 2 秒以上空けて順番に送る', async () => {
    const realFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url) => {
        calls.push({ url: String(url), at: Date.now() });
        return new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    };
    try {
        const auth = { 'X-Price-Token': 'secret-token' };
        const [a, b] = await Promise.all([
            call('/api/search?card=a', { headers: auth }),
            call('/api/search?card=b', { headers: auth })
        ]);
        assert.equal(a.status, 200);
        assert.equal(b.status, 200);
        assert.equal(calls.length, 2);
        assert.ok(calls[1].at - calls[0].at >= 1900, '2 件目は 1 件目から 2 秒空く: ' + (calls[1].at - calls[0].at) + 'ms');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('レート制限: IP ごとの上限は合言葉の検査より前、全体の上限は合言葉が合ったときだけ', async () => {
    const limiter = (success) => ({ calls: 0, async limit() { this.calls++; return { success }; } });
    // IP ごとの上限に当たると、合言葉が無くても 429（合言葉なしの連打で無料枠を使い切られない）
    const ipFull = limiter(false), globalA = limiter(true);
    const res = await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', env: { RATE_LIMITER: ipFull, RATE_LIMITER_GLOBAL: globalA } });
    assert.equal(res.status, 429);
    assert.equal(globalA.calls, 0, '全体の上限は見ない');
    // 合言葉が違う要求は全体の上限を消費しない（合言葉を知らない人の連打で利用者が締め出されない）
    const ipOk = limiter(true), globalB = limiter(true);
    const bad = await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', headers: { 'X-Price-Token': 'wrong' }, env: { RATE_LIMITER: ipOk, RATE_LIMITER_GLOBAL: globalB } });
    assert.equal(bad.status, 401);
    assert.equal(globalB.calls, 0);
    // 合言葉が合えば全体の上限も見て、超えていれば 429
    const globalFull = limiter(false);
    const ok = await call('/api/resolve', { method: 'POST', body: '{"urls":[]}', headers: { 'X-Price-Token': 'secret-token' }, env: { RATE_LIMITER: limiter(true), RATE_LIMITER_GLOBAL: globalFull } });
    assert.equal(ok.status, 429);
    assert.equal(globalFull.calls, 1);
});

test('/api/search: 同じ検索は 10 分のあいだメモリから返し、WONDER へは送らない（fresh=1 なら送る）', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('<html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }); };
    try {
        const auth = { 'X-Price-Token': 'secret-token' };
        assert.equal((await call('/api/search?card=memo', { headers: auth })).status, 200);
        assert.equal((await call('/api/search?card=memo', { headers: auth })).status, 200);
        assert.equal(calls, 1, '2 回目はキャッシュから返す');
        assert.equal((await call('/api/search?card=memo&fresh=1', { headers: auth })).status, 200);
        assert.equal(calls, 2, 'fresh=1 は取得し直す');
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('/api/search: 件数があるのに出品を取り出せないページは 502 で知らせる（黙って「出品なし」にしない）', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('<html><body><h1>12件のデータがヒットしました</h1><p>構造が変わった</p></body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    try {
        const res = await call('/api/search?card=broken-page', { headers: { 'X-Price-Token': 'secret-token' } });
        assert.equal(res.status, 502);
        assert.match((await res.json()).error, /読めませんでした/);
    } finally {
        globalThis.fetch = realFetch;
    }
});
