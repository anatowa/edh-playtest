// カード検索（カード名検索・全文検索）と、検索結果からデッキへの追加。

let cardSearchSeq = 0;
async function searchCards() {
    const input = document.getElementById('cardSearchInput');
    const resultsContainer = document.getElementById('searchResults');
    if (!input || !resultsContainer) return;

    const rawQuery = input.value.trim();
    if (!rawQuery) { input.focus(); return; }

    resultsContainer.innerHTML = '<span class="status-text">検索中...</span>';
    if (cardSearchMode === 'text') { await searchCardsByText(rawQuery, resultsContainer); return; }
    const cleanQuery = sanitizeSearchKeyword(rawQuery);
    const seq = ++cardSearchSeq;
    
    const queries = [];
    if (cleanQuery) {
        queries.push('!"' + cleanQuery + '" lang:ja');
        queries.push(cleanQuery + ' lang:ja');
        queries.push(cleanQuery);
    }
    if (rawQuery !== cleanQuery) {
        queries.push(rawQuery);
    }

    for (const q of queries) {
        const res = await scryfallSearch(q);
        if (seq !== cardSearchSeq) return;
        if (res.limited) {
            resultsContainer.innerHTML = '<span class="status-text" style="color:var(--warn);">' + SCRYFALL_BUSY_MESSAGE + '</span>';
            return;
        }
        if (res.data.length > 0) {
            renderSearchResults(res.data.slice(0, 15), resultsContainer);
            return;
        }
    }

    resultsContainer.innerHTML = '<span class="status-text">該当するカードが見つかりませんでした。</span>';
}

// -------------------------------------------------------------------------
// カード検索のモード: 'name'（カード名） / 'text'（名前・タイプ・テキストの全文検索）
// -------------------------------------------------------------------------
const CARD_SEARCH_MODE_KEY = 'edh_card_search_mode';
const TEXT_SEARCH_MAX_RESULTS = 30;
let cardSearchMode = 'name';

function setCardSearchMode(mode) {
    cardSearchMode = mode === 'text' ? 'text' : 'name';
    try { localStorage.setItem(CARD_SEARCH_MODE_KEY, cardSearchMode); } catch (e) { /* 保存できなくても動作に支障はない */ }
    const input = document.getElementById('cardSearchInput');
    if (input) input.placeholder = cardSearchMode === 'text' ? '語句（例: カードを引く 飛行）' : 'カード名（日本語 / 英語）';
    document.querySelectorAll('#searchModeToggle button').forEach(b => b.classList.toggle('active', b.dataset.mode === cardSearchMode));
    const opt = document.getElementById('searchTextOptions');
    if (opt) opt.style.display = cardSearchMode === 'text' ? '' : 'none';
}

function initCardSearchMode() {
    let saved = 'name';
    try { saved = localStorage.getItem(CARD_SEARCH_MODE_KEY) || 'name'; } catch (e) { /* 既定のまま */ }
    document.querySelectorAll('#searchModeToggle button').forEach(b => b.addEventListener('click', () => setCardSearchMode(b.dataset.mode)));
    setCardSearchMode(saved);
}

// 統率者の固有色（マナ・コストとルール文中のマナ・シンボルから求める）。例: 'wub'。無色は 'c'
function getCommanderColorIdentity() {
    if (!masterCommander || !hasCardData(masterCommander)) return '';
    const src = (String(masterCommander.manaCost || '') + ' ' + String(masterCommander.oracleText || '')).toLowerCase();
    let colors = '';
    (src.match(/\{[^}]+\}/g) || []).forEach(token => {
        ['w', 'u', 'b', 'r', 'g'].forEach(c => {
            if (!colors.includes(c) && new RegExp('(^|[^a-z])' + c + '([^a-z]|$)').test(token.replace(/[{}]/g, ''))) colors += c;
        });
    });
    return ['w', 'u', 'b', 'r', 'g'].filter(c => colors.includes(c)).join('') || 'c';
}

// 入力した語句をすべて含むカードを探す（各語は カード名・タイプ・テキスト のどれかに含まれればよい）
function buildTextSearchQuery(rawQuery) {
    const words = String(rawQuery || '').replace(/["\\]/g, ' ').split(/[\s\u3000]+/).filter(Boolean).slice(0, 6);
    return words.map(w => '(o:"' + w + '" or t:"' + w + '" or name:"' + w + '")').join(' ');
}

async function searchCardsByText(rawQuery, resultsContainer) {
    const base = buildTextSearchQuery(rawQuery);
    if (!base) { resultsContainer.innerHTML = ''; return; }
    const seq = ++cardSearchSeq;

    const limitEl = document.getElementById('searchLimitToCommander');
    const identity = (limitEl && limitEl.checked) ? getCommanderColorIdentity() : '';
    const scope = (identity ? ' id<=' + identity : '') + ' f:commander order:edhrec';
    // 日本語版を優先し、見つからなければ言語を問わず探す
    const queries = [base + ' lang:ja' + scope, base + scope];

    for (const q of queries) {
        const res = await scryfallSearch(q, { unique: 'cards' });
        if (seq !== cardSearchSeq) return;
        if (res.limited) {
            resultsContainer.innerHTML = '<span class="status-text" style="color:var(--warn);">' + SCRYFALL_BUSY_MESSAGE + '</span>';
            return;
        }
        if (res.data.length > 0) {
            renderSearchResults(res.data.slice(0, TEXT_SEARCH_MAX_RESULTS), resultsContainer, {
                total: res.total, showText: true, scopeLabel: identity ? '統率者の色のみ' : '全色'
            });
            return;
        }
    }
    resultsContainer.innerHTML = '<span class="status-text">該当するカードが見つかりませんでした。' +
        (identity ? '「統率者の色に限定」を外すと見つかるかもしれません。' : '') + '</span>';
}

// 検索結果に添える、タイプとテキストの抜粋
function searchResultTextOf(cardData) {
    const faces = Array.isArray(cardData.card_faces) ? cardData.card_faces : [];
    const type = cardData.printed_type_line || cardData.type_line || '';
    const text = cardData.printed_text || cardData.oracle_text ||
        faces.map(f => f.printed_text || f.oracle_text || '').filter(Boolean).join(' // ');
    return { type: type, text: String(text || '').replace(/\s+/g, ' ').trim() };
}

function renderSearchResults(items, resultsContainer, opts) {
    const o = opts || {};
    resultsContainer.innerHTML = '';
    resultsContainer.classList.toggle('text-mode', !!o.showText);
    const head = document.createElement('div');
    head.className = 'search-results-head';
    const countLabel = (o.total && o.total > items.length)
        ? '検索結果 ' + o.total + '件中 上位' + items.length + '件'
        : '検索結果 ' + items.length + '件';
    head.innerHTML = '<span>' + countLabel + (o.showText ? '<span class="srh-sub">人気順 ／ ' + o.scopeLabel + '</span>' : '') + '</span><button type="button">✕ 閉じる</button>';
    head.querySelector('button').addEventListener('click', () => { resultsContainer.innerHTML = ''; });
    resultsContainer.appendChild(head);
    items.forEach(cardData => {
        const cardName = cardData.printed_name || cardData.name;
        let imageUrl = '';
        if (cardData.image_uris) { imageUrl = cardData.image_uris.small; }
        else if (cardData.card_faces && cardData.card_faces[0].image_uris) { imageUrl = cardData.card_faces[0].image_uris.small; }

        const facesInfo = extractFacesFromScryfall(cardData);
        const dfcBadge = facesInfo.backFace ? ' <span style="color:#f1c40f; font-size:9px;">[両面]</span>' : '';

        const div = document.createElement('div');
        div.className = 'search-result-item';

        let textHtml = '';
        if (o.showText) {
            const info = searchResultTextOf(cardData);
            textHtml = '<div class="sr-text" title="' + escapeHtml(info.type + '\n' + info.text) + '">' +
                '<span class="sr-type">' + escapeHtml(info.type) + '</span> ' + escapeHtml(info.text) + '</div>';
        }

        div.innerHTML = '<img src="' + escapeHtml(imageUrl) + '" alt="' + escapeHtml(cardName) + '" title="クリックで拡大">' +
            '<div class="sr-name">' + escapeHtml(cardName) + dfcBadge + textHtml + '</div>' +
            '<div class="sr-actions">' +
            '<button class="secondary-btn accent btn-add-main" title="メインデッキに追加">＋メイン</button>' +
            '<button class="secondary-btn btn-add-cand" title="候補カード枠に追加">＋候補</button>' +
            '</div>';

        div.querySelector('img').addEventListener('click', () => {
            const normalImg = facesInfo.frontImageUrl || imageUrl;
            openModal(normalImg, cardName);
        });
        
        div.querySelector('.btn-add-main').addEventListener('click', () => addCardToTextArea(cardName, 'main', cardData));
        div.querySelector('.btn-add-cand').addEventListener('click', () => addCardToTextArea(cardName, 'candidate', cardData));
        resultsContainer.appendChild(div);
    });
}

function addCardToTextArea(cardName, targetType, cardDataObj = null) {
    const targetId = targetType === 'main' ? 'deckInput' : 'candidateInput';
    const textarea = document.getElementById(targetId);
    
    if (cardDataObj) {
        let cache = getCardCache();
        const facesInfo = extractFacesFromScryfall(cardDataObj);

        let typeLine = cardDataObj.type_line || '';
        let oracleText = cardDataObj.oracle_text || (cardDataObj.card_faces ? cardDataObj.card_faces.map(f => f.oracle_text).join(' ') : '') || '';
        let manaCost = cardDataObj.mana_cost || (cardDataObj.card_faces ? cardDataObj.card_faces[0].mana_cost : '') || '';
        let cmc = cardDataObj.cmc !== undefined ? cardDataObj.cmc : 0;
        let isLand = BASIC_LAND_NAMES.includes(cardName) || typeLine.toLowerCase().includes('land');

        let cardObj = {
            uid: 'card_' + Math.random().toString(36).substr(2, 9),
            name: cardName,
            imageUrl: facesInfo.frontImageUrl || '',
            backFace: facesInfo.backFace,
            typeLine: typeLine,
            oracleText: oracleText,
            manaCost: manaCost,
            cmc: cmc,
            isLand: isLand,
            producedMana: Array.isArray(cardDataObj.produced_mana) ? cardDataObj.produced_mana : [],
            commanderLegality: commanderLegalityOf(cardDataObj)
        };

        cache[cardName] = createSafeCardObject(cardObj, cardName);
        saveCardCache(cache);
    }

    if (textarea) {
        let val = textarea.value.trim();
        textarea.value = val ? (val + '\n1 ' + cardName) : ('1 ' + cardName);
        showToast("🎵「" + cardName + "」を" + (targetType === 'main' ? 'メイン' : '候補枠') + "に追加しました");
        loadDeckData();
    }
}
