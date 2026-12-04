// 価格調査の中継（Cloudflare Workers 版）。
// GitHub Pages などの静的な公開サイトからは server.js を動かせないので、同じ /api/search と /api/resolve をここで提供する。
// 応答の形式は server.js と同じにして、画面側（js/price-search-ui.js）は接続先を切り替えるだけで済むようにしている。
//
// 守っていること:
//   - 合い言葉（PRICE_TOKEN）が合わない要求は何もせず 401 を返す。URL を知られても他人は使えない
//   - ブラウザからの要求は ALLOWED_ORIGINS の発信元だけ受け付ける（CORS）
//   - 通信する相手は WONDER と、売り場リンクのリダイレクト先（link.cloud-strix.com）に固定。利用者が渡した URL をそのまま開くことはしない
//   - WONDER への問い合わせは 2 秒以上間隔を空け、同じ検索は 10 分キャッシュする（同じインスタンス内では直列化して守る。
//     Workers は要求ごとに別のインスタンスで動くこともあるので、カード間の 2 秒待ちは画面側でも行う）

import {
    parseResultPage, buildUpstreamUrl, parseSearchQuery, clampMaxPages, pickResolveTargets, resolveRedirect, PAGE_LIMIT
} from '../../lib/wonder.js';

const USER_AGENT = 'edh-playtest-price-relay/0.1 (personal use)';
const MIN_INTERVAL_MS = 2000;
const CACHE_TTL_S = 10 * 60;
const UPSTREAM_TIMEOUT_MS = 20000;
const RESOLVE_CONCURRENCY = 4;
const RESOLVE_MAX_URLS = 300;
const RESOLVE_BODY_LIMIT = 256 * 1024;
const RESOLVE_CACHE_MAX = 2000; // 売り場リンクの解決結果を覚えておく上限（インスタンスが長生きしても増え続けないように）

export default {
    fetch(request, env, ctx) {
        return handleRequest(request, env, ctx);
    }
};

// ---------- 入口 ----------

export async function handleRequest(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const allowed = allowedOrigins(env);
    const originOk = !origin || allowed.includes(origin);
    const cors = corsHeaders(origin, originOk);

    // プリフライト。許可しない発信元には CORS ヘッダーを付けない（ブラウザ側で失敗する）
    if (request.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });

    let url;
    try { url = new URL(request.url); } catch (e) { return json({ error: 'bad request' }, 400, cors); }
    if (url.pathname !== '/api/search' && url.pathname !== '/api/resolve') return json({ error: 'not found' }, 404, cors);

    if (!env.PRICE_TOKEN) return json({ error: 'PRICE_TOKEN が設定されていません（wrangler secret put PRICE_TOKEN）' }, 500, cors);
    if (!safeEqual(request.headers.get('X-Price-Token') || '', env.PRICE_TOKEN)) return json({ error: 'unauthorized' }, 401, cors);
    if (!originOk) return json({ error: 'origin not allowed' }, 403, cors);

    try {
        if (url.pathname === '/api/search') return await handleSearch(url, ctx, cors);
        return await handleResolve(request, cors);
    } catch (e) {
        return json({ error: String(e && e.message || e) }, 502, cors);
    }
}

function allowedOrigins(env) {
    return String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
}

function corsHeaders(origin, originOk) {
    const h = { 'Vary': 'Origin' };
    if (origin && originOk) {
        h['Access-Control-Allow-Origin'] = origin;
        h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
        h['Access-Control-Allow-Headers'] = 'Content-Type, X-Price-Token';
        h['Access-Control-Max-Age'] = '86400';
    }
    return h;
}

function json(obj, status, cors) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors }
    });
}

// 合い言葉の比較。長さや一致位置で処理時間が変わらないようにする
function safeEqual(a, b) {
    const enc = new TextEncoder();
    const x = enc.encode(String(a));
    const y = enc.encode(String(b));
    let diff = x.length ^ y.length;
    for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
    return diff === 0;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ---------- WONDER への問い合わせ（間隔 + キャッシュ） ----------

// 同じインスタンスに同時に来た要求を順番に処理するための連鎖（server.js の upstreamQueue と同じ仕組み）。
// これが無いと、同時に来た 2 要求が同じ lastRequestAt から待ち時間を計算して、同時に WONDER へ送ってしまう
let upstreamQueue = Promise.resolve();
let lastRequestAt = 0;

async function fetchUpstream(url, fresh, ctx) {
    const cache = globalThis.caches ? caches.default : null;
    const key = new Request(url, { method: 'GET' });
    if (!fresh && cache) {
        const hit = await cache.match(key);
        if (hit) return hit.text();
    }

    const task = upstreamQueue.then(async () => {
        const remain = lastRequestAt + MIN_INTERVAL_MS - Date.now();
        if (remain > 0) await sleep(remain);
        lastRequestAt = Date.now();
        try {
            const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
            if (!res.ok) throw new Error('upstream HTTP ' + res.status);
            return await res.text();
        } catch (e) {
            if (e && e.name === 'TimeoutError') throw new Error('WONDER が ' + (UPSTREAM_TIMEOUT_MS / 1000) + ' 秒以内に応答しませんでした');
            throw e;
        }
    });
    // 失敗しても連鎖は止めない（次の要求は進める）
    upstreamQueue = task.catch(() => {});
    const body = await task;

    if (cache) {
        const stored = new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=' + CACHE_TTL_S } });
        // 応答を待たせずにキャッシュへ入れる
        if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, stored));
        else await cache.put(key, stored);
    }
    return body;
}

// ---------- /api/search ----------

async function handleSearch(url, ctx, cors) {
    const sp = url.searchParams;
    const q = parseSearchQuery(sp);
    if (!q.card) return json({ error: 'card is required' }, 400, cors);
    const maxPages = clampMaxPages(sp.get('max_pages'));
    const fresh = sp.get('fresh') === '1';

    const first = parseResultPage(await fetchUpstream(buildUpstreamUrl(q, 1), fresh, ctx));
    const rows = first.rows;
    const totalPages = Math.ceil(first.total / PAGE_LIMIT);
    const pagesToFetch = Math.min(totalPages, maxPages);
    for (let page = 2; page <= pagesToFetch; page++) {
        const more = parseResultPage(await fetchUpstream(buildUpstreamUrl(q, page), fresh, ctx));
        rows.push(...more.rows);
    }
    return json({
        query: q,
        fetchedAt: Date.now(),
        total: first.total,
        fetched: rows.length,
        truncated: totalPages > pagesToFetch,
        sourceUrl: buildUpstreamUrl(q, 1),
        rows
    }, 200, cors);
}

// ---------- /api/resolve ----------

const resolveCache = new Map();

// ボディを上限まで読む（server.js と同じく、全部を読み込んでから検査しない）。超えたら null
async function readBodyLimited(request, limit) {
    const declared = Number(request.headers.get('content-length'));
    if (declared > limit) return null;
    if (!request.body) return '';
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) { try { await reader.cancel(); } catch (e) { /* 打ち切り */ } return null; }
        chunks.push(value);
    }
    const all = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) { all.set(c, off); off += c.byteLength; }
    return new TextDecoder().decode(all);
}

async function handleResolve(request, cors) {
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405, cors);
    const text = await readBodyLimited(request, RESOLVE_BODY_LIMIT);
    if (text == null) return json({ error: 'too large' }, 413, cors);
    let urls;
    try { urls = JSON.parse(text).urls; } catch (e) { return json({ error: 'invalid json' }, 400, cors); }
    const targets = pickResolveTargets(urls, RESOLVE_MAX_URLS);
    if (!targets) return json({ error: 'urls must be an array' }, 400, cors);

    const out = {};
    let i = 0;
    const worker = async () => {
        while (i < targets.length) {
            const u = targets[i++];
            if (!resolveCache.has(u)) {
                const r = await resolveRedirect(u, fetch, { userAgent: USER_AGENT });
                if (r) {
                    // 上限を超えたら古いものから捨てる（Map は追加順を保つ）
                    if (resolveCache.size >= RESOLVE_CACHE_MAX) resolveCache.delete(resolveCache.keys().next().value);
                    resolveCache.set(u, r);
                }
            }
            out[u] = resolveCache.get(u) || null;
        }
    };
    await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, targets.length) }, worker));
    return json({ urls: out }, 200, cors);
}
