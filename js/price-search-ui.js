// 価格調査画面の表示と操作。
// サーバー（server.js の /api/search）から取得した出品一覧を price-search.js で集計し、
//  - ショップ比較: カード × ショップのマトリクス
//  - 最安の買い方: 店ごとの購入リスト、カード別の最安、1 店にまとめる場合
//  - カード別詳細: 出品一覧（並び替え可）
// を表示する。入力・条件・結果は localStorage に保存して次回に復元する。
// カード名にカーソルを乗せると Scryfall の画像をポップオーバーで出す（問い合わせは scryfallSearch 経由）。

const PRICE_LS = {
    cards: 'edh_price_cards',
    autoCards: 'edh_price_cards_auto', // 所持チェックから自動で入れたカードリスト（手で書き換えたかどうかを見分ける）
    options: 'edh_price_options',
    results: 'edh_price_results',
    images: 'edh_price_images_v1',
    relay: 'edh_price_relay' // 合言葉つきの中継サーバーの URL と合言葉
};
// 公開サイト用の中継（worker/）の URL。デプロイ後にここへ書いておくと、利用者は合言葉を入れるだけで済む。空なら画面の欄で指定する
const PRICE_PUBLIC_RELAY = 'https://edh-price-relay.edh-lab.workers.dev';
const PRICE_RELAY_INTERVAL_MS = 2000; // 中継サーバー経由のとき、カード間で空ける間隔（WONDER への負荷配慮を画面側でも守る）
const PRICE_RELAY_LIMITED = '中継の利用が多すぎます。1 分ほど待ってからやり直してください';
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
    serverOk: null,         // WONDER を調べられる接続先があるか（手元の /api か合言葉つきの中継）。null は未確認
    via: null,              // その接続先。'local'（同じサーバーの /api）か 'relay'（合言葉つきの中継）
    mode: '',               // 利用者が選んだ接続先。'local' か 'relay'。'' は自動（手元があればそれ、無ければ中継）
    relayProblem: '',       // 中継が使えない理由（合言葉が違う、など）。無ければ ''
    serverCheck: null,      // いま走っている接続先の確認（Promise）。serverOk が null のあいだは、検索や売り場リンクの解決はこれを待つ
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

// ---------- 取得 ----------

// 接続先に届かないときの例外。カードごとに繰り返さず、1 回で打ち切るための印
function priceNoServerError(message) {
    const e = new Error(message);
    e.noServer = true;
    return e;
}

// ---------- 接続先（同じサーバーの /api か、合言葉つきの中継か） ----------

// 合言葉つきの中継（worker/）の URL と合言葉。URL は PRICE_PUBLIC_RELAY があればそれ（欄は隠れている）、無ければ欄の値
function readPriceRelay() {
    const rawUrl = PRICE_PUBLIC_RELAY || priceEl('priceRelayUrl').value.trim();
    const url = rawUrl.replace(/\/+$/, '');
    return { rawUrl, url: isPriceHttpUrl(url) ? url : '', token: priceEl('priceRelayToken').value };
}

function persistPriceRelay() {
    try {
        const r = { url: priceEl('priceRelayUrl').value.trim(), token: priceEl('priceRelayToken').value, mode: priceState.mode };
        if (r.url || r.token || r.mode) localStorage.setItem(PRICE_LS.relay, JSON.stringify(r));
        else localStorage.removeItem(PRICE_LS.relay);
    } catch (e) { /* 保存できなくても動作には影響しない */ }
}

function restorePriceRelay() {
    try {
        const r = JSON.parse(localStorage.getItem(PRICE_LS.relay) || 'null');
        if (r && typeof r === 'object') {
            // 公開サイト用の URL が決まっていれば、以前に欄へ入れた URL（手元の wrangler dev など）は使わない。隠れた欄に残ると直せないため
            priceEl('priceRelayUrl').value = PRICE_PUBLIC_RELAY ? '' : (r.url || '');
            priceEl('priceRelayToken').value = r.token || '';
            priceState.mode = (r.mode === 'local' || r.mode === 'relay') ? r.mode : '';
        }
    } catch (e) { /* 壊れていれば未設定のまま */ }
    // 公開サイト用の URL が決まっていれば、URL 欄は出さない
    if (PRICE_PUBLIC_RELAY) priceEl('priceRelayUrlField').classList.add('hidden');
}

// 中継の設定欄の下に、いまの状態を出す
function renderPriceRelayState() {
    const el = priceEl('priceRelayState');
    if (!el) return;
    const relay = readPriceRelay();
    el.classList.toggle('bad', !!priceState.relayProblem);
    if (priceState.via === 'local') el.textContent = '手元のサーバー（npm start）に接続しているので、中継は使いません';
    else if (priceState.via === 'relay') el.textContent = '中継（' + priceHostOf(relay.url) + '）に接続しています';
    else if (priceState.mode === 'local') el.textContent = '接続先で「合言葉つきの中継」を選ぶと使います';
    else if (priceState.relayProblem) el.textContent = priceState.relayProblem;
    else if (!relay.rawUrl) el.textContent = '中継の URL が未設定です';
    else if (!relay.token) el.textContent = '合言葉を入れると WONDER を使えます';
    else el.textContent = '';
}

// 中継に届かないときの案内。発信元が ALLOWED_ORIGINS に無い場合、中継は CORS ヘッダーを付けずに 403 を返すので
// ブラウザからは接続失敗（状態を読めない）に見える。URL の間違いと区別できないため、両方を書く
function priceRelayUnreachable(url) {
    return '中継に接続できません。URL（' + priceHostOf(url) + '）が正しいか、このサイトが中継の ALLOWED_ORIGINS に入っているかを確認してください';
}

// 接続先に /api/resolve（空）を送って、届くかを確かめる。server.js と中継は外部に触れずに 200 の JSON を返す
async function probePriceApi(base, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (base) headers['X-Price-Token'] = token;
    try {
        const res = await fetch(base + '/api/resolve', { method: 'POST', headers, body: '{"urls":[]}', cache: 'no-store' });
        const isJson = /json/.test(res.headers.get('content-type') || '');
        if (res.ok && isJson) return 'ok';
        if (res.status === 401) return 'unauthorized';
        if (res.status === 403) return 'forbidden';
        if (res.status === 429) return 'limited';
        return isJson ? 'error' : 'none';
    } catch (e) {
        return 'none';
    }
}

// WONDER を調べられる接続先を探す。利用者が選んでいればそれだけを確かめ、自動なら手元の /api → 合言葉つきの中継（URL と合言葉が要る）の順。
// 確認中は serverOk を null にし、その Promise を serverCheck に置く（検索や売り場リンクの解決は、これを待ってから接続先を見る）
function probePriceServer() {
    const check = probePriceServerNow();
    priceState.serverCheck = check;
    return check;
}

async function probePriceServerNow() {
    priceState.serverOk = null;
    priceState.via = null;
    priceState.relayProblem = '';
    const mode = priceState.mode;
    if (mode !== 'relay' && await probePriceApi('', '') === 'ok') {
        priceState.via = 'local';
        priceState.serverOk = true;
    } else if (mode === 'local') {
        priceState.serverOk = false; // 手元を選んでいるときは中継に倒さない（状態の文言は applyPriceState で出す）
    } else {
        priceState.serverOk = false;
        const relay = readPriceRelay();
        if (relay.rawUrl && !relay.url) priceState.relayProblem = '中継の URL は http(s) で始まる形で入れてください';
        else if (relay.url && relay.token) {
            const r = await probePriceApi(relay.url, relay.token);
            if (r === 'ok') { priceState.via = 'relay'; priceState.serverOk = true; }
            else if (r === 'unauthorized') priceState.relayProblem = '合言葉が違います';
            else if (r === 'forbidden') priceState.relayProblem = '中継がこのサイトからの利用を許可していません（ALLOWED_ORIGINS）';
            else if (r === 'limited') priceState.relayProblem = PRICE_RELAY_LIMITED;
            else if (r === 'error') priceState.relayProblem = '中継側でエラーが起きています。しばらくしてからやり直してください';
            else priceState.relayProblem = priceRelayUnreachable(relay.url);
        }
    }
    renderPriceRelayState();
    return priceState.serverOk;
}

// 中継の欄を変えたとき: 保存して確かめ直す
async function onPriceRelayChange() {
    persistPriceRelay();
    if (priceState.running) return;
    await probePriceServer();
    applyPriceState();
}

// /api/... への問い合わせ。合言葉つきの中継に接続しているときはそちらへ送り、合言葉を付ける
async function priceApiFetch(path, init) {
    const relay = priceState.via === 'relay' ? readPriceRelay() : null;
    const opts = Object.assign({}, init || {});
    opts.headers = Object.assign({}, (init && init.headers) || {});
    if (relay) opts.headers['X-Price-Token'] = relay.token;
    const base = relay ? relay.url : '';
    let res;
    try {
        res = await fetch(base + path, opts);
    } catch (e) {
        throw priceNoServerError(relay ? priceRelayUnreachable(relay.url) : 'サーバーに接続できません。npm start で起動してください');
    }
    // 静的配信だけのサーバーでは /api が無く、JSON 以外（404 ページ）が返る。
    // 中継では Cloudflare 自体が HTML のエラーページ（522 など）を返すこともあるので、状態も添える
    if (!/json/.test(res.headers.get('content-type') || '')) {
        if (!relay) throw priceNoServerError('価格調査には npm start で起動するサーバーか、合言葉つきの中継が必要です');
        throw priceNoServerError('中継に届きません（HTTP ' + res.status + '、JSON が返りません）。URL を確認してください');
    }
    if (res.status === 401) throw priceNoServerError('中継の合言葉が違います');
    if (res.status === 403) throw priceNoServerError('中継がこのサイトからの利用を許可していません（ALLOWED_ORIGINS）');
    if (res.status === 429) {
        // 残りのカードも全部 429 になるので打ち切る。接続先は生きているので、合言葉を聞き直す必要はない
        const e = priceNoServerError(PRICE_RELAY_LIMITED);
        e.retryLater = true;
        throw e;
    }
    return res;
}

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
    if (priceState.via === 'relay') {
        const wait = priceLastFetchAt + PRICE_RELAY_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
    }
    const res = await priceApiFetch('/api/search?' + p.toString());
    priceLastFetchAt = Date.now(); // 届かなかった要求（接続失敗や 401）は WONDER に行っていないので、間隔の基準にしない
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

    // 接続先の確認中（起動直後など）は終わるのを待つ。接続先が無ければ売り場リンクはそのまま（WONDER のリンク）にする
    while (priceState.serverOk === null && priceState.serverCheck) await priceState.serverCheck;
    if (!priceState.serverOk) return;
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
    if (!p.valid.length && !p.excluded) {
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

    // カード別の最安（外したカードも灰色で出す。合計は購入対象だけ）
    const rows = priceSummaryRows(priceState.entries);
    const bought = rows.filter(r => !r.excluded);
    const statusTag = (r) => ({
        ok: '',
        partial: '<span class="tag ng">' + r.filled + '/' + r.qty + ' 枚のみ</span>',
        none: '<span class="tag ng">出品なし</span>',
        error: '<span class="tag err">エラー</span>'
    }[r.status]);
    // 行の順番は priceState.entries と同じなので、トグルは添字でカードを指す
    const cardRows = rows.map((r, idx) => `<tr class="${r.excluded ? 'excluded' : ''}">
            <td class="buy-toggle"><label class="switch" title="${r.excluded ? '購入対象に戻す' : '購入対象から外す'}"><input type="checkbox" data-idx="${idx}" ${r.excluded ? '' : 'checked'} onchange="togglePriceExcluded(this)" aria-label="${escapeHtml(r.name)} を購入対象にする"><span class="track"></span></label></td>
            <td class="wrap"><strong>${priceCardName(r.name)}</strong>${r.nameEn && r.nameEn !== r.name ? '<div class="muted small-note">' + escapeHtml(r.nameJa) + ' / ' + escapeHtml(r.nameEn) + '</div>' : ''} ${r.excluded ? '<span class="tag">対象外</span>' : statusTag(r)}</td>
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
                <div class="hero-sub">${plan.shopsUsed.length} 店 ・ ${split.filled} 枚${p.excluded ? ' ・ ' + p.excluded + ' 種は対象外' : ''} ${PRICE_NO_SHIPPING}</div>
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
                <p>「購入」のトグルを外すと、そのカードを金額・購入リスト・ショップ比較から除きます（表には灰色で残ります）。「次点」は最安で使った店以外で必要枚数をそろえた場合との差額です。差が小さいカードは、他のカードと同じ店にまとめる候補になります。</p>
                ${p.excluded ? '<p class="excluded-note">' + p.excluded + ' 種を購入対象から外しています。<button type="button" class="link-btn" onclick="resetPriceExcluded()">すべて戻す</button></p>' : ''}
            </div>
            <div class="table-wrap"><table>
                <thead><tr>
                    <th>購入</th><th>カード</th><th class="num">枚数</th><th class="num">最安単価</th><th class="num">小計</th>
                    <th>ショップ</th><th>セット / 言語 / 状態</th><th class="num">次点</th><th class="num">ヒット</th>
                </tr></thead>
                <tbody>${cardRows}</tbody>
                <tfoot><tr><td colspan="4">合計（${bought.length} 種 ・ ${bought.reduce((n, r) => n + r.qty, 0)} 枚${p.excluded ? ' ・ ' + p.excluded + ' 種は対象外' : ''}）</td><td class="num">${formatYen(split.total)}</td><td colspan="4" class="muted normal">商品代のみ ・ 送料は含みません</td></tr></tfoot>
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

// 「購入」のトグル。外したカードは金額・購入リスト・ショップ比較から除き、保存にも残す
function togglePriceExcluded(input) {
    const idx = Number(input.dataset.idx);
    const e = priceState.entries[idx];
    if (!e) return;
    e.excluded = !input.checked;
    savePriceResults();
    renderPriceAll();
    // 描き直すとトグルが作り直されるので、キーボード操作のためにフォーカスを戻す（見えているタブの同じカードのトグルへ）
    const again = document.querySelector('#priceResults .price-tab-panel:not(.hidden) .buy-toggle input[data-idx="' + idx + '"]');
    if (again) again.focus();
}

function resetPriceExcluded() {
    for (const e of priceState.entries) e.excluded = false;
    savePriceResults();
    renderPriceAll();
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
        const why = !valid.length && p.excluded
            ? 'すべてのカードを購入対象から外しています。<button type="button" class="link-btn" onclick="resetPriceExcluded()">すべて戻す</button>'
            : completeOnly ? '全種をそろえられるショップはありません。' : '比較できる出品がありません。';
        box.innerHTML = '<div class="panel-head"><h2>ショップ比較</h2>' + PRICE_NO_SHIPPING + '</div>' + controls +
            '<div class="empty">' + why + '</div>';
        bindPriceMatrixControls();
        return;
    }

    const head = cols.map((sh, i) => '<th class="num th-shop ' + (i === bestIdx ? 'col-best' : '') + '" title="' + escapeHtml(sh.shop) + '"><div class="th-shop-name">' + priceShopLink(sh.shop, sh.shopUrl) + '</div>' + (sh.complete ? '' : '<div class="th-sub warn">一部不足</div>') + '</th>').join('');

    // 対象外のカードも灰色で出す（各店の金額はその場で計算する。shops は購入対象のカードだけで作ってあるため）
    const listed = priceState.entries.filter(e => !e.error && (e.bestFill || e.excluded));
    const body = listed.map(e => {
        const best = e.bestFill;
        const idx = priceState.entries.indexOf(e);
        const fills = cols.map(sh => e.excluded ? fillCheapest(e.offers.filter(o => o.shop === sh.shop), e.req.qty) : sh.fills.get(e.req.name));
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
        const toggle = '<label class="switch" title="' + (e.excluded ? '購入対象に戻す' : '購入対象から外す') + '"><input type="checkbox" data-idx="' + idx + '" ' + (e.excluded ? '' : 'checked') + ' onchange="togglePriceExcluded(this)" aria-label="' + escapeHtml(e.req.name) + ' を購入対象にする"><span class="track"></span></label>';
        return '<tr class="' + (e.excluded ? 'excluded' : '') + '"><td class="wrap buy-toggle">' + toggle + '<strong>' + priceCardName(e.req.name) + '</strong> <span class="muted">×' + e.req.qty + '</span>' + (e.excluded ? ' <span class="tag">対象外</span>' : '') + '</td>' + bestCell + cells + '</tr>';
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
            <p>各ショップで必要枚数をそろえた場合の商品代です。左の「最安」はカードごとに最安の店で買った場合（バラ買い）で、送料を含めない比較ではこれが下限になります。列はカバーできる種類が多く合計が安い順、緑の枠はその行で最安の店、橙は在庫不足。ショップ名と価格のリンクは各ショップのサイトに直接飛びます。カード名の左のトグルを外すと、そのカードを合計とカバーの判定から除きます（行は灰色で残ります）。</p>
            ${p.excluded ? '<p class="excluded-note">' + p.excluded + ' 種を購入対象から外しています。<button type="button" class="link-btn" onclick="resetPriceExcluded()">すべて戻す</button></p>' : ''}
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
                ${e.excluded ? '<span class="tag">購入対象外</span>' : ''}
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
    const limitError = priceCardLimitError(reqs);
    if (limitError) {
        status.textContent = limitError;
        status.classList.add('error');
        return;
    }
    status.classList.remove('error');
    status.textContent = '';
    // 接続先の確認中（起動直後など）なら、終わるのを待つ
    while (priceState.serverOk === null && priceState.serverCheck) await priceState.serverCheck;
    // 接続先が無ければ、合言葉をモーダルで聞く（以前届かなかっただけなら、起動し直した可能性があるので確かめ直す）。
    // 「手元のサーバー」を選んでいるときは中継に倒さず、起動を促すだけ
    if (!priceState.serverOk && !(await probePriceServer()) && !(await askPriceRelayTokenIfAllowed())) {
        status.textContent = priceState.mode === 'local'
            ? '手元のサーバー（npm start）に届きません。起動するか、接続先を「合言葉つきの中継」に切り替えてください'
            : '価格調査には手元のサーバー（npm start）か、中継の合言葉が必要です';
        status.classList.add('error');
        return;
    }
    if (priceState.running) return; // 上で待っている間に別の検索が始まっていたら重ねない

    priceState.running = true;
    let noServer = null; // 接続先に届かなくて打ち切ったときの例外
    try {
        priceState.opt = readPriceOptions();
        // 調べ直しても、購入対象から外したカードはそのまま外しておく（カード名で引き継ぐ）
        const excludedNames = new Set(priceState.entries.filter(e => e.excluded).map(e => e.req.name.toLowerCase()));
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
            const entry = { req, data: null, offers: [], error: null, excluded: excludedNames.has(req.name.toLowerCase()), sort: { key: 'price', dir: 1 } };
            try {
                entry.data = await fetchPriceCard(req.name, priceState.opt, fresh);
                entry.offers = applyPriceFilters(entry.data.rows, priceState.opt);
                markPriceLoading(i, 'done', reqs.length);
            } catch (e) {
                entry.error = e.message;
                markPriceLoading(i, 'fail', reqs.length);
                if (e.noServer) noServer = e;
            }
            priceState.entries.push(entry);
            renderPriceAll();
            // サーバーに届かないなら残りも全部失敗するので、ここで打ち切る
            if (noServer) break;
        }
        if (noServer) {
            status.textContent = noServer.message + '。WONDER の検索を中止しました';
            status.classList.add('error');
            // 利用が多すぎる（429）だけなら接続先は生きているので、待ってもらうだけ。届かないなら検索ボタンと同じ流れで合言葉を聞く
            if (!noServer.retryLater) {
                priceState.serverOk = false;
                applyPriceState();
                askPriceRelayTokenIfAllowed(noServer.message).catch(e => console.error('合言葉の入力に失敗:', e));
            }
            return;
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
            return { req: e.req, data, error: e.error, excluded: e.excluded || undefined };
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
            excluded: !!e.excluded,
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
    } catch (e) { /* 保存できなくても動作には影響しない */ }
}

function restorePriceInput() {
    priceEl('priceCards').value = localStorage.getItem(PRICE_LS.cards) || '';
    try {
        const o = JSON.parse(localStorage.getItem(PRICE_LS.options) || 'null');
        if (o) writePriceOptions(o);
    } catch (e) { /* 壊れていれば既定値のまま */ }
    updatePriceLineCount();
}

function updatePriceLineCount() {
    const reqs = parsePriceCardLines(priceEl('priceCards').value);
    const total = reqs.reduce((n, r) => n + r.qty, 0);
    priceEl('priceLineCount').textContent = reqs.length ? reqs.length + ' 種 / ' + total + ' 枚' : '0 種';
    priceEl('priceLineCount').classList.toggle('over', reqs.length > PRICE_MAX_CARDS);
}

// デッキ構築画面のメインデッキ（統率者を含む）をカードリストに入れる。
// 入れるのは、所持チェックで持っていないカードだけ（priceListFromCurrentDeck。印を付けていないカードは持っていない扱い）
function setPriceCardsFromDeck(text) {
    priceEl('priceCards').value = text;
    updatePriceLineCount();
    persistPriceInput();
    if (priceState.entries.length) renderPriceMeta();
}

function fillPriceCardsFromDeck() {
    const list = priceListFromCurrentDeck();
    if (list.missingOnly && !list.text) { showToast('このデッキに、持っていないカードはありません', 'warn'); return; }
    if (!list.text) { showToast('デッキ構築画面にデッキリストがありません', 'warn'); return; }
    setPriceCardsFromDeck(list.text);
    rememberPriceAutoCards(list.missingOnly ? list.text : '');
    showToast(list.missingOnly ? '持っていないカード ' + list.kinds + '種を読み込みました' : 'デッキリストを読み込みました');
}

// 自動で入れたカードリストを覚えておく。手で書き換えたリストを、次に自動で上書きしないために使う
function rememberPriceAutoCards(text) {
    try { localStorage.setItem(PRICE_LS.autoCards, text); } catch (e) { /* 覚えられなくても、次から自動で入らないだけ */ }
}

// 価格調査のタブを開いたとき、選んでいるデッキの持っていないカードをカードリストに入れる（入れるだけで、検索はしない）。
// 入れるのは、カードリストが空か、前に自動で入れたままのときだけ
function autoFillPriceCardsFromDeck() {
    const cardsEl = priceEl('priceCards');
    if (!cardsEl) return;
    const current = cardsEl.value.trim();
    let auto = '';
    try { auto = (localStorage.getItem(PRICE_LS.autoCards) || '').trim(); } catch (e) { auto = ''; }
    if (current && current !== auto) return;
    const list = priceListFromCurrentDeck();
    if (!list.missingOnly || list.text === current) return;
    // 全部持っているデッキなら、前に入れたリストを空にする
    setPriceCardsFromDeck(list.text);
    rememberPriceAutoCards(list.text);
    if (list.text) showToast('持っていないカード ' + list.kinds + '種をカードリストに入れました');
}

// デッキを切り替えたとき、カードリストを選んだデッキの持っていないカードに入れ替える（全部持っていれば空にする）。
// 前のデッキのカードが残ると、違うデッキの価格を調べてしまうため、手で書き換えたリストでも入れ替える
function fillPriceCardsForSelectedDeck() {
    if (!priceEl('priceCards') || sharedDeckViewActive) return;
    const list = priceListFromCurrentDeck();
    const text = list.missingOnly ? list.text : '';
    setPriceCardsFromDeck(text);
    rememberPriceAutoCards(text);
}

// ---------- 起動 ----------

// 起動時に接続先（手元の /api か合言葉つきの中継）を 1 回確かめる。
// 空の /api/resolve は server.js も中継も外部に触れずに 200 の JSON を返すので、これで判定できる（静的配信では HTML の 404 か失敗）
async function checkPriceServer() {
    await probePriceServer();
    applyPriceState();
}

// 合言葉をモーダルで聞き、中継に届いたら true。やめる（キャンセル）で false。
// 届かなければ理由を添えてもう一度聞く。initialProblem は最初の表示に添える理由（検索中に届かなくなったときの文言など）
async function askPriceRelayToken(initialProblem) {
    if (!readPriceRelay().url) { await showPriceWonderUnavailable(); return false; }
    let problem = initialProblem || priceState.relayProblem;
    for (;;) {
        const token = await openDialog({
            title: '中継の合言葉',
            message: '価格調査（WONDER のショップ価格）を使うには、中継の合言葉が要ります。中継を置いた人から聞いてください。合言葉はこのブラウザにだけ保存します。'
                + (problem ? '\n\n' + problem : ''),
            input: true,
            inputType: 'password',
            defaultValue: priceEl('priceRelayToken').value,
            okLabel: '接続する',
            cancelLabel: 'やめる'
        });
        if (token == null) { applyPriceState(); return false; }
        if (!token.trim()) { problem = '合言葉が空です'; continue; }
        priceEl('priceRelayToken').value = token;
        persistPriceRelay();
        if (await probePriceServer()) { applyPriceState(); return true; }
        problem = priceState.relayProblem || '中継に接続できません';
    }
}

// 「手元のサーバー」を選んでいるときは合言葉を聞かずに false（中継に倒さない）。それ以外は askPriceRelayToken
async function askPriceRelayTokenIfAllowed(initialProblem) {
    if (priceState.mode === 'local') { applyPriceState(); return false; }
    return askPriceRelayToken(initialProblem);
}

// 接続先の切り替え（画面のラジオから）。保存して確かめ直し、中継を選んだのに届かなければ合言葉を聞く
async function setPriceMode(mode) {
    if (mode !== 'local' && mode !== 'relay') mode = '';
    if (priceState.running) {
        // 検索中は接続先を変えない（途中から別の接続先に送らない）
        showToast('検索が終わってから切り替えてください', 'warn');
        applyPriceState();
        return;
    }
    priceState.mode = mode;
    persistPriceRelay();
    await probePriceServer();
    applyPriceState();
    if (mode === 'relay' && !priceState.serverOk) askPriceRelayToken().catch(e => console.error('合言葉の入力に失敗:', e));
}

// 中継の URL が無い（コードにも欄にも無い）のに検索したときの案内。OK で設定欄を開く
async function showPriceWonderUnavailable() {
    const enter = await openDialog({
        title: '価格調査はいま使えません',
        message: '価格調査（WONDER のショップ価格）は、手元の PC で npm start したときか、合言葉つきの中継（URL と合言葉）を設定したときに使えます。\n\n'
            + '中継の URL と合言葉は、中継を置いた人から聞いてください。',
        okLabel: '中継を設定する',
        cancelLabel: '閉じる'
    });
    applyPriceState();
    if (!enter) return;
    priceEl('priceRelayGroup').open = true;
    priceEl('priceLocalNotice').scrollIntoView({ behavior: 'smooth', block: 'start' });
    priceEl('priceRelayUrl').focus();
}

// 接続先の状態を案内に反映する
function applyPriceState() {
    const ok = !!priceState.serverOk;
    const state = priceEl('priceLocalState');
    if (state) {
        if (ok && priceState.via === 'relay') state.textContent = '合言葉つきの中継に接続しています。WONDER のショップ価格を調べます。';
        else if (ok) state.textContent = '手元のサーバー（npm start）に接続しています。WONDER のショップ価格を調べます。';
        else if (priceState.mode === 'local') state.textContent = '手元のサーバー（npm start）に届きません。起動するか、接続先を「合言葉つきの中継」に切り替えてください。';
        else if (priceState.mode === 'relay') state.textContent = '合言葉つきの中継にまだ接続していません。「価格を調べる」を押すと合言葉を入力できます。';
        else state.textContent = 'いまは価格を調べられません。「価格を調べる」を押すと中継の合言葉を入力できます（手元で npm start しても使えます）。';
    }
    priceEl('priceLocalNotice').classList.toggle('noserver', !ok);
    // 切り替えの表示: 選んでいればそれ、自動なら見つかった接続先（何も無ければ中継側。公開サイトには手元のサーバーが無いため）
    const shown = priceState.mode || priceState.via || 'relay';
    for (const r of document.querySelectorAll('#priceViaToggle input')) r.checked = (r.value === shown);
    renderPriceRelayState();
}

function initPriceSearch() {
    const form = priceEl('priceForm');
    if (!form) return;
    form.addEventListener('submit', (ev) => { ev.preventDefault(); runPriceSearch(); });
    form.addEventListener('change', persistPriceInput);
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
    restorePriceRelay();
    priceEl('priceRelayUrl').addEventListener('change', onPriceRelayChange);
    priceEl('priceRelayToken').addEventListener('change', onPriceRelayChange);
    // 復元した結果の売り場リンクを解決するには接続先が要るので、確認を先に始める（restorePriceResults が serverCheck を待つ）
    checkPriceServer();
    restorePriceResults();
}
