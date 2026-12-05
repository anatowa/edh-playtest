// WONDER（wonder.wisdom-guild.net）のショップ価格サーチの HTML 解析と、問い合わせ URL の組み立て。
// server.js（ローカルの中継）と worker/（Cloudflare Workers の中継）の両方から使う。
// ここには通信もファイル入出力も書かない（どちらの環境でも同じ結果になるように）。
// CommonJS で書くのは、server.js が require で読み、worker/ は wrangler が取り込むため。

const UPSTREAM = 'https://wonder.wisdom-guild.net/search.php';
const PAGE_LIMIT = 100;
const MAX_PAGES = 5;

// 「売り場」リンクはこのホストのリダイレクトを経由する
const REDIRECT_HOST = 'link.cloud-strix.com';

const LANGS = new Set(['ENG', 'JPN', 'ITA', 'FRA', 'GER', 'CHI', 'ZHO', 'KOR', 'SPA', 'POR', 'RUS', 'UNKNOWN']);
const STATES = new Set(['GM', 'MT', 'NM', 'EX', 'VG', 'GD', 'PR']);

// ---------- HTML 解析 ----------

function decodeEntities(s) {
    return s
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&quot;/g, '"')
        .replace(/&#039;|&apos;/g, '\'')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
}

function stripTags(s) {
    return decodeEntities(s.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

function attr(html, re) {
    const m = html.match(re);
    return m ? decodeEntities(m[1]) : '';
}

// ブラウザで href に使う URL は http(s) だけにする（javascript: などは捨てる）
function httpUrlOnly(url) {
    try {
        const u = new URL(url);
        return (u.protocol === 'http:' || u.protocol === 'https:') ? u.toString() : '';
    } catch (e) {
        return '';
    }
}

// WONDER のショップ価格サーチ（mode=shop）の結果ページを出品の配列に変換する
function parseResultPage(html) {
    const result = { total: 0, rows: [] };
    const h1 = html.match(/<h1>\s*([\d,]+)\s*件のデータがヒットしました/);
    if (h1) result.total = Number(h1[1].replace(/,/g, ''));

    const trRe = /<tr class="col[12]">([\s\S]*?)<\/tr>/g;
    let m;
    while ((m = trRe.exec(html))) {
        const tds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1]);
        if (tds.length < 10) continue;

        const head = tds[0];
        const shopUrl = httpUrlOnly(attr(head, /class="shopname"><a href="([^"]+)"/));
        const shopName = stripTags(attr(head, /class="shopname">([\s\S]*?)<\/span>/) || '');
        const cardUrl = httpUrlOnly(attr(head, /class="cardname"><a href="([^"]+)"/));
        const cardLabel = stripTags(attr(head, /class="cardname">([\s\S]*?)<\/span>/) || '');
        // 「日本語名/英語名」を単独の '/' で分ける（分割カードの '//' は区切りではない）
        const parts = cardLabel.split(/(?<!\/)\/(?!\/)/);
        const nameJa = parts.length === 2 ? parts[0] : '';
        const nameEn = parts.length === 2 ? parts[1] : cardLabel;

        const priceText = stripTags(tds[1]).replace(/[^\d]/g, '');
        const stockText = stripTags(tds[4]);
        const stockNum = stockText.match(/(\d+)/);
        const icons = [...tds[5].matchAll(/title="([^"]*)"/g)].map(x => decodeEntities(x[1]));

        result.rows.push({
            shop: shopName,
            shopId: (shopUrl.match(/\/shop\/(\d+)\//) || [])[1] || '',
            shopUrl,
            cardUrl,
            nameJa,
            nameEn,
            price: priceText ? Number(priceText) : null,
            set: stripTags(tds[2]),
            lang: stripTags(tds[3]),
            stock: stockNum ? Number(stockNum[1]) : 0,
            stockText,
            foil: icons.includes('FOIL'),
            played: icons.includes('プレイド'),
            special: icons.includes('限定仕様'),
            icons,
            state: stripTags(tds[6]),
            buyUrl: httpUrlOnly(attr(tds[7], /href="([^"]+)"/)),
            updatedAt: stripTags(tds[8]),
            checkedAt: stripTags(tds[9])
        });
    }
    return result;
}

// 解析が壊れていないかの検査。件数は読めたのに出品を 1 件も取り出せなければ、WONDER のページの構造が変わった可能性が高い。
// 黙って「出品なし」にすると壊れたことに気づけないので、呼び出し側はこれをエラーにする。問題なければ ''
function parseFailure(result, page) {
    if (result.total > 0 && result.rows.length === 0) {
        return 'WONDER のページを読めませんでした（' + result.total + ' 件あるはずの出品を取り出せません。'
            + (page > 1 ? page + ' ページ目。' : '') + 'WONDER のページの構造が変わった可能性があります）';
    }
    return '';
}

// ---------- 問い合わせの組み立て ----------

function buildUpstreamUrl(q, page) {
    const p = new URLSearchParams();
    p.set('mode', 'shop');
    p.set('card', q.card);
    for (const l of q.langs) p.append('lang[]', l);
    if (q.stateGt) p.set('state_gt', q.stateGt);
    if (q.stateLt) p.set('state_lt', q.stateLt);
    if (q.stateEx) p.set('state_ex', '1');
    if (q.stockOnly) p.set('stock_gt', '1');
    p.set('sort', 'price');
    p.set('sort_op', 'asc');
    p.set('limit', String(PAGE_LIMIT));
    p.set('page', String(page));
    return UPSTREAM + '?' + p.toString();
}

// クエリ文字列を検証して検索条件にする（不正な値は捨てる）
function parseSearchQuery(sp) {
    return {
        card: (sp.get('card') || '').trim(),
        langs: (sp.get('lang') || '').split(',').map(s => s.trim()).filter(s => LANGS.has(s)),
        stateGt: STATES.has(sp.get('state_gt')) ? sp.get('state_gt') : '',
        stateLt: STATES.has(sp.get('state_lt')) ? sp.get('state_lt') : '',
        stateEx: sp.get('state_ex') === '1',
        stockOnly: sp.get('stock_only') !== '0'
    };
}

// max_pages の指定を 1〜MAX_PAGES に丸める（未指定・不正なら MAX_PAGES）
function clampMaxPages(value) {
    return Math.min(MAX_PAGES, Math.max(1, Number(value) || MAX_PAGES));
}

// /api/resolve に渡された URL のうち、辿ってよいもの（http(s) で、リダイレクトのホスト）を重複なく返す
function pickResolveTargets(urls, max) {
    if (!Array.isArray(urls)) return null;
    return [...new Set(urls.filter(u => {
        try { return typeof u === 'string' && httpUrlOnly(u) !== '' && new URL(u).hostname === REDIRECT_HOST; } catch (e) { return false; }
    }))].slice(0, max);
}

// 「売り場」リンクのリダイレクトを辿り、ショップの URL（http(s)）を返す。辿れなければ null。
// fetchImpl: 環境の fetch（Node / Workers）。ショップのサイト自体には触れず、Location を読むだけ。
async function resolveRedirect(src, fetchImpl, opts) {
    const maxHops = (opts && opts.maxHops) || 6;
    const timeoutMs = (opts && opts.timeoutMs) || 10000;
    const userAgent = (opts && opts.userAgent) || '';
    let cur = src;
    try {
        for (let hop = 0; hop < maxHops; hop++) {
            const r = await fetchImpl(cur, {
                method: 'GET',
                redirect: 'manual',
                headers: userAgent ? { 'User-Agent': userAgent } : {},
                signal: AbortSignal.timeout(timeoutMs)
            });
            const loc = r.headers.get('location');
            try { if (r.body) await r.body.cancel(); } catch (e) { /* 読み捨てに失敗しても続ける */ }
            if (r.status < 300 || r.status >= 400 || !loc) return null;
            const next = new URL(loc, cur);
            if (next.hostname !== REDIRECT_HOST) return httpUrlOnly(next.toString()) || null;
            cur = next.toString();
        }
    } catch (e) {
        return null;
    }
    return null;
}

module.exports = {
    UPSTREAM, PAGE_LIMIT, MAX_PAGES, REDIRECT_HOST, LANGS, STATES,
    decodeEntities, stripTags, httpUrlOnly, parseResultPage,
    buildUpstreamUrl, parseSearchQuery, clampMaxPages, pickResolveTargets, resolveRedirect, parseFailure
};
