// 価格調査画面の表示と操作。
// サーバー（server.js の /api/search）から取得した出品一覧を price-search.js で集計し、
//  - ショップ比較: カード × ショップのマトリクス
//  - 最安の買い方: 店ごとの購入リスト、カード別の最安、1 店にまとめる場合
//  - カード別詳細: 出品一覧（並び替え可）
// を表示する。入力・条件・結果は localStorage に保存して次回に復元する。
// カード名にカーソルを乗せると Scryfall の画像をポップオーバーで出す（問い合わせは scryfallSearch 経由）。

const PRICE_LS = {
    cards: 'edh_price_cards',
    options: 'edh_price_options',
    results: 'edh_price_results',
    images: 'edh_price_images_v1',
    relay: 'edh_price_relay'
};
const PRICE_RELAY_INTERVAL_MS = 2000; // 中継サーバー経由のとき、カード間で空ける間隔（WONDER への負荷配慮を画面側でも守る）
const PRICE_NO_SHIPPING = '<span class="tag note">送料は含みません</span>';
const PRICE_OLD_MS = 6 * 60 * 60 * 1000; // 取得から 6 時間以上たった結果は目立たせる
const PRICE_SAVE_ROWS = 60; // 結果を保存するときの 1 カードあたりの出品数（デッキ全体でも localStorage に収まるように）

// 画面全体の状態
const priceState = {
    entries: [],            // { req:{name,qty}, data, offers, error, sort:{key,dir}, bestFill, runnerUp }
    opt: null,
    plan: null,
    tab: 'matrix',
    matrix: { count: 8, completeOnly: false }, // ショップ比較の表示設定
    direct: new Map(),      // WONDER の売り場リンク → ショップの直接 URL
    shopHome: new Map(),    // ショップ名 → ショップのトップページ URL
    linksPending: false,    // 直接 URL を取得中か
    fetchedAt: null,        // 表示中の結果を WONDER から取得した時刻
    resultCards: '',        // 表示中の結果を調べたときのカードリスト
    running: false
};

function priceEl(id) {
    return document.getElementById(id);
}

function priceAll(sel, root) {
    return [...(root || document).querySelectorAll(sel)];
}

// ---------- 検索条件 ----------

function readPriceOptions() {
    const checked = document.querySelector('#priceLangs input:checked');
    const lang = checked ? checked.value : '';
    return {
        langs: lang ? [lang] : [],
        lang,
        stateGt: priceEl('priceStateGt').value,
        stateLt: priceEl('priceStateLt').value,
        stateEx: priceEl('priceStateEx').checked,
        stockOnly: priceEl('priceStockOnly').checked,
        noFoil: priceEl('priceNoFoil').checked,
        noPlayed: priceEl('priceNoPlayed').checked,
        noSpecial: priceEl('priceNoSpecial').checked,
        showCount: Number(priceEl('priceShowCount').value)
    };
}

function writePriceOptions(o) {
    const radio = document.querySelector('#priceLangs input[value="' + (o.lang == null ? 'JPN' : o.lang) + '"]');
    if (radio) radio.checked = true;
    priceEl('priceStateGt').value = o.stateGt == null ? 'NM' : o.stateGt;
    priceEl('priceStateLt').value = o.stateLt || '';
    priceEl('priceStateEx').checked = !!o.stateEx;
    priceEl('priceStockOnly').checked = o.stockOnly !== false;
    priceEl('priceNoFoil').checked = !!o.noFoil;
    priceEl('priceNoPlayed').checked = !!o.noPlayed;
    priceEl('priceNoSpecial').checked = !!o.noSpecial;
    priceEl('priceShowCount').value = String(o.showCount == null ? 10 : o.showCount);
}

// ---------- 接続先（同じサーバーの /api か、中継サーバーか） ----------

// 公開サイト（GitHub Pages）では server.js が無いので、Cloudflare Workers の中継（worker/）を URL と合い言葉で指定して使う
function readPriceRelay() {
    const url = priceEl('priceRelayUrl').value.trim().replace(/\/+$/, '');
    return { url: isPriceHttpUrl(url) ? url : '', token: priceEl('priceRelayToken').value };
}

function writePriceRelay(r) {
    priceEl('priceRelayUrl').value = (r && r.url) || '';
    priceEl('priceRelayToken').value = (r && r.token) || '';
}

// 接続先を示す文を更新する
function renderPriceRelayState() {
    const el = priceEl('priceRelayState');
    if (!el) return;
    const relay = readPriceRelay();
    const rawUrl = priceEl('priceRelayUrl').value.trim();
    if (rawUrl && !relay.url) { el.textContent = 'URL は http(s) で始まる形で入れてください'; el.classList.add('bad'); return; }
    el.classList.remove('bad');
    if (relay.url) el.textContent = 'いまの接続先: ' + priceHostOf(relay.url) + (relay.token ? '' : '（合い言葉が未入力）');
    else el.textContent = 'いまの接続先: このサイトと同じサーバーの /api（npm start）';
}

// 中継サーバーの設定に問題があれば、その説明文を返す（問題なければ ''）。検索の前と各要求の前に使う
function priceRelayProblem() {
    const rawUrl = priceEl('priceRelayUrl').value.trim();
    const relay = readPriceRelay();
    if (rawUrl && !relay.url) return '中継サーバーの URL は http(s) で始まる形で入れてください（' + rawUrl + '）';
    if (relay.url && !relay.token) return '中継サーバーの合い言葉が未入力です';
    return '';
}

// /api/... への問い合わせ。中継サーバーが設定されていればそちらへ送り、合い言葉を付ける
async function priceApiFetch(path, init) {
    const problem = priceRelayProblem();
    if (problem) throw new Error(problem);
    const relay = readPriceRelay();
    const opts = Object.assign({}, init || {});
    opts.headers = Object.assign({}, (init && init.headers) || {});
    if (relay.url) opts.headers['X-Price-Token'] = relay.token;
    let res;
    try {
        res = await fetch(relay.url + path, opts);
    } catch (e) {
        throw new Error(relay.url
            ? '中継サーバーに接続できません。URL を確認してください（' + priceHostOf(relay.url) + '）'
            : 'サーバーに接続できません。npm start で起動してください');
    }
    // 静的配信だけのサーバーでは /api が無く、JSON 以外（404 ページ）が返る。
    // 中継では Cloudflare 自体が HTML のエラーページ（522 や 1101 など）を返すこともあるので、URL の誤りと区別できるように状態も添える
    if (!/json/.test(res.headers.get('content-type') || '')) {
        if (!relay.url) throw new Error('この環境では価格調査に npm start で起動するサーバーか、「公開サイトで使う（中継サーバー）」の設定が必要です');
        throw new Error(res.status >= 500
            ? '中継サーバー側でエラーが起きています（HTTP ' + res.status + '）。しばらくしてからやり直してください'
            : '中継サーバーの URL が正しくないようです（HTTP ' + res.status + '、JSON が返りません）');
    }
    if (res.status === 401) throw new Error('中継サーバーの合い言葉が違います');
    if (res.status === 403) throw new Error('中継サーバーがこのサイトからの利用を許可していません（ALLOWED_ORIGINS）');
    // 中継は /api/... 以外に JSON の 404 を返す。URL にパスが付いているとここに来る
    if (res.status === 404 && relay.url) throw new Error('中継サーバーの URL が正しくないようです。https://〜.workers.dev のようにドメインだけを入れてください');
    return res;
}

// ---------- 取得 ----------

let priceLastFetchAt = 0;

async function fetchPriceCard(name, opt, fresh) {
    const p = new URLSearchParams({ card: name });
    if (fresh) p.set('fresh', '1');
    if (opt.langs.length) p.set('lang', opt.langs.join(','));
    if (opt.stateGt) p.set('state_gt', opt.stateGt);
    if (opt.stateLt) p.set('state_lt', opt.stateLt);
    if (opt.stateEx) p.set('state_ex', '1');
    p.set('stock_only', opt.stockOnly ? '1' : '0');
    // 中継サーバーは要求ごとに別々に動くので、カード間の間隔はここで空ける（server.js は自分で直列化する）。
    // 前の応答を受け取ってから 2 秒空ける（要求の開始基準だと、複数ページのカードの直後に間隔が詰まる）
    if (readPriceRelay().url) {
        const wait = priceLastFetchAt + PRICE_RELAY_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
    }
    let res;
    try {
        res = await priceApiFetch('/api/search?' + p.toString());
    } finally {
        priceLastFetchAt = Date.now();
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
}

// ---------- 描画: 共通部品 ----------

function priceTagsHtml(r) {
    let s = '';
    if (r.foil) s += '<span class="tag foil">FOIL</span>';
    if (r.played) s += '<span class="tag played">プレイド</span>';
    if (r.special) s += '<span class="tag special">限定仕様</span>';
    return s;
}

// カード名: マウスオーバーで画像ポップオーバーを出す
function priceCardName(name) {
    return '<span class="price-card-name" data-card="' + escapeHtml(name) + '" tabindex="0">' + escapeHtml(name) + '</span>';
}

function priceCardTitle(e) {
    const o = e.offers[0];
    if (o && o.nameJa && o.nameEn && o.nameJa !== e.req.name && o.nameEn !== e.req.name) {
        return priceCardName(e.req.name) + ' <span class="muted">(' + escapeHtml(o.nameJa) + ' / ' + escapeHtml(o.nameEn) + ')</span>';
    }
    if (o && o.nameJa && o.nameEn) {
        const other = o.nameJa === e.req.name ? o.nameEn : o.nameJa;
        return priceCardName(e.req.name) + ' <span class="muted">(' + escapeHtml(other) + ')</span>';
    }
    return priceCardName(e.req.name);
}

function priceShopLink(name, url) {
    const href = priceState.shopHome.get(name) || url;
    return isPriceHttpUrl(href)
        ? '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener" title="' + escapeHtml(priceHostOf(href)) + '">' + escapeHtml(name) + '</a>'
        : escapeHtml(name);
}

// 売り場リンク: 直接 URL が分かっていればそれを、まだなら WONDER 経由のリンクを使う
function priceBuyLink(url, label, cls) {
    if (!url) return '';
    const href = priceState.direct.get(url) || url;
    if (!isPriceHttpUrl(href)) return '';
    return '<a class="' + (cls || 'secondary-btn small') + '" href="' + escapeHtml(href) + '" target="_blank" rel="noopener" title="' + escapeHtml(priceHostOf(href)) + '">' + label + '</a>';
}

// 結果に出てくる売り場リンクの直接 URL をサーバー経由でまとめて取得し、表示を更新する
async function resolvePriceLinks() {
    const p = priceState.plan;
    if (!p) return;
    const urls = new Set();
    for (const sh of p.shops) for (const f of sh.fills.values()) for (const pk of f.picks || []) if (pk.offer.buyUrl) urls.add(pk.offer.buyUrl);
    for (const su of p.plan.shopsUsed) for (const it of su.items) if (it.offer.buyUrl) urls.add(it.offer.buyUrl);
    const todo = [...urls].filter(u => !priceState.direct.has(u));
    if (!todo.length) return;

    priceState.linksPending = true;
    renderPriceMatrix(p);
    try {
        const res = await priceApiFetch('/api/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ urls: todo }) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        for (const [src, dst] of Object.entries(json.urls || {})) if (dst) priceState.direct.set(src, dst);
        for (const e of priceState.entries) for (const o of e.offers) {
            const d = priceState.direct.get(o.buyUrl);
            if (d && !priceState.shopHome.has(o.shop)) priceState.shopHome.set(o.shop, priceShopHomeFrom(d));
        }
    } catch (err) {
        console.warn('売り場リンクの解決に失敗:', err);
    } finally {
        priceState.linksPending = false;
    }
    if (priceState.plan === p) { renderPricePlan(p); renderPriceMatrix(p); rerenderPriceDetails(); }
}

// ---------- 描画: KPI と結論 ----------

function renderPriceKpis(plan) {
    const { split, bestShop, cardsCount, valid } = plan;
    const okCards = valid.filter(e => e.bestFill && e.bestFill.complete).length;
    const extra = bestShop && !split.shortage ? bestShop.total - split.total : null;
    const shopNames = plan.plan.shopsUsed.map(su => su.shop);
    // 在庫不足と取得エラーは別の注記にする
    const note = split.shortage ? '一部不足' : split.errors ? split.errors + ' 種未取得' : '';
    priceEl('priceKpis').innerHTML = `
        <div class="kpi accent">
            <div class="k">最安合計（バラ買い）</div>
            <div class="v">${formatYen(split.total)}${note ? ' <span class="sub">' + note + '</span>' : ''}</div>
            <div class="d">商品代のみ ・ 送料は含みません</div>
        </div>
        <div class="kpi">
            <div class="k">購入先</div>
            <div class="v">${plan.plan.shopsUsed.length}<span class="sub"> 店</span><span class="sub"> ・ ${split.filled} 枚</span></div>
            <div class="d wrap" title="${escapeHtml(shopNames.join('、'))}">${shopNames.map(escapeHtml).join('、') || '—'}</div>
        </div>
        <div class="kpi">
            <div class="k">1 店にまとめる場合</div>
            <div class="v">${bestShop ? formatYen(bestShop.total) : '—'}</div>
            <div class="d">${bestShop ? escapeHtml(bestShop.shop) + (extra != null ? (extra === 0 ? ' ・ 同額' : ' ・ +' + formatYen(extra)) : '') : '全種が揃う店なし'}</div>
        </div>
        <div class="kpi">
            <div class="k">揃うカード</div>
            <div class="v">${okCards}<span class="sub"> / ${cardsCount} 種</span></div>
            <div class="d">${valid.reduce((n, e) => n + e.offers.length, 0).toLocaleString('ja-JP')} 件の出品を比較</div>
        </div>`;

    const v = priceEl('priceVerdict');
    v.className = 'verdict ' + plan.verdict.kind;
    v.innerHTML = '<span class="ico">' + (plan.verdict.kind === 'good' ? '✅' : '⚠️') + '</span><p>' + escapeHtml(plan.verdict.text) + '</p>';
}

// ---------- 描画: 最安の買い方 ----------

function renderPricePlan(p) {
    const { plan, split, shops } = p;
    const box = priceEl('priceTabPlan');
    if (!p.valid.length) {
        box.innerHTML = '<div class="panel"><div class="empty">価格を取得できたカードがありません。</div></div>';
        return;
    }

    // 店ごとの購入リスト
    const shopCards = plan.shopsUsed.map((su, i) => {
        const rows = su.items.map(it => `<tr>
                <td class="wrap"><strong>${priceCardName(it.entry.req.name)}</strong><div class="muted small-note">${escapeHtml(it.offer.set || '')} ${escapeHtml(priceLangLabel(it.offer.lang))} ${escapeHtml(it.offer.state || '')} ${it.offer.foil ? 'FOIL' : ''}</div></td>
                <td class="num">${it.take}</td>
                <td class="num">${formatYen(it.offer.price)}</td>
                <td class="num price">${formatYen(it.take * it.offer.price)}</td>
                <td>${priceBuyLink(it.offer.buyUrl, '売り場')}</td>
            </tr>`).join('');
        return `<div class="plan-shop">
            <div class="plan-shop-head">
                <span class="step">${i + 1}</span>
                <h3>${priceShopLink(su.shop, su.shopUrl)}</h3>
                <span class="muted">${su.items.reduce((n, it) => n + it.take, 0)} 枚</span>
                <span class="plan-shop-total">${formatYen(su.subtotal)}</span>
            </div>
            <div class="table-wrap"><table>
                <thead><tr><th>カード</th><th class="num">枚数</th><th class="num">単価</th><th class="num">小計</th><th></th></tr></thead>
                <tbody>${rows}</tbody>
            </table></div>
        </div>`;
    }).join('');

    // カード別の最安
    const rows = priceSummaryRows(priceState.entries);
    const statusTag = (r) => ({
        ok: '',
        partial: '<span class="tag ng">' + r.filled + '/' + r.qty + ' 枚のみ</span>',
        none: '<span class="tag ng">出品なし</span>',
        error: '<span class="tag err">エラー</span>'
    }[r.status]);
    const cardRows = rows.map(r => `<tr>
            <td class="wrap"><strong>${priceCardName(r.name)}</strong>${r.nameEn && r.nameEn !== r.name ? '<div class="muted small-note">' + escapeHtml(r.nameJa) + ' / ' + escapeHtml(r.nameEn) + '</div>' : ''} ${statusTag(r)}</td>
            <td class="num">${r.qty}</td>
            <td class="num">${r.unit != null ? '<span class="price">' + formatYen(r.unit) + '</span>' : '<span class="muted">—</span>'}</td>
            <td class="num">${r.subtotal ? formatYen(r.subtotal) : '<span class="muted">—</span>'}</td>
            <td>${r.shops.length ? escapeHtml(r.shops.join('・')) : (r.error ? '<span class="bad">' + escapeHtml(r.error) + '</span>' : '<span class="muted">—</span>')}</td>
            <td class="muted">${[r.set, r.lang, r.state].filter(Boolean).map(escapeHtml).join(' / ')}</td>
            <td class="num">${r.runnerUp ? '<span class="' + (r.runnerUp.diff === 0 ? 'muted' : '') + '">' + (r.runnerUp.diff === 0 ? '同額' : '+' + formatYen(r.runnerUp.diff)) + '</span> <span class="muted small-note">' + escapeHtml(r.runnerUp.shop) + '</span>' : '<span class="muted">—</span>'}</td>
            <td class="num">${r.hits.toLocaleString('ja-JP')}</td>
        </tr>`).join('');

    // 1 店にまとめる場合
    const complete = shops.filter(sh => sh.complete).slice(0, 5);
    const oneShop = complete.length ? `<div class="table-wrap"><table>
            <thead><tr><th>ショップ</th><th class="num">合計（商品代）</th><th class="num">最安との差</th></tr></thead>
            <tbody>${complete.map(sh => `<tr>
                <td>${priceShopLink(sh.shop, sh.shopUrl)}</td>
                <td class="num price">${formatYen(sh.total)}</td>
                <td class="num">${sh.total - split.total === 0 ? '<span class="good">同額</span>' : '+' + formatYen(sh.total - split.total)}</td>
            </tr>`).join('')}</tbody>
        </table></div>`
        : '<p class="muted no-margin">' + (split.errors ? '取得できた ' : '全 ') + p.valid.length + ' 種をそろえられるショップはありません。「ショップ比較」タブで各店のカバー状況を確認できます。</p>';

    box.innerHTML = `
        <div class="panel hero">
            <div>
                <div class="k">各カードを最安の店で買った合計</div>
                <div class="hero-total">${formatYen(split.total)}</div>
                <div class="hero-sub">${plan.shopsUsed.length} 店 ・ ${split.filled} 枚 ${PRICE_NO_SHIPPING}</div>
            </div>
            <p class="hero-note">送料を含めない比較では、カードごとに最安の店から買う「バラ買い」が常に最安になります。下の購入リストはその内訳です。同じ価格の出品が複数店にある場合は、店数が少なくなるようにまとめています。</p>
        </div>

        <div class="panel">
            <div class="panel-head"><h2>店ごとの購入リスト</h2><p>最安の買い方を店ごとに分けた内訳です（金額の大きい順）。「売り場」からショップの該当ページへ飛べます。</p></div>
            <div class="plan-grid">${shopCards}</div>
        </div>

        <div class="panel">
            <div class="panel-head">
                <h2>カード別の最安</h2>
                <button type="button" class="secondary-btn small" id="priceCopyTsv">TSV をコピー</button>
                <button type="button" class="secondary-btn small" id="priceDlCsv">CSV ダウンロード</button>
                <p>「次点」は最安で使った店以外で必要枚数をそろえた場合との差額です。差が小さいカードは、他のカードと同じ店にまとめる候補になります。</p>
            </div>
            <div class="table-wrap"><table>
                <thead><tr>
                    <th>カード</th><th class="num">枚数</th><th class="num">最安単価</th><th class="num">小計</th>
                    <th>ショップ</th><th>セット / 言語 / 状態</th><th class="num">次点</th><th class="num">ヒット</th>
                </tr></thead>
                <tbody>${cardRows}</tbody>
                <tfoot><tr><td colspan="3">合計（${rows.length} 種 ・ ${rows.reduce((n, r) => n + r.qty, 0)} 枚）</td><td class="num">${formatYen(split.total)}</td><td colspan="4" class="muted normal">商品代のみ ・ 送料は含みません</td></tr></tfoot>
            </table></div>
        </div>

        <div class="panel">
            <div class="panel-head"><h2>1 店にまとめたい場合</h2><p>全種をそろえられるショップと、最安（バラ買い）との差額です。送料や手間を考えて 1 店にまとめるかどうかの判断材料にしてください。店ごとの内訳は「ショップ比較」タブにあります。</p></div>
            ${oneShop}
        </div>`;

    priceEl('priceDlCsv').addEventListener('click', () => downloadPriceCsv(rows, p));
    priceEl('priceCopyTsv').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        try {
            await navigator.clipboard.writeText(priceTableText(rows, p, '\t'));
            btn.textContent = 'コピーしました';
        } catch (e) {
            btn.textContent = 'コピー失敗';
        }
        setTimeout(() => { btn.textContent = 'TSV をコピー'; }, 1500);
    });
}

function downloadPriceCsv(rows, plan) {
    const bom = '﻿';
    const blob = new Blob([bom + priceTableText(rows, plan, ',')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
    a.href = URL.createObjectURL(blob);
    a.download = 'mtg-prices-' + stamp + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- 描画: ショップ比較マトリクス（結果の中心） ----------

function renderPriceMatrix(p) {
    const { valid, shops, split } = p;
    const { count, completeOnly } = priceState.matrix;
    const pool = completeOnly ? shops.filter(sh => sh.complete) : shops;
    const cols = count ? pool.slice(0, count) : pool;
    const bestIdx = cols.findIndex(sh => sh.complete);
    const box = priceEl('priceTabMatrix');

    const controls = `
        <div class="matrix-controls">
            <label>表示する店数
                <select id="priceMatrixCount">
                    ${[5, 8, 12, 20, 0].map(n => '<option value="' + n + '"' + (n === count ? ' selected' : '') + '>' + (n ? n + ' 店' : 'すべて') + '</option>').join('')}
                </select>
            </label>
            <label class="switch"><input type="checkbox" id="priceMatrixComplete"${completeOnly ? ' checked' : ''}><span class="track"></span><span>全種そろう店のみ</span></label>
            <span class="muted">${pool.length} 店中 ${cols.length} 店を表示</span>
        </div>`;

    if (!valid.length || !cols.length) {
        box.innerHTML = '<div class="panel-head"><h2>ショップ比較</h2>' + PRICE_NO_SHIPPING + '</div>' + controls +
            '<div class="empty">' + (completeOnly ? '全種をそろえられるショップはありません。' : '比較できる出品がありません。') + '</div>';
        bindPriceMatrixControls();
        return;
    }

    const head = cols.map((sh, i) => '<th class="num th-shop ' + (i === bestIdx ? 'col-best' : '') + '" title="' + escapeHtml(sh.shop) + '"><div class="th-shop-name">' + priceShopLink(sh.shop, sh.shopUrl) + '</div>' + (sh.complete ? '' : '<div class="th-sub warn">一部不足</div>') + '</th>').join('');

    const body = valid.map(e => {
        const best = e.bestFill;
        const fills = cols.map(sh => sh.fills.get(e.req.name));
        const completes = fills.filter(f => f.complete).map(f => f.total);
        const rowMin = completes.length ? Math.min(...completes) : null;
        const cells = fills.map((f, i) => {
            const colCls = i === bestIdx ? 'col-best' : '';
            if (!f || f.filled === 0) return '<td class="cell-miss ' + colCls + '">—</td>';
            const first = f.picks[0].offer;
            const cls = [colCls, f.complete && f.total === rowMin ? 'cell-best' : '', !f.complete ? 'cell-partial' : ''].join(' ');
            const title = f.picks.map(pk => pk.take + '枚 @' + pk.offer.price + '円 ' + (pk.offer.set || '') + ' ' + priceLangLabel(pk.offer.lang) + ' ' + (pk.offer.state || '状態不明') + ' 在庫' + (pk.offer.stock || '不明')).join(' / ');
            // 売り場リンクが無い（または http(s) でない）ときは価格だけを出す
            const price = priceBuyLink(first.buyUrl, formatYen(f.total), 'price') || '<span class="price">' + formatYen(f.total) + '</span>';
            const sub = e.req.qty > 1 ? '<span class="sub-price">@' + first.price.toLocaleString('ja-JP') + '</span>' : '';
            const part = f.complete ? '' : '<span class="sub-price warn">' + f.filled + '/' + f.qty + '枚</span>';
            const diff = f.complete && best.complete && f.total > best.total ? '<div class="cell-diff">+' + (f.total - best.total).toLocaleString('ja-JP') + '</div>' : '';
            return '<td class="num ' + cls + '" title="' + escapeHtml(title) + '">' + price + sub + part + diff + '</td>';
        }).join('');
        const bestCell = best.filled
            ? '<td class="num col-ref"><span class="price">' + formatYen(best.total) + '</span><div class="muted small-note">' + escapeHtml([...new Set(best.picks.map(pk => pk.offer.shop))].join('・')) + '</div></td>'
            : '<td class="cell-miss col-ref">—</td>';
        return '<tr><td class="wrap"><strong>' + priceCardName(e.req.name) + '</strong> <span class="muted">×' + e.req.qty + '</span></td>' + bestCell + cells + '</tr>';
    }).join('');

    const foot = (label, refCell, fn) => '<tr><td>' + label + '</td><td class="num col-ref">' + refCell + '</td>' + cols.map((sh, i) => '<td class="num ' + (i === bestIdx ? 'col-best' : '') + '">' + fn(sh) + '</td>').join('') + '</tr>';
    const footTotal = foot('合計', formatYen(split.total), sh => formatYen(sh.total));
    const footDiff = foot('最安との差', '<span class="muted">基準</span>', sh => !sh.complete ? '<span class="muted">—</span>' : sh.total === split.total ? '<span class="good">同額</span>' : '+' + formatYen(sh.total - split.total));
    // 分母は取得できたカード数（エラーのカードは各店の判定にも入っていない）
    const footCover = foot('カバー' + (split.errors ? '<div class="th-sub">取得できた ' + valid.length + ' 種</div>' : ''), valid.filter(e => e.bestFill.complete).length + '/' + valid.length + ' 種', sh => sh.complete ? '<span class="good">全て揃う</span>' : '<span class="warn">' + sh.coveredCards + '/' + valid.length + ' 種</span>');

    box.innerHTML = `
        <div class="panel-head">
            <h2>ショップ比較</h2>
            ${PRICE_NO_SHIPPING}
            <p>各ショップで必要枚数をそろえた場合の商品代です。左の「最安」はカードごとに最安の店で買った場合（バラ買い）で、送料を含めない比較ではこれが下限になります。列はカバーできる種類が多く合計が安い順、緑の枠はその行で最安の店、橙は在庫不足。ショップ名と価格のリンクは各ショップのサイトに直接飛びます。</p>
        </div>
        ${priceState.linksPending ? '<p class="muted link-pending"><span class="spinner small"></span> ショップへの直接リンクを取得しています…</p>' : ''}
        ${controls}
        <div class="table-wrap"><table class="matrix">
            <thead><tr><th>カード</th><th class="num col-ref">最安<div class="th-sub">バラ買い</div></th>${head}</tr></thead>
            <tbody>${body}</tbody>
            <tfoot>${footTotal}${footDiff}${footCover}</tfoot>
        </table></div>
        ${pool.length > cols.length ? '<p class="muted small-note top-gap">他 ' + (pool.length - cols.length) + ' 店は省略しています。「表示する店数」で増やせます。</p>' : ''}`;
    bindPriceMatrixControls();
}

function bindPriceMatrixControls() {
    const count = priceEl('priceMatrixCount');
    if (count) count.addEventListener('change', (ev) => { priceState.matrix.count = Number(ev.target.value); renderPriceMatrix(priceState.plan); });
    const complete = priceEl('priceMatrixComplete');
    if (complete) complete.addEventListener('change', (ev) => { priceState.matrix.completeOnly = ev.target.checked; renderPriceMatrix(priceState.plan); });
}

// ---------- 描画: カード別詳細 ----------

const PRICE_DETAIL_COLS = [
    { key: 'shop', label: 'ショップ' },
    { key: 'price', label: '価格', num: true },
    { key: 'set', label: 'セット' },
    { key: 'lang', label: '言語' },
    { key: 'state', label: '状態' },
    { key: 'stock', label: '在庫', num: true },
    { key: 'tags', label: '仕様', nosort: true },
    { key: 'buy', label: '', nosort: true },
    { key: 'checkedAt', label: '最終チェック' }
];

function renderPriceDetails() {
    const opt = priceState.opt;
    priceEl('priceTabDetails').innerHTML = priceState.entries.map((e, idx) => {
        const head = `<summary>
                <h3>${priceCardTitle(e)}</h3>
                <span class="qty">×${e.req.qty}</span>
                ${e.bestFill ? (e.bestFill.complete
                    ? '<span class="tag ok">最安 ' + formatYen(e.bestFill.total) + '</span>'
                    : '<span class="tag ng">' + e.bestFill.filled + '/' + e.req.qty + ' 枚のみ</span>') : ''}
                ${e.data ? '<span class="meta">ヒット ' + e.data.total + ' 件' + (e.data.truncated ? '（上限のため一部のみ取得）' : '') + ' ・ <a href="' + escapeHtml(e.data.sourceUrl) + '" target="_blank" rel="noopener">WONDER で開く</a></span>' : ''}
            </summary>`;

        if (e.error) return '<details class="card" open>' + head + '<div class="body"><p class="bad">取得エラー: ' + escapeHtml(e.error) + '</p></div></details>';
        if (!e.offers.length) return '<details class="card" open>' + head + '<div class="body"><p class="muted">条件に合う出品がありません。カード名は完全一致です。言語・状態の条件を緩めてみてください。</p></div></details>';

        const bestSet = new Set(e.bestFill.picks.map(p => p.offer));
        const sorted = sortPriceOffers(e.offers, e.sort);
        const shown = opt.showCount ? sorted.slice(0, opt.showCount) : sorted;
        const ths = PRICE_DETAIL_COLS.map(c => c.nosort
            ? '<th class="' + (c.num ? 'num' : '') + '">' + c.label + '</th>'
            : '<th class="sortable ' + (c.num ? 'num' : '') + ' ' + (e.sort.key === c.key ? 'on' : '') + '" data-key="' + c.key + '" data-idx="' + idx + '">' + c.label + '<span class="arrow">' + (e.sort.key === c.key ? (e.sort.dir > 0 ? '▲' : '▼') : '⇅') + '</span></th>').join('');
        const rows = shown.map(r => `<tr class="${bestSet.has(r) ? 'best' : ''}">
                <td>${priceShopLink(r.shop, r.shopUrl)}</td>
                <td class="num price">${formatYen(r.price)}</td>
                <td>${escapeHtml(r.set)}</td>
                <td>${escapeHtml(priceLangLabel(r.lang))}</td>
                <td>${escapeHtml(r.state) || '<span class="muted">不明</span>'}</td>
                <td class="num">${r.stock > 0 ? r.stock + ' 枚' : '<span class="muted">' + escapeHtml(r.stockText || '-') + '</span>'}</td>
                <td>${priceTagsHtml(r)}</td>
                <td>${priceBuyLink(r.buyUrl, '売り場')}</td>
                <td class="muted">${escapeHtml(r.checkedAt)}</td>
            </tr>`).join('');

        return `<details class="card" open>${head}
            <div class="body">
                <p class="fill-note muted">緑の行が「最安で ${e.req.qty} 枚そろえる」ときに使う出品（${e.bestFill.picks.length} 出品）。価格は商品代のみで送料は含みません。</p>
                <div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${rows}</tbody></table></div>
                ${sorted.length > shown.length ? '<p class="muted small-note top-gap">他 ' + (sorted.length - shown.length) + ' 件は省略（「表示件数」で変更できます）</p>' : ''}
            </div></details>`;
    }).join('');
}

// 列見出しのクリックで並び替え（開閉状態は保つ）
function onPriceDetailsClick(ev) {
    const th = ev.target.closest('th.sortable');
    if (!th) return;
    const e = priceState.entries[Number(th.dataset.idx)];
    if (!e) return;
    const key = th.dataset.key;
    if (e.sort.key === key) e.sort.dir *= -1;
    else e.sort = { key, dir: 1 };
    rerenderPriceDetails();
}

// 利用者が閉じたカードを開き直さないよう、開閉状態を保って描き直す
function rerenderPriceDetails() {
    const open = priceAll('#priceTabDetails details').map(d => d.open);
    renderPriceDetails();
    priceAll('#priceTabDetails details').forEach((d, i) => { d.open = open[i] == null ? true : open[i]; });
}

// ---------- 結果内のタブ ----------

function showPriceTab(name) {
    priceState.tab = name;
    priceAll('#priceTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    priceAll('#priceResults .price-tab-panel').forEach(p => p.classList.toggle('hidden', p.id !== 'priceTab' + name.charAt(0).toUpperCase() + name.slice(1)));
}

function renderPriceAll() {
    // 検索中はカードが届くたびに描き直すので、重い組み合わせ探索は検索が終わってから行う
    priceState.plan = computePricePlan(priceState.entries, { skipCombo: priceState.running });
    renderPriceMeta();
    renderPriceKpis(priceState.plan);
    renderPricePlan(priceState.plan);
    renderPriceMatrix(priceState.plan);
    renderPriceDetails();
    priceEl('priceResults').classList.remove('hidden');
}

// ---------- カード画像（Scryfall） ----------
// カード名にカーソルを乗せたときにだけ取得する（先読みはしない。Scryfall への問い合わせを増やさないため）。
// デッキ構築画面がすでに取得したカード（カードキャッシュ）があればそれを使い、
// なければ英語名（WONDER の結果の nameEn）で探す。言語条件が日本語なら日本語版の印刷を優先し、なければ英語版。
// 取得した URL は localStorage に残し、同じカードは再取得しない。

const priceImages = new Map(); // key → { status:'loading'|'ok'|'none', url, name }

// 限定仕様（プロモ・ショーケース・拡張アート・ボーダーレス・フルアート・エッチング等）は除外し、通常仕様の画像を出す
const PRICE_IMAGE_EXCLUDE = '-is:promo -is:showcase -is:extended -is:borderless -is:fullart -is:etched -is:textless -is:digital -is:oversized -is:serialized -st:memorabilia -st:masterpiece -st:funny -st:box';

function loadPriceImageCache() {
    try { return JSON.parse(localStorage.getItem(PRICE_LS.images) || '{}'); } catch (e) { return {}; }
}

function savePriceImageCache(key, val) {
    try {
        const c = loadPriceImageCache();
        c[key] = val;
        const keys = Object.keys(c);
        if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete c[k];
        localStorage.setItem(PRICE_LS.images, JSON.stringify(c));
    } catch (e) { /* 容量超過は無視 */ }
}

function priceImageKey(entry) {
    const row = (entry.data && entry.data.rows && entry.data.rows[0]) || entry.offers[0] || null;
    const en = (row && row.nameEn) || entry.req.name || '';
    const ja = !!(priceState.opt && priceState.opt.lang === 'JPN');
    return { key: (ja ? 'ja:' : 'en:') + en, en, ja };
}

// 検索結果から通常仕様の印刷を選ぶ。名前の完全一致と現行枠（2003 年以降のフレーム）を優先し、同点なら新しいもの
function pickPriceRegularPrint(list, en) {
    const withImage = (list || []).filter(c => extractFacesFromScryfall(c).frontImageUrl);
    const score = (c) => (c.name === en ? 0 : 2) + (c.frame === '2015' || c.frame === '2003' ? 0 : 1);
    return withImage.slice().sort((a, b) => (score(a) - score(b)) || String(b.released_at || '').localeCompare(String(a.released_at || '')))[0] || null;
}

function fetchPriceCardImage(entry) {
    const { key, en, ja } = priceImageKey(entry);
    if (!en) return Promise.resolve(null);
    if (priceImages.has(key)) return Promise.resolve(priceImages.get(key));
    const cached = loadPriceImageCache()[key];
    if (cached) { priceImages.set(key, { status: 'ok', url: cached.url, name: cached.name }); return Promise.resolve(priceImages.get(key)); }

    // デッキ構築画面のカードキャッシュに画像があれば、Scryfall に問い合わせずに使う（古い形式が混ざるので createSafeCardObject を通す）
    const deckCache = getCardCache();
    const fromDeck = [entry.req.name, en].map(n => deckCache[n] ? createSafeCardObject(deckCache[n], n) : null).find(c => c && c.imageUrl);
    if (fromDeck) {
        priceImages.set(key, { status: 'ok', url: fromDeck.imageUrl, name: fromDeck.name || en });
        return Promise.resolve(priceImages.get(key));
    }

    const rec = { status: 'loading', url: null, name: en };
    priceImages.set(key, rec);
    const exact = '!"' + scryfallQueryName(en) + '"';
    const run = async () => {
        let card = null;
        let limited = false;
        const search = async (q) => {
            const res = await scryfallSearch(q, { unique: 'prints' });
            if (res.limited) limited = true;
            return pickPriceRegularPrint(res.data, en);
        };
        if (ja) card = await search(exact + ' lang:ja ' + PRICE_IMAGE_EXCLUDE);   // 日本語版の通常仕様
        if (!card && !limited) card = await search(exact + ' ' + PRICE_IMAGE_EXCLUDE); // 英語版の通常仕様
        if (!card && !limited) card = await search(exact);                           // 通常仕様がなければ何でも
        const url = card ? extractFacesFromScryfall(card).frontImageUrl : '';
        rec.status = url ? 'ok' : 'none';
        rec.url = url || null;
        rec.name = card ? (card.printed_name || card.name || en) : en;
        if (url) savePriceImageCache(key, { url, name: rec.name });
        else if (limited) priceImages.delete(key); // 利用制限なら後でもう一度試せるようにする
        return rec;
    };
    return run().catch(err => {
        console.warn('カード画像の取得に失敗:', en, err);
        rec.status = 'none';
        priceImages.delete(key); // 通信エラーなら次のホバーでもう一度試す
        return rec;
    });
}

// ポップオーバー
let pricePopTimer = null;
let pricePopTarget = null;

function positionPricePop(x, y) {
    const pop = priceEl('priceCardPop');
    const w = pop.offsetWidth || 260;
    const h = pop.offsetHeight || 370;
    const pad = 16;
    let left = x + pad;
    let top = y + pad;
    if (left + w > window.innerWidth - 8) left = x - w - pad;
    if (top + h > window.innerHeight - 8) top = Math.max(8, window.innerHeight - h - 8);
    pop.style.left = Math.max(8, left) + 'px';
    pop.style.top = top + 'px';
}

async function showPricePop(target, x, y) {
    const pop = priceEl('priceCardPop');
    const name = target.dataset.card;
    const entry = priceState.entries.find(e => e.req.name === name);
    const img = pop.querySelector('img');
    const cap = pop.querySelector('.cap');
    pricePopTarget = target;
    img.removeAttribute('src');
    cap.textContent = '画像を取得中…';
    pop.classList.add('show');
    positionPricePop(x, y);
    const rec = entry ? await fetchPriceCardImage(entry) : null;
    if (pricePopTarget !== target) return;
    if (rec && rec.url) {
        img.src = rec.url;
        cap.textContent = rec.name || name;
    } else {
        cap.textContent = name + ' の画像が見つかりません';
    }
    positionPricePop(x, y);
}

function hidePricePop() {
    clearTimeout(pricePopTimer);
    pricePopTimer = null;
    pricePopTarget = null;
    const pop = priceEl('priceCardPop');
    if (pop) pop.classList.remove('show');
}

function initPricePopover() {
    const pop = document.createElement('div');
    pop.id = 'priceCardPop';
    pop.innerHTML = '<img alt=""><div class="cap"></div>';
    document.body.appendChild(pop);

    document.addEventListener('mouseover', (ev) => {
        const t = ev.target.closest ? ev.target.closest('.price-card-name') : null;
        if (!t || t === pricePopTarget) return;
        clearTimeout(pricePopTimer);
        pricePopTimer = setTimeout(() => showPricePop(t, ev.clientX, ev.clientY), 150);
    });
    document.addEventListener('mouseout', (ev) => {
        const t = ev.target.closest ? ev.target.closest('.price-card-name') : null;
        if (!t) return;
        if (ev.relatedTarget && t.contains(ev.relatedTarget)) return;
        hidePricePop();
    });
    document.addEventListener('mousemove', (ev) => {
        if (pricePopTarget && pop.classList.contains('show')) positionPricePop(ev.clientX, ev.clientY);
    });
    document.addEventListener('focusin', (ev) => {
        const t = ev.target.closest ? ev.target.closest('.price-card-name') : null;
        if (!t) return;
        const r = t.getBoundingClientRect();
        showPricePop(t, r.right, r.top);
    });
    document.addEventListener('focusout', (ev) => { if (ev.target.closest && ev.target.closest('.price-card-name')) hidePricePop(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hidePricePop(); });
    document.addEventListener('scroll', hidePricePop, true);
}

// ---------- 実行 ----------

function setPriceLoading(on, reqs) {
    const btn = priceEl('priceRun');
    btn.disabled = on;
    btn.querySelector('.spinner').classList.toggle('hidden', !on);
    priceEl('priceRunLabel').textContent = on ? '調べています…' : '価格を調べる';
    priceAll('#priceForm select, #priceForm input, #priceForm textarea, #priceForm .secondary-btn').forEach(el => { el.disabled = on; });
    priceEl('priceLoading').classList.toggle('hidden', !on);
    if (on) {
        priceEl('priceLoadingTotal').textContent = String(reqs.length);
        priceEl('priceLoadingDone').textContent = '0';
        priceEl('priceLoadingCurrent').textContent = '準備中';
        priceEl('priceProgressBar').style.width = '2%';
        priceEl('priceLoadingList').innerHTML = reqs.map((r, i) => '<li data-i="' + i + '"><span class="mark">○</span><span class="nm">' + escapeHtml(r.name) + '</span><span class="qty">×' + r.qty + '</span></li>').join('');
    }
}

function markPriceLoading(i, status, total) {
    const li = document.querySelector('#priceLoadingList li[data-i="' + i + '"]');
    if (!li) return;
    li.className = status;
    li.querySelector('.mark').textContent = { active: '◌', done: '✓', fail: '✕' }[status] || '○';
    if (status !== 'active') {
        priceEl('priceLoadingDone').textContent = String(i + 1);
        priceEl('priceProgressBar').style.width = Math.round(((i + 1) / total) * 100) + '%';
    }
}

async function runPriceSearch(opts) {
    const fresh = !!(opts && opts.fresh);
    if (priceState.running) return;
    const reqs = parsePriceCardLines(priceEl('priceCards').value);
    const status = priceEl('priceStatus');
    if (!reqs.length) {
        status.textContent = 'カード名を入力してください';
        status.classList.add('error');
        return;
    }
    // 中継の設定が壊れていると全カードが同じ理由で失敗するので、ここで止める
    const relayProblem = priceRelayProblem();
    if (relayProblem) {
        status.textContent = relayProblem;
        status.classList.add('error');
        priceEl('priceRelayGroup').open = true;
        return;
    }
    status.classList.remove('error');
    status.textContent = '';

    priceState.running = true;
    try {
        priceState.opt = readPriceOptions();
        priceState.entries = [];
        priceState.fetchedAt = Date.now();
        priceState.resultCards = priceEl('priceCards').value;
        if (fresh) localStorage.removeItem(PRICE_LS.results);
        persistPriceInput();
        priceEl('priceResults').classList.add('hidden');
        setPriceLoading(true, reqs);
        priceEl('priceLoading').scrollIntoView({ behavior: 'smooth', block: 'start' });

        for (let i = 0; i < reqs.length; i++) {
            const req = reqs[i];
            priceEl('priceLoadingCurrent').textContent = req.name + ' を検索中（' + (i + 1) + ' / ' + reqs.length + '）';
            markPriceLoading(i, 'active', reqs.length);
            const entry = { req, data: null, offers: [], error: null, sort: { key: 'price', dir: 1 } };
            try {
                entry.data = await fetchPriceCard(req.name, priceState.opt, fresh);
                entry.offers = applyPriceFilters(entry.data.rows, priceState.opt);
                markPriceLoading(i, 'done', reqs.length);
            } catch (e) {
                entry.error = e.message;
                markPriceLoading(i, 'fail', reqs.length);
            }
            priceState.entries.push(entry);
            renderPriceAll();
        }

        priceEl('priceLoadingCurrent').textContent = '集計しています…';
        await sleep(350);
        priceState.fetchedAt = Date.now();
        const saved = savePriceResults();
        status.textContent = '完了: ' + reqs.length + ' 種のカードを調べました（' + new Date().toLocaleTimeString('ja-JP') + (fresh ? '・最新の情報で取得' : '') + '）'
            + (saved ? '' : ' ※結果が大きく保存できなかったため、次回は復元されません');
    } catch (e) {
        // 描画などで想定外の例外が出ても、フォームを使える状態に戻す
        console.error('価格調査に失敗:', e);
        status.textContent = '価格調査の途中でエラーが起きました: ' + e.message;
        status.classList.add('error');
    } finally {
        priceState.running = false;
        setPriceLoading(false);
    }
    // 検索中は省いていた店の組み合わせ探索を含めて、最後に1回だけ描き直す
    // （上で描画が失敗していると同じ例外がもう一度出るので、ここでも拾う）
    if (priceState.entries.length) {
        try {
            renderPriceAll();
            priceEl('priceResults').scrollIntoView({ behavior: 'smooth', block: 'start' });
            resolvePriceLinks();
        } catch (e) {
            console.error('結果の描画に失敗:', e);
            status.textContent = '結果の描画でエラーが起きました: ' + e.message;
            status.classList.add('error');
        }
    }
}

// 保存した結果とサーバーのキャッシュを捨てて、WONDER から取得し直す
function rerunPriceFresh() {
    localStorage.removeItem(PRICE_LS.results);
    runPriceSearch({ fresh: true });
}

// ---------- 結果の保存 / 復元 ----------

// 出品は安い順に PRICE_SAVE_ROWS 件まで保存する（99 種の全出品を保存すると容量超過になりやすい）
function savePriceResults() {
    const payload = {
        at: priceState.fetchedAt,
        cards: priceState.resultCards,
        opt: priceState.opt,
        entries: priceState.entries.map(e => {
            let data = e.data;
            if (data && Array.isArray(data.rows) && data.rows.length > PRICE_SAVE_ROWS) {
                data = { ...data, rows: data.rows.slice(0, PRICE_SAVE_ROWS), savedRows: PRICE_SAVE_ROWS };
            }
            return { req: e.req, data, error: e.error };
        })
    };
    try {
        localStorage.setItem(PRICE_LS.results, JSON.stringify(payload));
        return true;
    } catch (err) {
        // 容量超過など。保存できなくても今の表示には影響しないが、次回に復元できないことは伝える
        console.warn('結果を保存できませんでした:', err);
        localStorage.removeItem(PRICE_LS.results);
        return false;
    }
}

// 復元に失敗しても起動処理（main.js）を止めないよう、ここで例外を閉じ込める
function restorePriceResults() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(PRICE_LS.results) || 'null'); } catch (e) { saved = null; }
    if (!saved || !Array.isArray(saved.entries) || !saved.entries.length || !saved.opt || typeof saved.opt !== 'object') return false;
    // 形の合わない要素（古い保存形式や壊れたデータ）は捨てる
    const entries = saved.entries.filter(e => e && e.req && typeof e.req.name === 'string' && e.req.name);
    if (!entries.length) return false;
    try {
        priceState.opt = saved.opt;
        priceState.fetchedAt = saved.at;
        priceState.resultCards = saved.cards || '';
        priceState.entries = entries.map(e => ({
            req: { name: e.req.name, qty: Math.max(1, Number(e.req.qty) || 1) },
            data: e.data,
            offers: e.data ? applyPriceFilters(e.data.rows, saved.opt) : [],
            error: e.error,
            sort: { key: 'price', dir: 1 }
        }));
        renderPriceAll();
        const trimmed = entries.some(e => e.data && e.data.savedRows);
        priceEl('priceStatus').textContent = '前回の結果を表示しています（取得: ' + priceFmtDateTime(saved.at) + '）'
            + (trimmed ? ' ※保存時に各カード安い順 ' + PRICE_SAVE_ROWS + ' 件に絞っています' : '');
        resolvePriceLinks();
        return true;
    } catch (err) {
        console.warn('前回の結果を復元できなかったので捨てます:', err);
        priceState.entries = [];
        priceState.plan = null;
        priceEl('priceResults').classList.add('hidden');
        localStorage.removeItem(PRICE_LS.results);
        return false;
    }
}

// 結果の上部: 取得日時・経過時間と「調べ直す」ボタン
function renderPriceMeta() {
    const el = priceEl('priceResultMeta');
    if (!el) return;
    const ts = priceState.fetchedAt;
    const old = ts ? Date.now() - ts > PRICE_OLD_MS : false;
    const changed = priceState.resultCards.trim() !== priceEl('priceCards').value.trim();
    el.innerHTML = `
        <div class="meta-left">
            <span class="meta-label">取得日時</span>
            <strong>${escapeHtml(priceFmtDateTime(ts))}</strong>
            <span class="age ${old ? 'old' : ''}" id="priceMetaAge">（${escapeHtml(priceAgeText(ts))}）</span>
            ${changed ? '<span class="tag ng">カードリストが調査時から変わっています</span>' : ''}
        </div>
        <div class="meta-right">
            <button type="button" class="secondary-btn small" id="priceRerunFresh" title="保存した結果とキャッシュを捨てて WONDER から取得し直します">🔄 最新の情報で調べ直す</button>
        </div>`;
    priceEl('priceRerunFresh').addEventListener('click', rerunPriceFresh);
}

function refreshPriceAge() {
    const a = priceEl('priceMetaAge');
    if (a && priceState.fetchedAt) {
        a.textContent = '（' + priceAgeText(priceState.fetchedAt) + '）';
        a.classList.toggle('old', Date.now() - priceState.fetchedAt > PRICE_OLD_MS);
    }
}

// ---------- 入力の保存 / 復元 ----------

// 検索条件は URL には載せず、ブラウザの localStorage にだけ保存する
function persistPriceInput() {
    try {
        localStorage.setItem(PRICE_LS.cards, priceEl('priceCards').value);
        const o = readPriceOptions();
        localStorage.setItem(PRICE_LS.options, JSON.stringify({
            lang: o.lang, stateGt: o.stateGt, stateLt: o.stateLt, stateEx: o.stateEx, stockOnly: o.stockOnly,
            noFoil: o.noFoil, noPlayed: o.noPlayed, noSpecial: o.noSpecial, showCount: o.showCount
        }));
        // 中継サーバーの URL と合い言葉。URL には載せず、このブラウザの localStorage にだけ残す
        const r = { url: priceEl('priceRelayUrl').value.trim(), token: priceEl('priceRelayToken').value };
        if (r.url || r.token) localStorage.setItem(PRICE_LS.relay, JSON.stringify(r));
        else localStorage.removeItem(PRICE_LS.relay);
    } catch (e) { /* 保存できなくても動作には影響しない */ }
    renderPriceRelayState();
}

function restorePriceInput() {
    priceEl('priceCards').value = localStorage.getItem(PRICE_LS.cards) || '';
    try {
        const o = JSON.parse(localStorage.getItem(PRICE_LS.options) || 'null');
        if (o) writePriceOptions(o);
    } catch (e) { /* 壊れていれば既定値のまま */ }
    try {
        const r = JSON.parse(localStorage.getItem(PRICE_LS.relay) || 'null');
        if (r && typeof r === 'object') writePriceRelay(r);
    } catch (e) { /* 壊れていれば未設定のまま */ }
    renderPriceRelayState();
    updatePriceLineCount();
}

function updatePriceLineCount() {
    const reqs = parsePriceCardLines(priceEl('priceCards').value);
    const total = reqs.reduce((n, r) => n + r.qty, 0);
    priceEl('priceLineCount').textContent = reqs.length ? reqs.length + ' 種 / ' + total + ' 枚' : '0 種';
}

// デッキ構築画面のメインデッキ（統率者を含む）をカードリストに入れる
function fillPriceCardsFromDeck() {
    const deckInput = priceEl('deckInput');
    const text = deckInput ? deckInput.value.trim() : '';
    if (!text) { showToast('デッキ構築画面にデッキリストがありません', 'warn'); return; }
    priceEl('priceCards').value = text;
    updatePriceLineCount();
    persistPriceInput();
    if (priceState.entries.length) renderPriceMeta();
    showToast('デッキリストを読み込みました');
}

// ---------- 起動 ----------

function initPriceSearch() {
    const form = priceEl('priceForm');
    if (!form) return;
    form.addEventListener('submit', (ev) => { ev.preventDefault(); runPriceSearch(); });
    form.addEventListener('change', persistPriceInput);
    // 中継サーバーの欄は入力中にも接続先の表示を更新する
    priceEl('priceRelayUrl').addEventListener('input', renderPriceRelayState);
    priceEl('priceRelayToken').addEventListener('input', renderPriceRelayState);
    const cards = priceEl('priceCards');
    cards.addEventListener('input', () => {
        updatePriceLineCount();
        persistPriceInput();
        if (priceState.entries.length) renderPriceMeta();
    });
    priceEl('priceClear').addEventListener('click', () => { cards.value = ''; updatePriceLineCount(); persistPriceInput(); cards.focus(); });
    priceEl('priceFromDeck').addEventListener('click', fillPriceCardsFromDeck);
    priceEl('priceTabs').addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-tab]');
        if (b) showPriceTab(b.dataset.tab);
    });
    priceEl('priceTabDetails').addEventListener('click', onPriceDetailsClick);
    setInterval(refreshPriceAge, 60000);

    initPricePopover();
    restorePriceInput();
    restorePriceResults();
}
