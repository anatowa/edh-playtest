// Scryfall API への問い合わせ。
// 利用制限を守るため、問い合わせは必ず scryfallSearch を通す（間隔を空けて1件ずつ送る）。

function fetchCardData(cardName) {
    const cleanName = sanitizeSearchKeyword(cardName) || String(cardName || '').trim();
    
    let cache = getCardCache();
    if (cache[cardName]) {
        return createSafeCardObject(cache[cardName], cardName);
    }
    if (cache[cleanName]) {
        return createSafeCardObject({ ...cache[cleanName], name: cardName }, cardName);
    }

    const imageUrl = '';
    const isLand = BASIC_LAND_NAMES.includes(cleanName) || cleanName.toLowerCase().includes('land') || cleanName.toLowerCase().includes('lands');

    const cardObj = {
        uid: 'card_' + Math.random().toString(36).substr(2, 9),
        name: cardName,
        imageUrl: imageUrl,
        backFace: null,
        typeLine: isLand ? 'Basic Land' : 'Other',
        oracleText: '',
        manaCost: '',
        cmc: 0,
        isLand: isLand
    };

    const safeObj = createSafeCardObject(cardObj, cardName);
    // キャッシュには写しを入れる（返したカードはデッキごとのタグなどで書き換えるので、キャッシュに混ざらないように）
    cache[cardName] = createSafeCardObject(safeObj, cardName);
    saveCardCache(cache);

    return safeObj;
}

// -------------------------------------------------------------------------
// Scryfall への問い合わせは必ずここを通す。
// 1件ずつ順番に、間隔を空けて送る（短時間に連続で送ると利用制限を受けるため）。
// -------------------------------------------------------------------------
const SCRYFALL_MIN_INTERVAL_MS = 600;
const SCRYFALL_COOLDOWN_MS = 65000;
const SCRYFALL_BUSY_MESSAGE = 'Scryfall の利用制限にかかりました。1分ほど待ってからもう一度お試しください';
let scryfallQueue = Promise.resolve();
let scryfallLastRequestAt = 0;
let scryfallBlockedUntil = 0;

// 戻り値: { ok, limited, data, hasMore }。limited は利用制限・通信失敗（＝「見つからない」とは別）
function scryfallSearch(query, opts) {
    const unique = (opts && opts.unique) || 'prints';
    const run = async () => {
        if (Date.now() < scryfallBlockedUntil) return { ok: false, limited: true, data: [], hasMore: false };
        const wait = scryfallLastRequestAt + SCRYFALL_MIN_INTERVAL_MS - Date.now();
        if (wait > 0) await sleep(wait);
        scryfallLastRequestAt = Date.now();

        const url = 'https://api.scryfall.com/cards/search?q=' + encodeURIComponent(query) + '&unique=' + unique;
        try {
            const response = await fetch(url);
            if (response.status === 429) {
                scryfallBlockedUntil = Date.now() + SCRYFALL_COOLDOWN_MS;
                return { ok: false, limited: true, data: [], hasMore: false };
            }
            if (response.ok) {
                const json = await response.json();
                return { ok: true, limited: false, data: json.data || [], hasMore: json.has_more === true, total: json.total_cards || (json.data || []).length };
            }
            // 404 は「該当なし」
            return { ok: false, limited: false, data: [], hasMore: false };
        } catch (err) {
            // 利用制限時は応答を読めず通信エラーになることがあるため、同様にしばらく止める
            console.error(err);
            scryfallBlockedUntil = Date.now() + SCRYFALL_COOLDOWN_MS;
            return { ok: false, limited: true, data: [], hasMore: false };
        }
    };
    const result = scryfallQueue.then(run, run);
    scryfallQueue = result.catch(() => {});
    return result;
}

// 実際のカード画像を持つ印刷を選ぶ（Scryfall の仮画像は除く）
function pickPrintWithImage(prints) {
    for (const cardData of (prints || [])) {
        if (cardData.image_status === 'placeholder' || cardData.image_status === 'missing') continue;
        const imageUrl = extractFacesFromScryfall(cardData).frontImageUrl;
        if (imageUrl) return { cardData: cardData, imageUrl: imageUrl };
    }
    return null;
}

// 検索に使う名前。「：」などの記号はカード名の一部なので残し、括弧書きの注記だけ除く
function scryfallQueryName(name) {
    return String(name || '').replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').replace(/"/g, '').replace(/\s+/g, ' ').trim();
}

// Scryfall のカードが持つ名前（日本語名・英語名・各面の名前）
function scryfallCardNameKeys(cardData) {
    const keys = [cardData.printed_name, cardData.name];
    (cardData.card_faces || []).forEach(f => { keys.push(f.printed_name, f.name); });
    return keys.filter(k => !!k).map(normalizeCardNameKey);
}

// 複数のカード名をまとめて完全一致検索し、名前ごとの印刷一覧を返す。
// 結果が1ページに収まらなかった場合は、見つからなかった分を半分に分けて検索し直す。
async function fetchPrintsByNames(names, langFilter, isCancelled) {
    const byName = new Map();
    if (names.length === 0 || isCancelled()) return { limited: false, byName: byName };

    const clause = names.map(n => '!"' + scryfallQueryName(n) + '"').join(' or ');
    const res = await scryfallSearch((langFilter ? langFilter + ' ' : '') + '(' + clause + ')');
    if (res.limited) return { limited: true, byName: byName };

    names.forEach(n => {
        const key = normalizeCardNameKey(n);
        const prints = res.data.filter(c => scryfallCardNameKeys(c).includes(key));
        if (prints.length > 0) byName.set(n, prints);
    });

    const unresolved = names.filter(n => !byName.has(n));
    if (res.hasMore && unresolved.length > 0 && names.length > 1) {
        const mid = Math.ceil(unresolved.length / 2);
        for (const part of [unresolved.slice(0, mid), unresolved.slice(mid)]) {
            const sub = await fetchPrintsByNames(part, langFilter, isCancelled);
            if (sub.limited) return { limited: true, byName: byName };
            sub.byName.forEach((v, k) => byName.set(k, v));
        }
    }
    return { limited: false, byName: byName };
}
