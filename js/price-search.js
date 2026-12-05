// 価格調査の計算部分。
// 入力行の解釈、出品の絞り込み、最安の買い方（バラ買い・1店まとめ・組み合わせ探索）、表データの組み立て。
// 画面（DOM）には触らない。表示は price-search-ui.js。
// 送料・支払手数料は一切含めず、商品代のみで比較する。

const PRICE_LANG_LABEL = {
    ENG: '英語', JPN: '日本語', ITA: 'イタリア語', FRA: 'フランス語', GER: 'ドイツ語',
    CHI: '中文(繁)', ZHO: '中文(簡)', KOR: '韓国語', SPA: 'スペイン語', POR: 'ポルトガル語',
    RUS: 'ロシア語', UNKNOWN: '不明'
};
const PRICE_STATE_ORDER = ['GM', 'MT', 'NM', 'EX', 'VG', 'GD', 'PR'];
const PRICE_COMBO_SHOPS = 12; // 組み合わせ探索の候補ショップ数（2^12 = 4096 通り）
const PRICE_MAX_CARDS = 120; // 一度に調べられるカードの種類数（100 枚のデッキと検討中の 20 枚を想定。WONDER への問い合わせはカード 1 種につき 1 回）
const PRICE_MAX_QTY = 4; // 同じカードに指定できる枚数の上限（それより大きい指定は 4 に丸める）

function formatYen(n) {
    return Math.round(Number(n)).toLocaleString('ja-JP') + ' 円';
}

function priceLangLabel(code) {
    return PRICE_LANG_LABEL[code] || code || '';
}

// ---------- 入力の解釈 ----------

// 「4 稲妻」「稲妻 x4」「稲妻 ×4」「x4 稲妻」「稲妻 4」などを {name, qty} に分解。# や // で始まる行は無視。
// 同じカードが複数行にあれば 1 つにまとめる（枚数は大きいほう）。枚数は 1〜PRICE_MAX_QTY に丸める。
function parsePriceCardLines(text) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
        let line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        let qty = 1;
        let m;
        if ((m = line.match(/^(\d+)\s*[x×]?\s+(.+)$/i))) { qty = Number(m[1]); line = m[2]; }
        else if ((m = line.match(/^[x×](\d+)\s+(.+)$/i))) { qty = Number(m[1]); line = m[2]; }
        else if ((m = line.match(/^(.+?)\s*[x×*]\s*(\d+)$/i))) { line = m[1]; qty = Number(m[2]); }
        else if ((m = line.match(/^(.+?)\s+(\d+)$/))) { line = m[1]; qty = Number(m[2]); }
        out.push({ name: line.trim(), qty: Math.min(PRICE_MAX_QTY, Math.max(1, qty)) });
    }
    // 同じカードが複数行にあれば 1 つにまとめる。統率者戦ではデッキと検討中のカードが重なることが多く、
    // 足すと余分に買うことになるので、枚数は大きいほうを採る（「4 稲妻」と「稲妻」なら 4）
    const merged = new Map();
    for (const r of out) {
        const key = r.name.toLowerCase();
        if (merged.has(key)) merged.get(key).qty = Math.max(merged.get(key).qty, r.qty);
        else merged.set(key, { name: r.name, qty: r.qty });
    }
    return [...merged.values()];
}

// 種類数が上限を超えていれば、その旨のメッセージを返す。収まっていれば ''
function priceCardLimitError(reqs) {
    if (reqs.length <= PRICE_MAX_CARDS) return '';
    return '一度に調べられるのは ' + PRICE_MAX_CARDS + ' 種までです（いま ' + reqs.length + ' 種）。カードリストを減らしてください';
}

// クライアント側の追加フィルタ（FOIL / プレイド / 限定仕様）。価格の無い出品は除く
function applyPriceFilters(rows, opt) {
    return (rows || []).filter(r => {
        if (r.price == null) return false;
        if (opt.noFoil && r.foil) return false;
        if (opt.noPlayed && r.played) return false;
        if (opt.noSpecial && r.special) return false;
        return true;
    });
}

// ---------- 購入プランの計算（商品代のみ） ----------

// 安い出品から順に必要枚数を埋める。在庫情報が無い(0)出品は 1 枚として扱う
function fillCheapest(offers, qty) {
    const sorted = [...offers].sort((a, b) => a.price - b.price);
    const picks = [];
    let remaining = qty;
    let total = 0;
    for (const o of sorted) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, Math.max(1, o.stock));
        picks.push({ offer: o, take });
        total += take * o.price;
        remaining -= take;
    }
    return { picks, total, filled: qty - remaining, qty, complete: remaining <= 0 };
}

// entries: [{ req:{name,qty}, offers, error, excluded }] 。各 entry に bestFill / runnerUp を書き込む
// excluded: 利用者が購入対象から外したカード。金額・購入リスト・ショップ比較には入れないが、
// 表で灰色のまま金額を見せるために bestFill / runnerUp は書いておく
// opts.skipCombo: 店の組み合わせ探索（重い）を省く。検索中にカードが届くたびに描き直すときに使う
function computePricePlan(entries, opts) {
    const skipCombo = !!(opts && opts.skipCombo);
    const active = entries.filter(e => !e.excluded);
    const excluded = entries.length - active.length;
    const valid = active.filter(e => !e.error);
    const cardsCount = active.length;
    const errors = cardsCount - valid.length; // 取得エラーで比較に含められなかったカード数
    for (const e of entries) {
        if (!e.excluded || e.error) continue;
        e.bestFill = fillCheapest(e.offers, e.req.qty);
        e.runnerUp = priceRunnerUp(e, e.bestFill);
    }

    // --- バラ買い: カードごとに全店から最安。送料を含めないので、これが常に最安 ---
    // complete: 在庫不足もエラーもない / shortage: 在庫が足りないカードがある（エラーとは区別する）
    const split = { lines: [], total: 0, shops: new Set(), complete: errors === 0, shortage: false, errors, filled: 0, need: 0 };
    for (const e of valid) {
        const fill = fillCheapest(e.offers, e.req.qty);
        e.bestFill = fill;
        e.runnerUp = priceRunnerUp(e, fill);
        split.lines.push({ entry: e, fill });
        split.total += fill.total;
        split.filled += fill.filled;
        split.need += e.req.qty;
        if (!fill.complete) { split.complete = false; split.shortage = true; }
        for (const p of fill.picks) split.shops.add(p.offer.shop);
    }

    // --- ショップ別: 各店で全カードをそろえた場合（1 店にまとめたい人向けの参考） ---
    const byShop = new Map();
    for (const e of valid) {
        for (const o of e.offers) {
            if (!byShop.has(o.shop)) byShop.set(o.shop, { shop: o.shop, shopUrl: o.shopUrl, offers: new Map() });
            const sh = byShop.get(o.shop);
            if (!sh.offers.has(e.req.name)) sh.offers.set(e.req.name, []);
            sh.offers.get(e.req.name).push(o);
        }
    }
    const shops = [];
    for (const sh of byShop.values()) {
        const fills = new Map();
        let total = 0;
        let coveredCards = 0;
        const missing = [];
        for (const e of valid) {
            const fill = fillCheapest(sh.offers.get(e.req.name) || [], e.req.qty);
            fills.set(e.req.name, fill);
            total += fill.total;
            if (fill.complete) coveredCards++;
            else missing.push(e.req.name + (fill.filled ? '(' + fill.filled + '/' + e.req.qty + ')' : ''));
        }
        // 取得できたカードだけで判定する（エラーのカードは、どの店でもそろえられないのではなく比較に含められないだけ）
        const complete = missing.length === 0;
        shops.push({ shop: sh.shop, shopUrl: sh.shopUrl, fills, total, coveredCards, missing, complete });
    }
    shops.sort((a, b) => (b.coveredCards - a.coveredCards) || (a.total - b.total));
    const bestShop = shops.find(sh => sh.complete) || null;

    // --- 購入リスト: バラ買いと同額のまま店数を減らせる組み合わせがあればそれを使う ---
    let plan = splitAsPlan(split);
    const combo = skipCombo ? null : searchShopCombo(valid, shops);
    if (combo && combo.filled === split.filled && combo.total === split.total && combo.shopsUsed.length < plan.shopsUsed.length) {
        plan = combo;
    }

    // --- 結論 ---
    let verdict = { kind: 'good', text: '' };
    if (!valid.length) {
        verdict = { kind: 'warn', text: '価格を取得できたカードがありません。' };
    } else if (!split.shortage) {
        verdict.text = '各カードを最安の店で買うと ' + formatYen(split.total) + '（' + plan.shopsUsed.length + ' 店）です。';
        if (bestShop) {
            const extra = bestShop.total - split.total;
            verdict.text += extra === 0
                ? ' ' + bestShop.shop + ' 1 店でも同額でそろいます。'
                : ' 1 店にまとめるなら ' + bestShop.shop + ' で ' + formatYen(bestShop.total) + '（+' + formatYen(extra) + '）です。';
        } else {
            verdict.text += ' 全カードを 1 店でそろえられるショップはありません。';
        }
        verdict.text += ' 送料は含みません。';
    } else {
        verdict = { kind: 'warn', text: '在庫が足りないカードがあります（' + split.filled + '/' + split.need + ' 枚まで確保可能、' + formatYen(split.total) + '）。言語・状態の条件を緩めるか、在庫ありのみを外してみてください。' };
    }
    // 取得エラーのカードは在庫不足ではないので、別の文で伝える
    if (valid.length && errors) {
        verdict.kind = 'warn';
        verdict.text += ' 取得できなかった ' + errors + ' 種は金額に含みません。';
    }
    if (excluded) {
        if (!active.length) verdict = { kind: 'warn', text: 'すべてのカードを購入対象から外しています。' };
        else verdict.text += ' 購入対象から外した ' + excluded + ' 種は金額に含みません。';
    }

    return { valid, cardsCount, excluded, split, shops, bestShop, plan, verdict };
}

// バラ買いの結果を店ごとの購入リストに変換する
function splitAsPlan(split) {
    const sub = new Map();
    const picks = [];
    for (const { entry, fill } of split.lines) {
        for (const p of fill.picks) {
            picks.push({ entry, offer: p.offer, take: p.take });
            const cur = sub.get(p.offer.shop) || { shop: p.offer.shop, shopUrl: p.offer.shopUrl, subtotal: 0 };
            cur.subtotal += p.take * p.offer.price;
            sub.set(p.offer.shop, cur);
        }
    }
    return {
        total: split.total, filled: split.filled, need: split.need, complete: split.complete, picks,
        shopsUsed: [...sub.values()]
            .map(su => ({ ...su, items: picks.filter(p => p.offer.shop === su.shop) }))
            .sort((a, b) => b.subtotal - a.subtotal)
    };
}

// 次点: 最安で使った店以外で、必要枚数をそろえた場合の最安
function priceRunnerUp(e, fill) {
    const used = new Set(fill.picks.map(p => p.offer.shop));
    const others = e.offers.filter(o => !used.has(o.shop));
    if (!others.length) return null;
    const alt = fillCheapest(others, e.req.qty);
    if (!alt.complete) return null;
    // 複数の店にまたがってそろえた場合は、その店をすべて並べる
    const shop = [...new Set(alt.picks.map(p => p.offer.shop))].join('・');
    return { shop, unit: alt.picks[0].offer.price, total: alt.total, diff: alt.total - fill.total };
}

// 候補ショップの部分集合を総当たりし、商品代が最小（同額なら店数が最少）のプランを探す
function searchShopCombo(valid, shops) {
    if (!valid.length || !shops.length) return null;

    // 候補: 最安で使う店（必ず含める）+ カバー数上位の店 + 各カードの安い出品を持つ店
    const cand = [];
    const seen = new Set();
    const add = (name) => { if (!seen.has(name) && cand.length < PRICE_COMBO_SHOPS) { seen.add(name); cand.push(name); } };
    for (const e of valid) for (const p of e.bestFill.picks) add(p.offer.shop);
    for (const sh of shops.slice(0, 6)) add(sh.shop);
    for (const e of valid) {
        const sorted = [...e.offers].sort((a, b) => a.price - b.price);
        const used = new Set();
        for (const o of sorted) {
            if (used.has(o.shop)) continue;
            used.add(o.shop);
            add(o.shop);
            if (used.size >= 3) break;
        }
    }
    for (const sh of shops) add(sh.shop);
    const idx = new Map(cand.map((n, i) => [n, i]));
    const shopUrl = new Map(shops.map(sh => [sh.shop, sh.shopUrl]));

    // カードごとに候補店の出品だけを価格順に
    const perCard = valid.map(e => ({
        entry: e,
        offers: e.offers.filter(o => idx.has(o.shop)).sort((a, b) => a.price - b.price).map(o => ({ o, bit: 1 << idx.get(o.shop) }))
    }));
    const need = valid.reduce((n, e) => n + e.req.qty, 0);

    let best = null;
    const total = 1 << cand.length;
    for (let mask = 1; mask < total; mask++) {
        let items = 0;
        let filled = 0;
        const sub = new Map();
        const picks = [];
        for (const pc of perCard) {
            let remaining = pc.entry.req.qty;
            for (const { o, bit } of pc.offers) {
                if (remaining <= 0) break;
                if (!(mask & bit)) continue;
                const take = Math.min(remaining, Math.max(1, o.stock));
                remaining -= take;
                items += take * o.price;
                sub.set(o.shop, (sub.get(o.shop) || 0) + take * o.price);
                picks.push({ entry: pc.entry, offer: o, take });
            }
            filled += pc.entry.req.qty - remaining;
        }
        if (best && filled < best.filled) continue;
        if (!best || filled > best.filled || items < best.total || (items === best.total && sub.size < best.shopsUsed.length)) {
            best = { filled, total: items, picks, shopsUsed: [...sub.keys()].map(shop => ({ shop, subtotal: sub.get(shop) })) };
        }
    }
    if (!best) return null;

    best.need = need;
    best.complete = best.filled === need;
    best.candidates = cand.length;
    best.shopsUsed = best.shopsUsed.map(su => ({
        ...su,
        shopUrl: shopUrl.get(su.shop) || '',
        items: best.picks.filter(p => p.offer.shop === su.shop)
    })).sort((a, b) => b.subtotal - a.subtotal);
    return best;
}

// ---------- カード別の最安（表データ） ----------

function priceSummaryRows(entries) {
    return entries.map(e => {
        const fill = e.bestFill;
        const first = fill && fill.picks[0] ? fill.picks[0].offer : null;
        const shops = fill ? [...new Set(fill.picks.map(p => p.offer.shop))] : [];
        return {
            name: e.req.name,
            nameJa: first ? first.nameJa || '' : '',
            nameEn: first ? first.nameEn || '' : '',
            qty: e.req.qty,
            unit: first ? first.price : null,
            subtotal: fill ? fill.total : 0,
            shops,
            lang: first ? priceLangLabel(first.lang) : '',
            state: first ? first.state || '' : '',
            set: first ? first.set || '' : '',
            runnerUp: e.runnerUp || null,
            hits: e.data && e.data.total != null ? e.data.total : 0,
            status: e.error ? 'error' : !fill || fill.filled === 0 ? 'none' : fill.complete ? 'ok' : 'partial',
            filled: fill ? fill.filled : 0,
            error: e.error,
            excluded: !!e.excluded
        };
    });
}

// CSV（sep=','）/ TSV（sep='\t'）の本文を作る
function priceTableText(rows, plan, sep) {
    const q = (s) => {
        s = String(s == null ? '' : s);
        return sep === ',' && /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const statusLabel = (r) => ({ ok: '揃う', partial: r.filled + '/' + r.qty + '枚', none: '出品なし', error: 'エラー: ' + r.error }[r.status]);
    const head = ['カード', '日本語名', '英語名', '枚数', '最安単価', '小計', '購入先', '言語', '状態', 'セット', '次点との差', '次点の店', 'ヒット件数', '状況', '購入対象'];
    const lines = [head.join(sep)];
    for (const r of rows) {
        lines.push([
            r.name, r.nameJa, r.nameEn, r.qty, r.unit == null ? '' : r.unit, r.subtotal || '', r.shops.join('・'), r.lang, r.state, r.set,
            r.runnerUp ? r.runnerUp.diff : '', r.runnerUp ? r.runnerUp.shop : '', r.hits, statusLabel(r), r.excluded ? '対象外' : '○'
        ].map(q).join(sep));
    }
    // 合計は購入対象のカードだけ（外したカードの枚数も数えない）
    const bought = rows.filter(r => !r.excluded);
    lines.push(['合計（送料別）', '', '', bought.reduce((n, r) => n + r.qty, 0), '', plan.split.total, plan.plan.shopsUsed.length + '店', '', '', '', '', '', '', '', ''].map(q).join(sep));
    return lines.join('\n');
}

// ---------- 出品の並び替え ----------

// 状態を良い順に数値化（NM+ < NM < NM-）。不明は最後
function priceStateRank(s) {
    if (!s) return 99;
    const base = s.replace(/[+\-]/g, '');
    const i = PRICE_STATE_ORDER.indexOf(base);
    if (i < 0) return 98;
    return i + (s.endsWith('+') ? -0.3 : s.endsWith('-') ? 0.3 : 0);
}

function sortPriceOffers(offers, sort) {
    const { key, dir } = sort;
    const cmp = {
        price: (a, b) => a.price - b.price,
        stock: (a, b) => a.stock - b.stock,
        state: (a, b) => priceStateRank(a.state) - priceStateRank(b.state),
        lang: (a, b) => priceLangLabel(a.lang).localeCompare(priceLangLabel(b.lang), 'ja')
    }[key] || ((a, b) => String(a[key] == null ? '' : a[key]).localeCompare(String(b[key] == null ? '' : b[key]), 'ja'));
    return [...offers].sort((a, b) => cmp(a, b) * dir || a.price - b.price);
}

// ---------- URL と日時の小物 ----------

// href に使ってよい URL か（http / https だけ。サーバーでも同じ検査をしているが、保存済みの結果にも効くよう画面側でも見る）
function isPriceHttpUrl(url) {
    try {
        const p = new URL(url).protocol;
        return p === 'http:' || p === 'https:';
    } catch (e) {
        return false;
    }
}

function priceHostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

// 商品ページの URL からショップのトップページを推定（モール型は店舗ディレクトリまで）
function priceShopHomeFrom(url) {
    try {
        const u = new URL(url);
        const first = u.pathname.split('/').filter(Boolean)[0];
        if (/(^|\.)rakuten\.co\.jp$/.test(u.hostname) && first) return u.origin + '/' + first + '/';
        if (/shopping\.yahoo\.co\.jp$/.test(u.hostname) && first) return u.origin + '/' + first + '/';
        return u.origin + '/';
    } catch (e) { return ''; }
}

function priceFmtDateTime(ts) {
    if (!ts) return '不明';
    return new Date(ts).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function priceAgeText(ts, now) {
    if (!ts) return '';
    const m = Math.floor(((now == null ? Date.now() : now) - ts) / 60000);
    if (m < 1) return 'たった今';
    if (m < 60) return m + ' 分前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 時間前';
    return Math.floor(h / 24) + ' 日前';
}
