// デッキが出すトークンなどの一覧（実物で遊ぶ前に用意するものを確かめる）。
// Scryfall の「関連カード」から、デッキのカードが出すトークン・紋章・補助カードを集めて並べる。
// 送るのは、ルール文にトークンなどの語があるカードの名前だけ。利用者が一覧を開いたときにだけ問い合わせる

const DECK_TOKEN_NAME_BATCH = 8;
const DECK_TOKEN_ID_BATCH = 20;
let deckTokenSeq = 0;
// 最後に取った一覧。同じデッキで開き直したときと、一人回しのトークン生成の候補に使う（ページを閉じるまで）
let deckTokenMemo = null;

function deckTokenSources() {
    return tokenSourceNames(masterCommander, masterDeck || []);
}

function deckTokenSignature(src) {
    return src.names.concat(['|'], src.unknown).join('\n');
}

function updateDeckTokensButton() {
    const btn = document.getElementById('deckTokensBtn');
    if (btn) btn.style.display = getDeckTotalCount() > 0 ? '' : 'none';
}

// いまのデッキについて取得済みなら、その一覧。まだなら null
function getDeckTokenList() {
    if (!deckTokenMemo || deckTokenMemo.signature !== deckTokenSignature(deckTokenSources())) return null;
    return deckTokenMemo.list;
}

function chunkList(list, size) {
    const chunks = [];
    for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
    return chunks;
}

// names のカードが出すトークンなどを Scryfall から集める。
// 関連カードは英語版にしか付いていないので、日本語名のカードは「名前 → カードの id → 英語版」の順にたどる。
// 戻り値: { limited, list, missed（名前が一致しなかったカード） }
async function fetchDeckTokens(names, isCancelled, onProgress) {
    const partsByName = new Map();      // カード名 -> 関連カードの配列
    const oracleByName = new Map();     // カード名 -> oracle_id（英語版を探し直すもの）
    const missed = [];
    const fail = { limited: true, list: [], missed: [] };
    const firstParts = (prints) => {
        for (const p of prints) {
            const parts = relatedTokenPartsOf(p);
            if (parts.length > 0) return parts;
        }
        return [];
    };

    // 1) 名前でカードを探す（日本語版 → 見つからなければ言語を問わず）
    let done = 0;
    for (const chunk of chunkList(names, DECK_TOKEN_NAME_BATCH)) {
        onProgress('カードを確認中… ' + done + ' / ' + names.length);
        const res = await fetchPrintsByNames(chunk, 'lang:ja', isCancelled);
        if (isCancelled()) return fail;
        if (res.limited) return fail;
        const rest = chunk.filter(n => !res.byName.has(n));
        const other = rest.length > 0 ? await fetchPrintsByNames(rest, '', isCancelled) : { limited: false, byName: new Map() };
        if (isCancelled() || other.limited) return fail;
        chunk.forEach(name => {
            const prints = res.byName.get(name) || other.byName.get(name) || [];
            if (prints.length === 0) { missed.push(name); return; }
            const parts = firstParts(prints);
            if (parts.length > 0) partsByName.set(name, parts);
            else if (prints[0].oracle_id && prints.every(p => p.lang !== 'en')) oracleByName.set(name, prints[0].oracle_id);
        });
        done += chunk.length;
    }

    // 2) 英語版を引いて、関連カードを読む
    const oracleIds = [...new Set(oracleByName.values())];
    for (const chunk of chunkList(oracleIds, DECK_TOKEN_ID_BATCH)) {
        onProgress('出すトークンを確認中…');
        const res = await scryfallSearch('(' + chunk.map(id => 'oracleid:' + id).join(' or ') + ')', { unique: 'cards' });
        if (isCancelled() || res.limited) return fail;
        oracleByName.forEach((oracleId, name) => {
            const parts = firstParts(res.data.filter(c => c.oracle_id === oracleId));
            if (parts.length > 0) partsByName.set(name, parts);
        });
    }

    // 3) トークンそのもの（サイズ・色・能力・画像）を引く
    const partNameById = new Map();
    partsByName.forEach(parts => parts.forEach(p => partNameById.set(p.id, p.name)));
    const tokensById = {};
    for (const chunk of chunkList([...partNameById.keys()], DECK_TOKEN_ID_BATCH)) {
        onProgress('トークンの情報を取得中…');
        const res = await scryfallSearch('(' + chunk.map(id => 'scryfallid:' + id).join(' or ') + ')');
        if (isCancelled() || res.limited) return fail;
        res.data.forEach(c => { if (partNameById.has(c.id)) tokensById[c.id] = tokenInfoFromScryfall(c, partNameById.get(c.id)); });
    }

    const sources = names.filter(n => partsByName.has(n)).map(n => ({ name: n, partIds: partsByName.get(n).map(p => p.id) }));
    return { limited: false, list: buildDeckTokenList(sources, tokensById), missed: missed };
}

async function openDeckTokens() {
    const modal = document.getElementById('deckTokensModal');
    const box = document.getElementById('deckTokensBody');
    if (!modal || !box) return;
    const seq = ++deckTokenSeq;
    const src = deckTokenSources();
    const signature = deckTokenSignature(src);
    modal.classList.add('show');
    setDeckTokensCopyEnabled(false);

    if (deckTokenMemo && deckTokenMemo.signature === signature) {
        renderDeckTokens(deckTokenMemo, src);
        return;
    }
    if (src.names.length === 0) {
        deckTokenMemo = { signature: signature, list: [], missed: [] };
        renderDeckTokens(deckTokenMemo, src);
        return;
    }
    if (Date.now() < scryfallBlockedUntil) {
        box.innerHTML = '<span class="status-text" style="color:var(--warn);">' + escapeHtml(SCRYFALL_BUSY_MESSAGE) + '</span>';
        return;
    }
    const setStatus = (text) => { if (seq === deckTokenSeq) box.innerHTML = '<span class="status-text">' + escapeHtml(text) + '</span>'; };
    setStatus('カードを確認中…');
    const res = await fetchDeckTokens(src.names, () => seq !== deckTokenSeq, setStatus);
    if (seq !== deckTokenSeq) return;
    if (res.limited) {
        box.innerHTML = '<span class="status-text" style="color:var(--warn);">' + escapeHtml(SCRYFALL_BUSY_MESSAGE) + '</span>';
        return;
    }
    deckTokenMemo = { signature: signature, list: res.list, missed: res.missed };
    renderDeckTokens(deckTokenMemo, src);
}

function setDeckTokensCopyEnabled(on) {
    const btn = document.getElementById('deckTokensCopyBtn');
    if (btn) btn.disabled = !on;
}

function renderDeckTokens(memo, src) {
    const box = document.getElementById('deckTokensBody');
    const sub = document.getElementById('deckTokensSub');
    if (!box) return;
    const list = memo.list;
    if (sub) sub.innerText = list.length > 0 ? list.length + '種類。カードの絵をクリックすると拡大します' : '';
    setDeckTokensCopyEnabled(list.length > 0);

    const notes = [];
    if (memo.missed.length > 0) notes.push('名前が一致せず調べられなかったカード: ' + memo.missed.join('、'));
    if (src.unknown.length > 0) notes.push('カード情報が未取得で調べていないカードが ' + src.unknown.length + '種あります（一括取得のあとで開き直してください）');
    const notesHtml = notes.map(n => '<div class="deck-token-note">⚠ ' + escapeHtml(n) + '</div>').join('');

    if (list.length === 0) {
        box.innerHTML = notesHtml + '<span class="status-text">トークンなどを出すカードは見つかりませんでした。</span>';
        return;
    }
    box.innerHTML = notesHtml + '<div class="deck-token-grid">' + list.map((t, i) => {
        const img = t.imageUrl
            ? '<img src="' + escapeHtml(t.imageUrl) + '" alt="' + escapeHtml(t.name) + '" loading="lazy" data-token-index="' + i + '" title="クリックで拡大">'
            : '<div class="deck-token-noimg">' + escapeHtml(tokenNameJa(t.name)) + '</div>';
        return '<div class="deck-token-item">' + img +
            '<div class="deck-token-name">' + escapeHtml(tokenLabelOf(t)) + ' ' + colorIdentityIconsHtml(t.colors) + '</div>' +
            '<div class="deck-token-type">' + escapeHtml((tokenNameJa(t.name) !== t.name ? t.name + ' ／ ' : '') + t.typeLine) + '</div>' +
            '<div class="deck-token-from" title="' + escapeHtml(t.sources.join('\n')) + '"><span>出すカード</span> ' + escapeHtml(t.sources.join('、')) + '</div>' +
            '</div>';
    }).join('') + '</div>';
    box.querySelectorAll('img[data-token-index]').forEach(el => {
        const t = list[Number(el.dataset.tokenIndex)];
        el.addEventListener('click', () => openModal(t.imageUrl, tokenLabelOf(t)));
    });
}

function copyDeckTokenList() {
    const list = getDeckTokenList();
    if (!list || list.length === 0) return;
    navigator.clipboard.writeText(deckTokenListText(list)).then(() => {
        showToast('トークンの一覧をコピーしました！');
    });
}

function closeDeckTokens() {
    deckTokenSeq++;
    const modal = document.getElementById('deckTokensModal');
    if (modal) modal.classList.remove('show');
}

// 一人回しのトークン生成に出す候補。一覧をまだ開いていなければ空
function getDeckTokenPresets() {
    return deckTokenPresets(getDeckTokenList() || []);
}
