// ローカルサーバー（Node.js 18 以上。依存パッケージなし）
// 役割:
//   1. このフォルダの静的配信（index.html / css / js）
//   2. 価格調査の中継: wonder.wisdom-guild.net はブラウザから直接読めない（CORS）ため、
//      ここで HTML を取得して JSON に変換して返す
// カード情報（Scryfall）は従来どおりブラウザから直接取得する。
// 価格調査以外の機能は、このサーバーがなくても静的配信だけで動く。

const http = require('http');
const fs = require('fs');
const path = require('path');
// HTML の解析と URL の組み立ては worker/ と共有する
const wonder = require('./lib/wonder.js');
const { parseResultPage, parseFailure, buildUpstreamUrl, parseSearchQuery, clampMaxPages, pickResolveTargets, resolveRedirect, PAGE_LIMIT } = wonder;

const PORT = Number(process.env.PORT) || 8765;
const PUBLIC_DIR = __dirname;
const USER_AGENT = 'edh-playtest-local-tool/0.1 (personal use)';

// WONDER への負荷配慮: 問い合わせは 2 秒以上間隔を空けて直列に送り、同じ検索は 10 分キャッシュする
const MIN_INTERVAL_MS = 2000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 20000; // 応答が無いまま直列キューを止めないため

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

// ---------- 上流アクセス（直列化 + キャッシュ） ----------

const upstreamCache = new Map();
let upstreamQueue = Promise.resolve();
let lastRequestAt = 0;

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function fetchUpstream(url, opts) {
    const fresh = !!(opts && opts.fresh);
    const hit = upstreamCache.get(url);
    if (!fresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return Promise.resolve(hit.body);

    const task = upstreamQueue.then(async () => {
        const remain = lastRequestAt + MIN_INTERVAL_MS - Date.now();
        if (remain > 0) await wait(remain);
        lastRequestAt = Date.now();
        let body;
        try {
            const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
            if (!res.ok) throw new Error('upstream HTTP ' + res.status);
            body = await res.text();
        } catch (e) {
            if (e && e.name === 'TimeoutError') throw new Error('WONDER が ' + (UPSTREAM_TIMEOUT_MS / 1000) + ' 秒以内に応答しませんでした');
            throw e;
        }
        // 期限切れのエントリをここで捨てる（読むときに TTL を見るだけだと HTML がたまり続ける）
        const now = Date.now();
        for (const [k, v] of upstreamCache) if (now - v.at >= CACHE_TTL_MS) upstreamCache.delete(k);
        upstreamCache.set(url, { at: now, body });
        return body;
    });
    // 1件失敗しても後続を止めない
    upstreamQueue = task.catch(() => {});
    return task;
}

// ---------- API: /api/search ----------

async function handleSearch(url, res) {
    const sp = url.searchParams;
    const q = parseSearchQuery(sp);
    if (!q.card) return sendJson(res, 400, { error: 'card is required' });

    const maxPages = clampMaxPages(sp.get('max_pages'));
    const fresh = sp.get('fresh') === '1'; // キャッシュを使わず取得し直す

    try {
        const first = parseResultPage(await fetchUpstream(buildUpstreamUrl(q, 1), { fresh }));
        if (parseFailure(first, 1)) throw new Error(parseFailure(first, 1));
        const rows = first.rows;
        const totalPages = Math.ceil(first.total / PAGE_LIMIT);
        const pagesToFetch = Math.min(totalPages, maxPages);
        for (let page = 2; page <= pagesToFetch; page++) {
            const more = parseResultPage(await fetchUpstream(buildUpstreamUrl(q, page), { fresh }));
            if (parseFailure(more, page)) throw new Error(parseFailure(more, page));
            rows.push(...more.rows);
        }
        sendJson(res, 200, {
            query: q,
            fetchedAt: Date.now(),
            total: first.total,
            fetched: rows.length,
            truncated: totalPages > pagesToFetch,
            sourceUrl: buildUpstreamUrl(q, 1),
            rows
        });
    } catch (e) {
        sendJson(res, 502, { error: String(e.message || e) });
    }
}

// ---------- API: /api/resolve（売り場リンクの解決） ----------
// WONDER の「売り場」リンクは link.cloud-strix.com のリダイレクトを経由する。
// ショップのページへ直接リンクできるよう、リダイレクト先を辿って返す。
// ショップのサイト自体には触れず、リダイレクトの Location を読むだけ。

const RESOLVE_CONCURRENCY = 4;
const RESOLVE_MAX_URLS = 300;
const resolveCache = new Map();

async function resolveOne(src) {
    if (resolveCache.has(src)) return resolveCache.get(src);
    const result = await resolveRedirect(src, fetch, { userAgent: USER_AGENT });
    if (result) resolveCache.set(src, result);
    return result;
}

async function handleResolve(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'POST only' });
    let body = '';
    try {
        // チャンク境界でマルチバイト文字が壊れないよう、文字列として読む
        req.setEncoding('utf8');
        for await (const chunk of req) {
            body += chunk;
            if (body.length > 256 * 1024) return sendJson(res, 413, { error: 'too large' });
        }
    } catch (e) {
        // 途中で切断された場合など。応答できれば 400 を返し、できなければ何もしない
        if (!res.headersSent) sendJson(res, 400, { error: 'request aborted' });
        return;
    }
    let urls;
    try { urls = JSON.parse(body).urls; } catch (e) { return sendJson(res, 400, { error: 'invalid json' }); }
    const targets = pickResolveTargets(urls, RESOLVE_MAX_URLS);
    if (!targets) return sendJson(res, 400, { error: 'urls must be an array' });

    const out = {};
    let i = 0;
    const worker = async () => {
        while (i < targets.length) {
            const u = targets[i++];
            out[u] = await resolveOne(u);
        }
    };
    await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, targets.length) }, worker));
    sendJson(res, 200, { urls: out });
}

// ---------- 静的配信 ----------

function sendJson(res, status, obj) {
    res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
}

function serveStatic(url, res) {
    let rel;
    try {
        rel = decodeURIComponent(url.pathname);
    } catch (e) {
        // 「/%」のような壊れたパス
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Bad Request');
    }
    if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    // フォルダの外と、.git などの隠しファイルは配信しない
    const inside = file.startsWith(PUBLIC_DIR + path.sep);
    const hidden = path.relative(PUBLIC_DIR, file).split(path.sep).some(seg => seg.startsWith('.'));
    if (!inside || hidden) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Forbidden');
    }
    fs.readFile(file, (err, data) => {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Not Found');
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(data);
    });
}

// 1つのリクエストで例外が出てもサーバーを落とさない（同期の例外も、async の reject も）
function handleRequest(req, res) {
    let url;
    try {
        url = new URL(req.url, 'http://localhost');
    } catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Bad Request');
    }
    if (url.pathname === '/api/search') return handleSearch(url, res);
    if (url.pathname === '/api/resolve') return handleResolve(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    serveStatic(url, res);
}

function createServer() {
    return http.createServer((req, res) => {
        Promise.resolve()
            .then(() => handleRequest(req, res))
            .catch(err => {
                console.error('リクエストの処理に失敗:', err);
                if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
                else res.end();
            });
    });
}

if (require.main === module) {
    createServer().listen(PORT, '127.0.0.1', () => {
        console.log('EDH デッキ構築 ＆ 一人回し: http://127.0.0.1:' + PORT + '/index.html');
    });
}

// テストから確認できるようにする（解析関数は lib/wonder.js のものをそのまま出す）
module.exports = { ...wonder, createServer };
