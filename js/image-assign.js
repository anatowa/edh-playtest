// カード画像・データの割り当て。
// 1枚ずつ候補から選ぶモーダルと、未取得カードをまとめて取得する処理。

function openImageAssignModal(cardName) {
    const modal = document.getElementById('imageAssignModal');
    const titleEl = document.getElementById('imageAssignModalTitle');
    const resultsContainer = document.getElementById('imageAssignResults');

    if (titleEl) {
        titleEl.innerHTML = '「' + escapeHtml(cardName) + '」の画像を選択' +
            '<div class="image-assign-search">' +
            '<input type="text" id="imageAssignSearchInput" value="' + escapeHtml(cardName) + '" placeholder="カード名（日本語 または 英語名）">' +
            '<button class="secondary-btn" id="imageAssignReSearchBtn">🔍 検索</button>' +
            '</div>';

        const inputEl = document.getElementById('imageAssignSearchInput');
        const btnEl = document.getElementById('imageAssignReSearchBtn');
        if (btnEl && inputEl) {
            btnEl.addEventListener('click', () => {
                fetchCardCandidatesForAssign(cardName, inputEl.value);
            });
            inputEl.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') fetchCardCandidatesForAssign(cardName, inputEl.value);
            });
        }
    }

    if (resultsContainer) {
        resultsContainer.innerHTML = '<span class="status-text" style="color:#aaa; grid-column: 1 / -1; text-align:center; padding:20px;">検索中...</span>';
    }
    if (modal) modal.style.display = 'flex';

    fetchCardCandidatesForAssign(cardName, cardName);
}

let imageAssignSearchSeq = 0;
async function fetchCardCandidatesForAssign(originalName, searchQuery) {
    const rawTrimmed = String(searchQuery || '').trim();
    const cleaned = sanitizeSearchKeyword(rawTrimmed);
    if (!rawTrimmed && !cleaned) return;
    // 後から始めた検索だけを反映する（古い検索結果での上書きを防ぐ）
    const seq = ++imageAssignSearchSeq;

    const resultsContainer = document.getElementById('imageAssignResults');
    if (resultsContainer) {
        resultsContainer.innerHTML = '<span class="status-text" style="color:#aaa; grid-column: 1 / -1; text-align:center; padding:20px;">検索中...</span>';
    }

    const candidateQueries = [];
    if (cleaned) {
        candidateQueries.push('!"' + cleaned + '" lang:ja');
        candidateQueries.push(cleaned + ' lang:ja');
        candidateQueries.push('!"' + cleaned + '"');
        candidateQueries.push(cleaned);
    }
    if (rawTrimmed && rawTrimmed !== cleaned) {
        candidateQueries.push(rawTrimmed + ' lang:ja');
        candidateQueries.push(rawTrimmed);
    }

    for (const q of candidateQueries) {
        const res = await scryfallSearch(q);
        if (seq !== imageAssignSearchSeq) return;
        if (res.limited) {
            if (resultsContainer) {
                resultsContainer.innerHTML = '<span class="status-text" style="color:var(--warn); grid-column: 1 / -1; text-align:center; padding:20px;">' + SCRYFALL_BUSY_MESSAGE + '</span>';
            }
            return;
        }
        if (res.data.length > 0) {
            renderImageAssignCandidates(res.data.slice(0, 30), originalName);
            return;
        }
    }

    if (resultsContainer) {
        resultsContainer.innerHTML = '<span class="status-text" style="color:#ff6b6b; grid-column: 1 / -1; text-align:center; padding:20px;">該当するカードが見つかりませんでした。<br><span style="font-size:11px; color:#aaa;">上の検索欄に英語名（例: Swords to Plowshares, Swamp）や短いキーワードを入れて再検索してください。</span></span>';
    }
}

function renderImageAssignCandidates(items, originalName) {
    const container = document.getElementById('imageAssignResults');
    if (!container) return;
    container.innerHTML = '';

    items.forEach(cardData => {
        const cardName = cardData.printed_name || cardData.name;
        const setName = (cardData.set_name || cardData.set || '').toUpperCase();
        const facesInfo = extractFacesFromScryfall(cardData);
        const imageUrl = facesInfo.frontImageUrl;

        if (!imageUrl) return;

        const dfcLabel = facesInfo.backFace ? '<br><span style="color:var(--act-yellow); font-size:10px;">🔄 両面 (' + escapeHtml(facesInfo.backFace.name) + ')</span>' : '';

        const itemDiv = document.createElement('div');
        itemDiv.className = 'image-assign-item';
        
        itemDiv.innerHTML = '<img src="' + escapeHtml(imageUrl) + '" alt="' + escapeHtml(cardName) + '" loading="lazy">' +
            '<div class="ia-name">' + escapeHtml(cardName) + '<br><span style="color: var(--muted); font-size: 9.5px;">(' + escapeHtml(setName) + ')</span>' + dfcLabel + '</div>';

        itemDiv.addEventListener('click', () => {
            assignSelectedImageToCard(originalName, cardData, imageUrl);
        });


        container.appendChild(itemDiv);
    });
}

// カード情報が未取得（名前だけの仮データ）で、タグも初期値のままかどうか
function looksLikePlaceholderCard(c) {
    if (!c || typeof c !== 'object') return false;
    if (c.oracleText || c.manaCost) return false;
    if (c.typeLine && c.typeLine !== 'Other' && c.typeLine !== 'Basic Land') return false;

    // 自動推定された値から手で変更されていれば、ユーザーの設定として残す
    const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
    const defaultSources = c.isLand ? [] : inferDefaultManaSources(c);
    if (Array.isArray(c.manaSources) && !sameSet(c.manaSources, defaultSources)) return false;
    if (!Array.isArray(c.roles) || c.roles.length === 0) return true;
    return sameSet(c.roles, inferDefaultRoles(c));
}

function applyImageUrlToCardObj(cardObj, targetName, normalizedTargetName, imageUrl, cardData, backFace, keepZone = false) {
    if (!cardObj || typeof cardObj !== 'object') return false;
    const cName = String(cardObj.name || '');
    const cNorm = sanitizeSearchKeyword(cName);
    if (cName === targetName || (normalizedTargetName && cNorm === normalizedTargetName)) {
        const wasPlaceholder = looksLikePlaceholderCard(cardObj);
        const sourcesWereDefault = hasDefaultManaSources(cardObj);
        cardObj.imageUrl = imageUrl;
        cardObj.backFace = backFace ? { ...backFace } : null;
        if (cardData) {
            if (cardData.type_line) cardObj.typeLine = cardData.type_line;
            // 両面カードはマナコストが第1面にしか無い
            const faceCost = (cardData.card_faces && cardData.card_faces[0] && cardData.card_faces[0].mana_cost) || '';
            if (cardData.mana_cost !== undefined || faceCost) cardObj.manaCost = cardData.mana_cost || faceCost;
            if (cardData.cmc !== undefined) cardObj.cmc = cardData.cmc;
            const oracle = cardData.oracle_text || (cardData.card_faces ? cardData.card_faces.map(f => f.oracle_text).join(' ') : '');
            if (oracle) cardObj.oracleText = oracle;

            // 仮データだったカードは、取得した情報から枠・マナソースを推定し直す
            if (wasPlaceholder) {
                const isLand = BASIC_LAND_NAMES.includes(cName) || String(cardObj.typeLine || '').toLowerCase().includes('land');
                if (!keepZone) cardObj.isLand = isLand;
                const fresh = createSafeCardObject({ name: cName, typeLine: cardObj.typeLine, oracleText: cardObj.oracleText, manaCost: cardObj.manaCost, cmc: cardObj.cmc, isLand: isLand, producedMana: Array.isArray(cardData.produced_mana) ? cardData.produced_mana : [] }, cName);
                cardObj.roles = fresh.roles;
                cardObj.manaSources = fresh.manaSources;
            }

            // 出せるマナの色からマナソースを付ける（土地も対象。手で変更したタグは残す）
            cardObj.producedMana = Array.isArray(cardData.produced_mana) ? [...cardData.produced_mana] : [];
            if (sourcesWereDefault) cardObj.manaSources = manaSourcesFromProduced(cardObj.producedMana);
            if (commanderLegalityOf(cardData)) cardObj.commanderLegality = commanderLegalityOf(cardData);
        }
        return true;
    }
    return false;
}

// Scryfall のカードデータを指定名のカードへ反映する（画面の再描画は呼び出し側で行う）
function applyScryfallDataToCard(originalName, cardData, imageUrl) {
    const targetName = String(originalName || '').trim();
    const normalizedTarget = sanitizeSearchKeyword(targetName);
    if (!targetName || !imageUrl) return false;

    const facesInfo = extractFacesFromScryfall(cardData);
    const backFace = facesInfo.backFace;

    let cache = getCardCache();
    let existingCached = cache[targetName] || cache[normalizedTarget] || null;
    const reinferTags = !existingCached || looksLikePlaceholderCard(existingCached);
    const reinferSources = reinferTags || hasDefaultManaSources(existingCached);

    let typeLine = (cardData && cardData.type_line) || (existingCached && existingCached.typeLine) || '';
    let oracleText = (cardData && (cardData.oracle_text || (cardData.card_faces ? cardData.card_faces.map(f => f.oracle_text).join(' ') : ''))) || (existingCached && existingCached.oracleText) || '';
    let manaCost = (cardData && cardData.mana_cost !== undefined ? cardData.mana_cost : (cardData && cardData.card_faces && cardData.card_faces[0] ? cardData.card_faces[0].mana_cost : '')) || (existingCached && existingCached.manaCost) || '';
    let cmc = (cardData && cardData.cmc !== undefined) ? cardData.cmc : ((existingCached && existingCached.cmc) || 0);
    let isLand = BASIC_LAND_NAMES.includes(targetName) || BASIC_LAND_NAMES.includes(normalizedTarget) || typeLine.toLowerCase().includes('land');

    let baseCard = {
        uid: (existingCached && existingCached.uid) || ('card_' + Math.random().toString(36).substr(2, 9)),
        name: targetName,
        imageUrl: imageUrl,
        backFace: backFace,
        typeLine: typeLine,
        oracleText: oracleText,
        manaCost: manaCost,
        cmc: cmc,
        isLand: isLand,
        roles: !reinferTags && Array.isArray(existingCached.roles) ? existingCached.roles : undefined,
        manaSources: !reinferSources && Array.isArray(existingCached.manaSources) ? existingCached.manaSources : undefined,
        producedMana: cardData && Array.isArray(cardData.produced_mana) ? cardData.produced_mana : [],
        commanderLegality: commanderLegalityOf(cardData) || (existingCached && existingCached.commanderLegality) || ''
    };

    const safeUpdatedCard = createSafeCardObject(baseCard, targetName);
    safeUpdatedCard.imageUrl = imageUrl;
    safeUpdatedCard.backFace = backFace ? { ...backFace } : null;

    cache[targetName] = safeUpdatedCard;
    if (normalizedTarget && normalizedTarget !== targetName) {
        cache[normalizedTarget] = { ...safeUpdatedCard, name: normalizedTarget };
    }
    saveCardCache(cache);

    if (masterCommander) {
        applyImageUrlToCardObj(masterCommander, targetName, normalizedTarget, imageUrl, cardData, backFace);
    }
    if (Array.isArray(masterDeck)) {
        masterDeck.forEach(c => applyImageUrlToCardObj(c, targetName, normalizedTarget, imageUrl, cardData, backFace));
    }
    if (Array.isArray(candidateDeck)) {
        candidateDeck.forEach(c => applyImageUrlToCardObj(c, targetName, normalizedTarget, imageUrl, cardData, backFace));
    }
    if (Array.isArray(battlefield)) {
        battlefield.forEach(c => applyImageUrlToCardObj(c, targetName, normalizedTarget, imageUrl, cardData, backFace, true));
    }
    if (Array.isArray(hand)) {
        hand.forEach(c => applyImageUrlToCardObj(c, targetName, normalizedTarget, imageUrl, cardData, backFace));
    }
    if (Array.isArray(library)) {
        library.forEach(c => applyImageUrlToCardObj(c, targetName, normalizedTarget, imageUrl, cardData, backFace));
    }

    if (currentDeckId && decksData[currentDeckId]) {
        if (!decksData[currentDeckId].customCardData) {
            decksData[currentDeckId].customCardData = {};
        }
        const customMap = decksData[currentDeckId].customCardData;
        [targetName, normalizedTarget].forEach(k => {
            if (!k) return;
            const prev = customMap[k] || {};
            customMap[k] = {
                ...prev,
                roles: (!reinferTags && prev.roles) || [...(safeUpdatedCard.roles || [])],
                manaSources: (!reinferSources && prev.manaSources) || [...(safeUpdatedCard.manaSources || [])],
                producedMana: [...(safeUpdatedCard.producedMana || [])],
                commanderLegality: safeUpdatedCard.commanderLegality || prev.commanderLegality || '',
                imageUrl: imageUrl,
                backFace: backFace ? { ...backFace } : null
            };
        });
        saveDecksToStorage();
    }
    return true;
}

function assignSelectedImageToCard(originalName, cardData, imageUrl) {
    if (!applyScryfallDataToCard(originalName, cardData, imageUrl)) return;
    const hasBack = !!extractFacesFromScryfall(cardData).backFace;

    closeImageAssignModal();
    renderBuilderPreview();
    renderPlayBoard();
    showToast('「' + String(originalName || '').trim() + '」に選択したイラスト' + (hasBack ? '（両面）' : '') + 'を割り当てました！');
}

// =========================================================================
// 画像が未設定のカードをまとめて取得
// =========================================================================
let bulkFetchToken = 0;
let bulkFetchRunning = false;

function getMissingImageCardNames() {
    const names = [];
    [masterCommander, ...(masterDeck || []), ...(candidateDeck || [])].forEach(c => {
        if (!c || typeof c !== 'object' || !c.name || c.isToken || names.includes(c.name)) return;
        // 統率者戦での扱い（禁止カードの確認に使う）が未取得のカードも、取得し直す
        if (!c.imageUrl || !hasCardData(c) || !Array.isArray(c.producedMana) || !c.commanderLegality) names.push(c.name);
    });
    return names;
}

function updateBulkFetchButton() {
    updateViewerOpenButton();
    const btn = document.getElementById('bulkFetchBtn');
    if (!btn || bulkFetchRunning) return;
    const count = getMissingImageCardNames().length;
    btn.style.display = count > 0 ? '' : 'none';
    btn.innerText = '🖼️ 未取得の画像・カード情報を一括取得 (' + count + '種)';
}

const BULK_FETCH_BATCH_SIZE = 8;
const bulkFetchFailedNames = new Set();
let bulkFetchAutoPending = false;

// 画像が未設定のカードをまとめて取得する。
// 名前が完全一致するカードだけを採用し、日本語版の画像を優先、無ければ同じカードの英語版を使う。
// opts.auto: デッキ読み込み時の自動実行（一度見つからなかった名前は再検索しない）
async function fetchMissingCardData(opts) {
    const auto = !!(opts && opts.auto === true);
    if (bulkFetchRunning) {
        // 自動実行は前の取得が止まってからやり直す。ボタンをもう一度押した場合は中断
        if (auto) bulkFetchAutoPending = true;
        else bulkFetchToken++;
        return;
    }

    let names = getMissingImageCardNames();
    if (auto) names = names.filter(n => !bulkFetchFailedNames.has(n));
    if (names.length === 0) return;
    if (Date.now() < scryfallBlockedUntil) {
        if (!auto) showToast(SCRYFALL_BUSY_MESSAGE, 'warn');
        return;
    }

    const btn = document.getElementById('bulkFetchBtn');
    const token = ++bulkFetchToken;
    const isCancelled = () => token !== bulkFetchToken;
    bulkFetchRunning = true;
    let found = 0;
    let missed = 0;
    let done = 0;
    let limited = false;

    const updateLabel = () => {
        if (btn) btn.innerText = '⏹ 画像を取得中… ' + done + ' / ' + names.length + '（クリックで中断）';
    };
    const chunksOf = (list) => {
        const chunks = [];
        for (let i = 0; i < list.length; i += BULK_FETCH_BATCH_SIZE) chunks.push(list.slice(i, i + BULK_FETCH_BATCH_SIZE));
        return chunks;
    };
    // すでに画像が設定されているカードは、その画像を変えずにカード情報だけ補う
    const currentImageOf = (name) => {
        const card = [masterCommander, ...(masterDeck || []), ...(candidateDeck || [])].find(c => c && c.name === name && c.imageUrl);
        return card ? card.imageUrl : '';
    };
    const applyHit = (name, hit) => {
        if (hit && applyScryfallDataToCard(name, hit.cardData, currentImageOf(name) || hit.imageUrl)) {
            found++;
            bulkFetchFailedNames.delete(name);
        } else {
            missed++;
            bulkFetchFailedNames.add(name);
        }
        done++;
    };

    try {
        updateLabel();

        // 1) 日本語版を探す
        const needEnglishByOracle = new Map();   // 日本語版はあるが画像が無い: name -> oracle_id
        const needEnglishByName = [];            // 日本語版が見つからない
        const needKeywordSearch = [];            // 完全一致検索では見つからない
        for (const chunk of chunksOf(names)) {
            if (isCancelled()) break;
            const res = await fetchPrintsByNames(chunk, 'lang:ja', isCancelled);
            if (isCancelled()) break;
            if (res.limited) { limited = true; break; }
            chunk.forEach(name => {
                const prints = res.byName.get(name) || [];
                const hit = pickPrintWithImage(prints);
                if (hit) applyHit(name, hit);
                else if (prints.length > 0 && prints[0].oracle_id) needEnglishByOracle.set(name, prints[0].oracle_id);
                else needEnglishByName.push(name);
            });
            updateLabel();
            renderBuilderPreview();
        }

        // 2) 日本語版に画像が無いカードは、同じカードの英語版を使う
        for (const chunk of chunksOf([...needEnglishByOracle.keys()])) {
            if (isCancelled() || limited) break;
            const ids = [...new Set(chunk.map(n => needEnglishByOracle.get(n)))];
            const res = await scryfallSearch('(' + ids.map(id => 'oracleid:' + id).join(' or ') + ')');
            if (isCancelled()) break;
            if (res.limited) { limited = true; break; }
            chunk.forEach(name => {
                const oracleId = needEnglishByOracle.get(name);
                applyHit(name, pickPrintWithImage(res.data.filter(c => c.oracle_id === oracleId)));
            });
            updateLabel();
            renderBuilderPreview();
        }

        // 3) 日本語版が無いカード（英語名で書かれたカードなど）は英語版を探す
        for (const chunk of chunksOf(needEnglishByName)) {
            if (isCancelled() || limited) break;
            const res = await fetchPrintsByNames(chunk, '', isCancelled);
            if (isCancelled()) break;
            if (res.limited) { limited = true; break; }
            chunk.forEach(name => {
                const hit = pickPrintWithImage(res.byName.get(name) || []);
                if (hit) applyHit(name, hit);
                else needKeywordSearch.push(name);
            });
            updateLabel();
            renderBuilderPreview();
        }

        // 4) 記号を含む名前は完全一致検索に掛からないことがあるため、キーワードで探し直す。
        //    採用するのは、返ってきた候補のうち名前が完全に一致するものだけ。
        for (const name of needKeywordSearch) {
            if (isCancelled() || limited) break;
            const key = normalizeCardNameKey(name);
            const keyword = sanitizeSearchKeyword(name);
            let hit = null;
            for (const q of (keyword ? [keyword + ' lang:ja', keyword] : [])) {
                const res = await scryfallSearch(q);
                if (isCancelled()) break;
                if (res.limited) { limited = true; break; }
                hit = pickPrintWithImage(res.data.filter(c => scryfallCardNameKeys(c).includes(key)));
                if (hit) break;
            }
            if (isCancelled() || limited) break;
            applyHit(name, hit);
            updateLabel();
        }
    } finally {
        bulkFetchRunning = false;
        if (masterCommander || (masterDeck || []).length > 0) renderBuilderPreview();
        renderPlayBoard();
        if (bulkFetchAutoPending) {
            bulkFetchAutoPending = false;
            setTimeout(() => fetchMissingCardData({ auto: true }), 0);
        }
    }

    const interrupted = isCancelled();
    if (interrupted && auto) return;
    if (limited) {
        showToast(SCRYFALL_BUSY_MESSAGE + '（' + found + '種は取得済み。右上の一括取得ボタンで続きから再開できます）', 'warn');
        return;
    }
    if (found === 0 && missed === 0) return;
    let msg = found + '種の画像・カード情報を取得しました';
    if (missed > 0) msg += '（' + missed + '種は名前が一致せず。カードをクリックして個別に検索できます）';
    if (interrupted) msg = '取得を中断しました（' + found + '種を取得済み）';
    showToast(msg, missed > 0 || interrupted ? 'warn' : undefined);
}

function closeImageAssignModal() {
    imageAssignSearchSeq++;
    const modal = document.getElementById('imageAssignModal');
    if (modal) modal.style.display = 'none';
}
