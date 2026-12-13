// デッキ構築画面。
// デッキリストの読み込み、カード一覧の表示、絞り込み、役割タグの編集、候補カードとの入れ替え。

function openSwapModal(candidateName) {
    currentCandidateToSwap = candidateName;
    const deckInput = document.getElementById('deckInput');
    if (!deckInput) return;

    let mainLines = deckInput.value.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    let mainCardNames = [];
    for (let i = 1; i < mainLines.length; i++) {
        let m = mainLines[i].match(/^(\d+)\s+(.+)$/);
        if (m) {
            let name = m[2].trim();
            if (!mainCardNames.includes(name)) mainCardNames.push(name);
        } else if (mainLines[i]) {
            if (!mainCardNames.includes(mainLines[i])) mainCardNames.push(mainLines[i]);
        }
    }

    const container = document.getElementById('swapCardListContainer');
    if (!container) return;
    container.innerHTML = '';

    if (mainCardNames.length === 0) {
        container.innerHTML = '<span class="status-text">メインデッキにカードがありません。</span>';
        return;
    }

    mainCardNames.forEach((name) => {
        let btn = document.createElement('button');
        btn.className = 'list-btn';
        btn.innerHTML = '🔄 <b>' + escapeHtml(name) + '</b> と入れ替える';
        btn.addEventListener('click', () => executeSwap(name));
        container.appendChild(btn);
    });

    const modal = document.getElementById('swapModal');
    if (modal) modal.classList.add('show');
}

function closeSwapModal() {
    const modal = document.getElementById('swapModal');
    if (modal) modal.classList.remove('show');
    currentCandidateToSwap = null;
}

function executeSwap(targetMainName) {
    if (!currentCandidateToSwap) return;
    let candidateName = currentCandidateToSwap;
    closeSwapModal();

    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!deckInput || !candidateInput) return;

    let mainLines = deckInput.value.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    let candLines = candidateInput.value.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    let foundMainLineIdx = -1;
    for (let i = 1; i < mainLines.length; i++) {
        let m = mainLines[i].match(/^(\d+)\s+(.+)$/);
        let name = m ? m[2].trim() : mainLines[i];
        if (name.toLowerCase() === targetMainName.toLowerCase()) {
            foundMainLineIdx = i;
            break;
        }
    }

    if (foundMainLineIdx !== -1) {
        let lineStr = mainLines[foundMainLineIdx];
        let m = lineStr.match(/^(\d+)\s+(.+)$/);
        let count = m ? parseInt(m[1], 10) : 1;
        if (count > 1) {
            mainLines[foundMainLineIdx] = (count - 1) + ' ' + targetMainName;
        } else {
            mainLines.splice(foundMainLineIdx, 1);
        }
    }

    let candIdx = -1;
    for (let i = 0; i < candLines.length; i++) {
        let m = candLines[i].match(/^(\d+)\s+(.+)$/);
        let name = m ? m[2].trim() : candLines[i];
        if (name.toLowerCase() === candidateName.toLowerCase()) {
            candIdx = i;
            break;
        }
    }

    if (candIdx !== -1) {
        let lineStr = candLines[candIdx];
        let m = lineStr.match(/^(\d+)\s+(.+)$/);
        let count = m ? parseInt(m[1], 10) : 1;
        if (count > 1) {
            candLines[candIdx] = (count - 1) + ' ' + candidateName;
        } else {
            candLines.splice(candIdx, 1);
        }
    }

    let existingMainTargetIdx = -1;
    for (let i = 1; i < mainLines.length; i++) {
        let m = mainLines[i].match(/^(\d+)\s+(.+)$/);
        let name = m ? m[2].trim() : mainLines[i];
        if (name.toLowerCase() === candidateName.toLowerCase()) {
            existingMainTargetIdx = i;
            break;
        }
    }
    if (existingMainTargetIdx !== -1) {
        let m = mainLines[existingMainTargetIdx].match(/^(\d+)\s+(.+)$/);
        let count = m ? parseInt(m[1], 10) : 1;
        mainLines[existingMainTargetIdx] = (count + 1) + ' ' + candidateName;
    } else {
        mainLines.push('1 ' + candidateName);
    }

    let existingCandTargetIdx = -1;
    for (let i = 0; i < candLines.length; i++) {
        let m = candLines[i].match(/^(\d+)\s+(.+)$/);
        let name = m ? m[2].trim() : candLines[i];
        if (name.toLowerCase() === targetMainName.toLowerCase()) {
            existingCandTargetIdx = i;
            break;
        }
    }
    if (existingCandTargetIdx !== -1) {
        let m = candLines[existingCandTargetIdx].match(/^(\d+)\s+(.+)$/);
        let count = m ? parseInt(m[1], 10) : 1;
        candLines[existingCandTargetIdx] = (count + 1) + ' ' + targetMainName;
    } else {
        candLines.push('1 ' + targetMainName);
    }

    deckInput.value = mainLines.join('\n');
    candidateInput.value = candLines.join('\n');

    saveDecksToStorage();
    loadDeckData();
    showToast("「" + targetMainName + "」を外し、「" + candidateName + "」に入れ替えました！");
}

// 直前の出し入れ（外す・候補へ・メインへ）を取り消すための控え。{ deckId, deck, candidate }
let lastDeckEdit = null;

// 一覧から直接、カードを外す・候補枠へ移す・メインへ入れる。
// from / to は 'main' か 'candidate'。to が無ければリストから外すだけ
function moveDeckCard(cardName, from, to) {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は編集できません', 'warn'); return; }
    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!deckInput || !candidateInput) return;
    const before = { deckId: currentDeckId, deck: deckInput.value, candidate: candidateInput.value };
    const inputOf = (zone) => zone === 'main' ? deckInput : candidateInput;
    const removed = changeDeckListCount(inputOf(from).value, cardName, -1, from === 'main');
    if (!removed.changed) { showToast('「' + cardName + '」がリストに見つかりません', 'warn'); return; }
    inputOf(from).value = removed.text;
    if (to) inputOf(to).value = changeDeckListCount(inputOf(to).value, cardName, 1, to === 'main').text;

    lastDeckEdit = before;
    const message = '「' + cardName + '」を' + (to === 'main' ? 'メインへ入れました' : to === 'candidate' ? '候補枠へ移しました' : '外しました');
    reloadDeckKeepingScroll();
    showDeckUndoBar(message);
}

// 読み込み直しても、見ていた位置から動かないようにする
function reloadDeckKeepingScroll() {
    const scrollArea = document.getElementById('previewScrollArea');
    const top = scrollArea ? scrollArea.scrollTop : 0;
    saveDecksToStorage();
    loadDeckData({ silent: true });
    if (scrollArea) scrollArea.scrollTop = top;
}

function showDeckUndoBar(message) {
    const bar = document.getElementById('deckUndoBar');
    if (!bar) return;
    document.getElementById('deckUndoText').innerText = message;
    bar.hidden = false;
}

function hideDeckUndoBar() {
    lastDeckEdit = null;
    const bar = document.getElementById('deckUndoBar');
    if (bar) bar.hidden = true;
}

// 直前の出し入れを取り消す（別のデッキに切り替えたあとは取り消さない）
function undoDeckEdit() {
    const edit = lastDeckEdit;
    hideDeckUndoBar();
    if (!edit || edit.deckId !== currentDeckId) return;
    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!deckInput || !candidateInput) return;
    deckInput.value = edit.deck;
    candidateInput.value = edit.candidate;
    reloadDeckKeepingScroll();
    showToast('元に戻しました');
}

// デッキ構築画面に今表示されているカードを、表示順のままビューア用の一覧にする
function collectBuilderViewerItems() {
    return [...document.querySelectorAll('#previewScrollArea .card-wrapper, #previewScrollArea .deck-row')]
        .filter(el => el.dataset.viewerImg)
        .map(el => ({ el: el, name: el.dataset.viewerName, imageUrl: el.dataset.viewerImg, backName: el.dataset.viewerBackName || '', backImageUrl: el.dataset.viewerBackImg || '' }));
}

// デッキリストの1行に書ける枚数の上限
const DECK_LINE_MAX_COUNT = 99;

const BUILDER_EMPTY_HTML = '<div class="empty-state">' +
    '<div class="empty-icon">🃏</div>' +
    '<b>デッキリストを入力しましょう</b>' +
    '<ol><li>左の「メインデッキ」に <code>枚数 カード名</code> の形式で入力（1行目が統率者）</li>' +
    '<li>「デッキを適用・分析する」を押す</li>' +
    '<li>「一人回し」タブでテストプレイ</li></ol></div>';

function renderBuilderEmptyState() {
    const scrollArea = document.getElementById('previewScrollArea');
    if (scrollArea) scrollArea.innerHTML = BUILDER_EMPTY_HTML;
    const filterCard = document.getElementById('filterCard');
    if (filterCard) filterCard.style.display = 'none';
}

function loadDeckData(opts) {
    const silent = !!(opts && opts.silent === true);
    saveDecksToStorage();
    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!deckInput) return;

    const rawText = deckInput.value;
    const rawCandidateText = candidateInput ? candidateInput.value : '';

    const lines = rawText.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const candidateLines = rawCandidateText.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    const scrollArea = document.getElementById('previewScrollArea');
    if (lines.length === 0) {
        resetLoadedDeckState();
        library = []; hand = []; battlefield = []; graveyard = []; exile = []; topPeekCards = [];
        renderBuilderEmptyState();
        if (!silent) showToast('メインデッキリストを入力してください', 'warn');
        return;
    }
    bulkFetchToken++;

    let commanderLine = lines[0].replace(/^\d+\s*/, '');
    let mainDeckLines = lines.slice(1);

    let savedCustomData = (decksData[currentDeckId] && decksData[currentDeckId].customCardData) || {};

    // 「枚数 カード名」の行を1枚ずつに展開する。枚数は上限で丸める（巨大な数で固まらないようにするため）
    let countWasCapped = false;
    const expandLines = (srcLines) => {
        const out = [];
        for (let line of srcLines) {
            let match = line.match(/^(\d+)\s+(.+)$/);
            let count = 1;
            let cardName = line;
            if (match) { count = parseInt(match[1], 10); cardName = match[2]; }
            if (count > DECK_LINE_MAX_COUNT) { count = DECK_LINE_MAX_COUNT; countWasCapped = true; }
            for (let i = 0; i < count; i++) { out.push(cardName); }
        }
        return out;
    };
    let expandedDeck = expandLines(mainDeckLines);
    let expandedCandidate = expandLines(candidateLines);

    const ROLE_RULE_VERSION = 2;
    const deckEntry = decksData[currentDeckId];
    const migrateRoles = !!deckEntry && (deckEntry.rolesRuleVersion || 1) < ROLE_RULE_VERSION;

    const applyCustomToCard = (cardObj, nameKey) => {
        const custom = savedCustomData[nameKey] || savedCustomData[sanitizeSearchKeyword(nameKey)];
        if (custom) {
            const fromCache = hasCardData(cardObj);
            // カード情報が無いまま保存された自動推定のタグは、取得済みの情報から付けたタグを上書きしない
            const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(x => b.includes(x));
            const savedWithoutData = !custom.typeLine || custom.typeLine === 'Other';
            let provisional = false;
            if (fromCache && savedWithoutData) {
                const blank = createSafeCardObject({ name: cardObj.name, isLand: cardObj.isLand }, cardObj.name);
                provisional = (!Array.isArray(custom.roles) || sameSet(custom.roles, blank.roles)) &&
                              (!Array.isArray(custom.manaSources) || sameSet(custom.manaSources, blank.manaSources));
            }
            if (!provisional && Array.isArray(custom.roles)) cardObj.roles = [...custom.roles];
            if (!provisional && Array.isArray(custom.manaSources)) cardObj.manaSources = [...custom.manaSources];
            if (custom.imageUrl) cardObj.imageUrl = custom.imageUrl;
            if (custom.backFace) cardObj.backFace = { ...custom.backFace };
            // キャッシュが消えていても、デッキに保存した情報から復元する
            if (!hasCardData(cardObj) && custom.typeLine && custom.typeLine !== 'Other') {
                cardObj.typeLine = custom.typeLine;
                cardObj.manaCost = custom.manaCost || '';
                cardObj.cmc = typeof custom.cmc === 'number' ? custom.cmc : 0;
                cardObj.isLand = !!custom.isLand;
                if (typeof custom.oracleText === 'string') cardObj.oracleText = custom.oracleText;
            }
            // ルール文まで復元できなかったカードは producedMana を未取得のままにして、再取得の対象にする
            const complete = fromCache || typeof custom.oracleText === 'string';
            if (complete && !Array.isArray(cardObj.producedMana) && Array.isArray(custom.producedMana)) {
                cardObj.producedMana = [...custom.producedMana];
            }
        }
        // 枠タグが旧ルールの自動推定のままなら、現在のルールで推定し直す（手で変更したタグは残す）。
        // デッキごとに一度だけ行う。毎回行うと、手で旧ルールと同じ内容に戻したタグまで書き換えてしまう
        if (migrateRoles && hasCardData(cardObj) && cardObj.oracleText && Array.isArray(cardObj.roles)) {
            const legacyRoles = inferDefaultRolesLegacy(cardObj);
            if (cardObj.roles.length === legacyRoles.length && cardObj.roles.every(r => legacyRoles.includes(r))) {
                cardObj.roles = inferDefaultRoles(cardObj);
            }
        }
    };

    try {
        masterCommander = fetchCardData(commanderLine);
        masterCommander.isCommander = true;
        applyCustomToCard(masterCommander, masterCommander.name);

        let tempDeck = [];
        for (let name of expandedDeck) {
            let safeCard = fetchCardData(name);
            applyCustomToCard(safeCard, name);
            tempDeck.push(safeCard);
        }
        masterDeck = tempDeck.filter(c => c && typeof c === 'object').map(c => createSafeCardObject(c));

        let tempCandidate = [];
        for (let name of expandedCandidate) {
            let safeCard = fetchCardData(name);
            applyCustomToCard(safeCard, name);
            tempCandidate.push(safeCard);
        }
        candidateDeck = tempCandidate.filter(c => c && typeof c === 'object').map(c => createSafeCardObject(c));

        currentFilterType = 'all';
        currentTagFilter = 'all';
        renderBuilderPreview();
        library = []; hand = []; battlefield = []; graveyard = []; exile = []; topPeekCards = [];
        if (migrateRoles) {
            deckEntry.rolesRuleVersion = ROLE_RULE_VERSION;
            saveDecksToStorage();
        }
        if (countWasCapped) showToast('1行の枚数は ' + DECK_LINE_MAX_COUNT + ' 枚までです。超えた分は ' + DECK_LINE_MAX_COUNT + ' 枚として読み込みました', 'warn');
        else if (!silent) showToast('デッキの読み込みが完了しました！');
        // 画像が未設定のカードは自動で取得する（日本語版優先）
        fetchMissingCardData({ auto: true });
    } catch (e) {
        console.error(e);
        showToast('読み込み中にエラーが発生しました', 'warn');
    }
}

function filterCardType(typeKey) {
    if (currentFilterType === typeKey && typeKey !== 'all') { currentFilterType = 'all'; }
    else { currentFilterType = typeKey; }
    renderBuilderPreview();
}

// ---- デッキ一覧の絞り込み（カード名・マナ総量・色）と並べ替え ----
function isDeckFiltered() {
    return currentFilterType !== 'all' || currentTagFilter !== 'all' || currentNameFilter.trim() !== '' ||
        currentCmcFilter !== 'all' || currentColorFilter !== 'all' || currentIssueFilter;
}

function setDeckNameFilter(value) {
    currentNameFilter = String(value || '');
    renderBuilderPreview();
}

// 絞り込みに書ける検索語の説明を出す・しまう
function toggleDeckQueryHelp() {
    const help = document.getElementById('deckQueryHelp');
    if (help) help.hidden = !help.hidden;
}

// 説明の例を押したら、その検索語を入力欄に入れて絞り込む
function applyDeckQueryExample(text) {
    const input = document.getElementById('deckNameFilter');
    if (input) input.value = text;
    setDeckNameFilter(text);
}

// マナカーブの棒や色のボタンは、もう一度押すと解除する
function filterByCmc(key) {
    currentCmcFilter = currentCmcFilter === key ? 'all' : key;
    renderBuilderPreview();
}

function filterByColor(key) {
    currentColorFilter = currentColorFilter === key ? 'all' : key;
    renderBuilderPreview();
}

// 決まりごとに合わないカードだけを出す（もう一度押すと解除）
function toggleRuleIssueFilter() {
    currentIssueFilter = !currentIssueFilter;
    renderBuilderPreview();
}

function setDeckViewMode(mode) {
    currentViewMode = mode === 'list' ? 'list' : 'grid';
    renderBuilderPreview();
}

// リスト表示の1行。クリックで拡大、カーソルを置くとカード画像を出す
function createDeckRowElement(safeCard, issueText) {
    const row = document.createElement('div');
    row.className = 'deck-row' + (issueText ? ' rule-issue' : '');
    const costHtml = manaCostSymbols(safeCard.manaCost).map(sym => '<i class="ms ms-' + sym + ' ms-cost"></i>').join('');
    row.innerHTML = '<span class="deck-row-name" title="' + escapeHtml(safeCard.name + (issueText ? '（' + issueText + '）' : '')) + '">' +
        (issueText ? '⚠ ' : '') + escapeHtml(safeCard.name) + '</span>' +
        '<span class="deck-row-cost">' + costHtml + '</span>' +
        '<button class="deck-row-tag" title="枠・マナソースのタグを編集">🏷️</button>' +
        (sharedDeckViewActive ? '' : '<button class="deck-row-tag deck-row-move" title="候補カード枠へ移す">⬇</button>' +
        '<button class="deck-row-tag deck-row-remove" title="リストから外す">✕</button>');
    const moveBtn = row.querySelector('.deck-row-move');
    if (moveBtn) moveBtn.addEventListener('click', (e) => { e.stopPropagation(); hideHoverPreview(); moveDeckCard(safeCard.name, 'main', 'candidate'); });
    const removeBtn = row.querySelector('.deck-row-remove');
    if (removeBtn) removeBtn.addEventListener('click', (e) => { e.stopPropagation(); hideHoverPreview(); moveDeckCard(safeCard.name, 'main'); });
    row.querySelector('.deck-row-tag').addEventListener('click', (e) => {
        e.stopPropagation();
        openTagModal(safeCard.uid);
    });
    if (safeCard.imageUrl) {
        row.dataset.viewerImg = safeCard.imageUrl;
        row.dataset.viewerName = safeCard.name;
        if (safeCard.backFace && safeCard.backFace.imageUrl) {
            row.dataset.viewerBackImg = safeCard.backFace.imageUrl;
            row.dataset.viewerBackName = safeCard.backFace.name || '';
        }
        row.addEventListener('mouseenter', () => showHoverPreviewFor(row, safeCard.imageUrl));
        row.addEventListener('mouseleave', hideHoverPreview);
    }
    row.addEventListener('click', () => {
        hideHoverPreview();
        const items = collectBuilderViewerItems();
        const idx = items.findIndex(it => it.el === row);
        if (idx >= 0) openCardViewer(items, idx);
        else openTagModal(safeCard.uid);
    });
    return row;
}

function setDeckSortMode(mode) {
    currentSortMode = mode;
    renderBuilderPreview();
}

function clearDeckFilters() {
    currentFilterType = 'all';
    currentTagFilter = 'all';
    currentNameFilter = '';
    currentCmcFilter = 'all';
    currentColorFilter = 'all';
    currentIssueFilter = false;
    renderBuilderPreview();
}

// 絞り込みの行の見た目を、いまの状態に合わせる
function updateDeckToolsRow() {
    const row = document.getElementById('deckToolsRow');
    if (row) row.style.display = 'flex';
    const input = document.getElementById('deckNameFilter');
    if (input && input.value !== currentNameFilter) input.value = currentNameFilter;
    document.querySelectorAll('.color-filter-btn').forEach(el => el.classList.toggle('active', el.dataset.color === currentColorFilter));
    document.querySelectorAll('.view-mode-btn').forEach(el => el.classList.toggle('active', el.dataset.mode === currentViewMode));
    const sortSel = document.getElementById('deckSortSelect');
    if (sortSel) sortSel.value = currentSortMode;
    const cmcChip = document.getElementById('deckCmcChip');
    if (cmcChip) {
        cmcChip.hidden = currentCmcFilter === 'all';
        cmcChip.classList.add('active');
        cmcChip.innerText = 'マナ総量 ' + currentCmcFilter + ' ✕';
    }
    const clearBtn = document.getElementById('deckFilterClearBtn');
    if (clearBtn) clearBtn.hidden = !isDeckFiltered();
}

function filterByTag(tagKey) {
    if (currentTagFilter === tagKey && tagKey !== 'all') { currentTagFilter = 'all'; }
    else { currentTagFilter = tagKey; }
    renderBuilderPreview();
}

function openTagModal(cardUid) {
    editingCardUid = cardUid;
    let card = (masterCommander && typeof masterCommander === 'object' && String(masterCommander.uid) === String(cardUid)) ? masterCommander : (masterDeck || []).concat(candidateDeck || []).find(c => c && String(c.uid) === String(cardUid));
    if (!card) return;

    const safeCard = createSafeCardObject(card);
    const cardNameEl = document.getElementById('tagModalCardName');
    if (cardNameEl) cardNameEl.innerText = safeCard.name + " のタグ編集";
    
    const roleOpts = document.getElementById('roleModalOptions');
    if (roleOpts) {
        roleOpts.innerHTML = '';
        for (let key in archetypeConfig) {
            let isChecked = Array.isArray(safeCard.roles) && safeCard.roles.includes(key);
            let labelDiv = document.createElement('label');
            labelDiv.className = 'tag-checkbox-label';
            labelDiv.innerHTML = '<input type="checkbox" value="' + key + '" ' + (isChecked ? 'checked' : '') + ' onchange="toggleCardRole(\'' + cardUid + '\', \'' + key + '\', this.checked)">' +
                '<span>' + roleMeta[key].icon + ' ' + archetypeConfig[key].label + '</span>';
            roleOpts.appendChild(labelDiv);
        }
    }

    const sourceOpts = document.getElementById('manaSourceModalOptions');
    if (sourceOpts) {
        sourceOpts.innerHTML = '';
        for (let key in manaSourceMeta) {
            let isChecked = Array.isArray(safeCard.manaSources) && safeCard.manaSources.includes(key);
            let labelDiv = document.createElement('label');
            labelDiv.className = 'tag-checkbox-label';
            labelDiv.innerHTML = '<input type="checkbox" value="' + key + '" ' + (isChecked ? 'checked' : '') + ' onchange="toggleManaSource(\'' + cardUid + '\', \'' + key + '\', this.checked)">' +
                '<span>' + manaSourceMeta[key].icon + ' ' + manaSourceMeta[key].label + '</span>';
            sourceOpts.appendChild(labelDiv);
        }
    }

    const tagModal = document.getElementById('tagModal');
    if (tagModal) tagModal.classList.add('show');
}

function closeTagModal() {
    const tagModal = document.getElementById('tagModal');
    if (tagModal) tagModal.classList.remove('show');
    editingCardUid = null;
    renderBuilderPreview();
}

function toggleCardRole(cardUid, roleKey, isChecked) {
    let targetList = [masterCommander, ...(masterDeck || []), ...(candidateDeck || [])];
    let card = targetList.find(c => c && typeof c === 'object' && String(c.uid) === String(cardUid));
    if (!card) return;
    let safeCard = createSafeCardObject(card);
    if (!Array.isArray(safeCard.roles)) safeCard.roles = ['synergy'];

    if (isChecked) {
        if (!safeCard.roles.includes(roleKey)) safeCard.roles.push(roleKey);
    } else {
        safeCard.roles = safeCard.roles.filter(r => r !== roleKey);
        if (safeCard.roles.length === 0) safeCard.roles.push('synergy');
    }
    updateCardInStorageList(cardUid, safeCard);
}

function toggleManaSource(cardUid, sourceKey, isChecked) {
    let targetList = [masterCommander, ...(masterDeck || []), ...(candidateDeck || [])];
    let card = targetList.find(c => c && typeof c === 'object' && String(c.uid) === String(cardUid));
    if (!card) return;
    let safeCard = createSafeCardObject(card);
    if (!Array.isArray(safeCard.manaSources)) safeCard.manaSources = [];

    if (isChecked) {
        if (!safeCard.manaSources.includes(sourceKey)) safeCard.manaSources.push(sourceKey);
    } else {
        safeCard.manaSources = safeCard.manaSources.filter(s => s !== sourceKey);
    }
    updateCardInStorageList(cardUid, safeCard);
}

// 編集したカードと同じカード（内部 ID か名前が同じもの）に、タグだけを写した新しい一覧を返す。
// 表記の違う同じカード（「太陽の指輪」と「太陽の指輪（Sol Ring）」）は内部 ID が同じなので、
// カードを丸ごと置き換えると名前まで書き換わってしまう。
function applyTagsToSameCards(cards, cardUid, safeCard) {
    const targetName = safeCard.name;
    return (cards || []).map(c => {
        if (!c || typeof c !== 'object') return c;
        if (String(c.uid) !== String(cardUid) && !(targetName && c.name === targetName)) return c;
        const updated = createSafeCardObject(c);
        updated.roles = [...safeCard.roles];
        updated.manaSources = [...safeCard.manaSources];
        return updated;
    });
}

function updateCardInStorageList(cardUid, safeCard) {
    if (masterCommander) masterCommander = applyTagsToSameCards([masterCommander], cardUid, safeCard)[0];
    if (Array.isArray(masterDeck)) masterDeck = applyTagsToSameCards(masterDeck, cardUid, safeCard);
    if (Array.isArray(candidateDeck)) candidateDeck = applyTagsToSameCards(candidateDeck, cardUid, safeCard);

    // タグはデッキごとの設定として保存する（全デッキ共通のカードキャッシュには書かない）
    saveDecksToStorage();
}

function renderBuilderPreview() {
    const scrollArea = document.getElementById('previewScrollArea');
    if (!scrollArea) return;
    const prevScrollTop = scrollArea.scrollTop;
    scrollArea.innerHTML = '';

    if (!Array.isArray(masterDeck)) masterDeck = [];
    else masterDeck = masterDeck.filter(c => c && typeof c === 'object').map(c => createSafeCardObject(c));

    if (!Array.isArray(candidateDeck)) candidateDeck = [];
    else candidateDeck = candidateDeck.filter(c => c && typeof c === 'object').map(c => createSafeCardObject(c));

    if (masterCommander && typeof masterCommander === 'object') {
        masterCommander = createSafeCardObject(masterCommander);
        masterCommander.isCommander = true;
    } else {
        masterCommander = null;
    }

    const totalCount = (masterCommander ? 1 : 0) + masterDeck.length;
    const totalCountEl = document.getElementById('totalDeckCount');
    if (totalCountEl) {
        totalCountEl.innerText = totalCount + ' / 100枚';
        totalCountEl.classList.toggle('ok', totalCount === 100);
        totalCountEl.classList.toggle('off', totalCount !== 100);
        totalCountEl.title = totalCount === 100 ? '統率者戦の規定枚数です' : '統率者戦のデッキは統率者を含めて100枚です';
    }

    let stats = { all: totalCount, land: 0, creature: 0, instant: 0, sorcery: 0, artifact: 0, enchantment: 0, planeswalker: 0, other: 0 };
    if (masterCommander) {
        let cmdType = classifyCardType(masterCommander.typeLine);
        if (stats[cmdType] !== undefined) stats[cmdType]++;
    }
    masterDeck.forEach(card => {
        let safeC = createSafeCardObject(card);
        let cType = classifyCardType(safeC.typeLine);
        if (stats[cType] !== undefined) stats[cType]++;
    });

    for (let k in stats) {
        let el = document.getElementById('stat' + k.charAt(0).toUpperCase() + k.slice(1));
        if (el) el.innerText = stats[k];
    }
    
    const statsPanel = document.getElementById('deckStatsPanel');
    const tagPanel = document.getElementById('tagFilterPanel');
    const filterCard = document.getElementById('filterCard');
    if (filterCard) filterCard.style.display = 'block';
    if (statsPanel) statsPanel.style.display = 'flex';
    if (tagPanel) tagPanel.style.display = 'flex';
    updateBulkFetchButton();

    const manaCurve = buildManaCurve(masterDeck);

    document.querySelectorAll('.stat-badge').forEach(el => el.classList.remove('active'));
    const activeBadge = document.getElementById('badge-' + currentFilterType);
    if (activeBadge) activeBadge.classList.add('active');

    document.querySelectorAll('.tag-filter-badge').forEach(el => el.classList.remove('active'));
    const activeTagBadge = document.getElementById('tag-filter-' + currentTagFilter);
    if (activeTagBadge) activeTagBadge.classList.add('active');

    let showCommander = null;
    if (masterCommander && typeof masterCommander === 'object') {
        let safeCmd = createSafeCardObject(masterCommander);
        safeCmd.isCommander = true;
        let passType = (currentFilterType === 'all') || (classifyCardType(safeCmd.typeLine) === currentFilterType);
        let passTag = (currentTagFilter === 'all') || (Array.isArray(safeCmd.roles) && safeCmd.roles.includes(currentTagFilter));
        if (passType && passTag) showCommander = safeCmd;
    }

    // 分析パネルは絞り込み中も常に表示する（統率者カードだけ絞り込みに従う）
    if (masterCommander && typeof masterCommander === 'object') {
        const cmdSection = document.createElement('div');
        cmdSection.innerHTML = '<div class="preview-section-title"><span>' + (showCommander ? '👑 統率者' : '📊 デッキ分析') + '</span></div>' +
            '<div class="commander-row">' +
            '<div id="commanderPreviewGrid"></div>' +
            '<div class="analysis-col">' +
            '<div id="archetypeCheckerPanel" class="analysis-panel">' +
            '<div class="analysis-title">' +
            '<span>📊 アーキタイプ枠チェッカー</span>' +
            '<span id="archetypeTotalInfo"></span>' +
            '</div>' +
            '<div id="archetypeGrid" class="analysis-grid"></div>' +
            '</div>' +
            '<div id="manabaseCheckerPanel" class="analysis-panel">' +
            '<div class="analysis-title"><span>🧪 マナベース適合チェッカー</span></div>' +
            '<div id="manabaseGrid" class="analysis-grid"></div>' +
            '</div>' +
            '</div>' +
            '<div class="curve-col">' +
            '<div id="manaCurvePanel" class="analysis-panel curve">' +
            '<div class="analysis-title"><span>📈 マナカーブ（土地除く）</span></div>' +
            '<div id="manaCurveBars"></div>' +
            '<div id="manaCurveNote"></div>' +
            '</div>' +
            '<div id="manaSimPanel" class="analysis-panel curve">' +
            '<div class="analysis-title"><span title="初手7枚から20ターン目まで、土地を置きマナ加速を最優先で唱えた場合に、各ターンで出せるマナの平均です">⚡ ターン別の出せるマナ</span>' +
            '<button type="button" class="info-btn" onclick="openManaSimInfo()" title="前提条件と補足を見る" aria-label="前提条件と補足を見る">?</button></div>' +
            '<div id="manaSimChart"></div>' +
            '<div id="manaSimNote"></div>' +
            '</div>' +
            '</div>' +
            '</div>';
        scrollArea.appendChild(cmdSection);
        const cmdGrid = cmdSection.querySelector('#commanderPreviewGrid');
        if (showCommander) cmdGrid.appendChild(createCardWrapperElement(showCommander));
        else cmdGrid.style.display = 'none';
        
        renderArchetypeChecker();
        renderManabaseChecker(masterDeck);
        renderManaCurve(manaCurve);
        renderManaSimChart();
    }

    const deckFilters = { type: currentFilterType, tag: currentTagFilter, name: currentNameFilter, cmc: currentCmcFilter, color: currentColorFilter };
    let displayMainCards = sortDeckCards(filterDeckCards(masterDeck.map(c => createSafeCardObject(c)), deckFilters), currentSortMode);
    // 固有色外・同名の重複
    const ruleIssues = findDeckRuleIssues(masterCommander, masterDeck);
    const issueTextOf = (c) => [ruleIssues.offColor.includes(c.name) ? '固有色外' : '', ruleIssues.duplicates.includes(c.name) ? '同名が複数' : ''].filter(Boolean).join('・');
    const issueCount = masterDeck.filter(c => issueTextOf(c)).length;
    if (issueCount === 0) currentIssueFilter = false;
    if (currentIssueFilter) displayMainCards = displayMainCards.filter(c => issueTextOf(c));
    const warnEl = document.getElementById('deckRuleWarn');
    if (warnEl) {
        warnEl.hidden = issueCount === 0;
        warnEl.classList.toggle('active', currentIssueFilter);
        warnEl.innerText = '⚠ ' + [ruleIssues.offColor.length ? '固有色外 ' + ruleIssues.offColor.length + '種' : '', ruleIssues.duplicates.length ? '同名が複数 ' + ruleIssues.duplicates.length + '種' : ''].filter(Boolean).join(' ／ ');
    }

    const mainSection = document.createElement('div');
    const isFiltered = isDeckFiltered();
    updateDeckToolsRow();
    mainSection.innerHTML = '<div class="preview-section-title"><span>メインデッキ (' + displayMainCards.length + '枚)</span>' +
        (isFiltered ? '<small>絞り込み中（' + displayMainCards.length + ' / ' + masterDeck.length + '枚）― <a href="#" onclick="clearDeckFilters(); return false;">すべて解除</a></small>' : '') + '</div>' +
        '<div class="preview-grid" id="mainPreviewGrid"></div>';
    scrollArea.appendChild(mainSection);

    const mainGrid = mainSection.querySelector('#mainPreviewGrid');
    if (displayMainCards.length === 0) {
        mainGrid.innerHTML = '<span class="status-text">該当するカードはありません。</span>';
    } else if (currentViewMode === 'list') {
        // リスト表示: 名前とマナ・コストだけの行を、まとまりごとの列に並べる
        mainGrid.className = 'deck-list-view';
        groupDeckCards(displayMainCards, currentSortMode).forEach(group => {
            const col = document.createElement('div');
            col.className = 'deck-list-group';
            col.innerHTML = '<div class="deck-list-head"><span>' + escapeHtml(group.label) + '</span><b>' + group.cards.length + '</b></div>';
            group.cards.forEach(card => col.appendChild(createDeckRowElement(createSafeCardObject(card), issueTextOf(card))));
            mainGrid.appendChild(col);
        });
    } else {
        displayMainCards.forEach(card => {
            let safeCard = createSafeCardObject(card);
            mainGrid.appendChild(createCardWrapperElement(safeCard, false, issueTextOf(safeCard)));
        });
    }

    if (candidateDeck.length > 0) {
        const candidateSection = document.createElement('div');
        candidateSection.innerHTML = '<div class="preview-section-title candidate">' +
            '<span>📌 候補カード枠・検証用 (' + candidateDeck.length + '枚)</span>' +
            '<small>マナカーブやチェッカー、一人回しには含まれません</small>' +
            '</div>' +
            '<div class="preview-grid" id="candidatePreviewGrid"></div>';
        scrollArea.appendChild(candidateSection);

        const candGrid = candidateSection.querySelector('#candidatePreviewGrid');
        candidateDeck.forEach(card => {
            let safeCard = createSafeCardObject(card);
            candGrid.appendChild(createCardWrapperElement(safeCard, true));
        });
    }
    scrollArea.scrollTop = prevScrollTop;
    // カードを並べ終えてから枚数を数える
    updateViewerOpenButton();
}

function createCardWrapperElement(card, isCandidate = false, issueText = '') {
    const wrapper = document.createElement('div');
    wrapper.className = 'card-wrapper' + (issueText ? ' rule-issue' : '');

    const safeCard = createSafeCardObject(card);
    const rolesArr = Array.isArray(safeCard.roles) ? safeCard.roles : ['synergy'];

    let badgesHtml = rolesArr.map(r => '<span class="role-icon-badge" onclick="openTagModal(\'' + safeCard.uid + '\')" title="' + (archetypeConfig[r]?.label || r) + ' (クリックして編集)">' +
        (roleMeta[r]?.icon || '📌') +
        '</span>').join('');

    if (Array.isArray(safeCard.manaSources) && safeCard.manaSources.length > 0) {
        let sourceBadges = safeCard.manaSources.map(s => '<span class="role-icon-badge" onclick="openTagModal(\'' + safeCard.uid + '\')" style="background:#15263a; font-size:10px;" title="' + (manaSourceMeta[s]?.label || s) + '">' +
            (manaSourceMeta[s]?.icon || '🔹') +
            '</span>').join('');
        badgesHtml += sourceBadges;
    }

    if (safeCard.backFace) {
        badgesHtml += '<span class="role-icon-badge" style="background:#5c4d1a; color:#f1c40f;" title="両面カード（裏面: ' + escapeHtml(safeCard.backFace.name) + '）">🔄</span>';
    }

    if (!badgesHtml) {
        badgesHtml = '<span class="role-icon-badge" onclick="openTagModal(\'' + safeCard.uid + '\')" title="タグを追加">➕</span>';
    }

    const placeholderInner = '<span>📷 画像未設定</span><span class="ph-name">' + escapeHtml(safeCard.name) + '</span>';
    let imgHtml = '';
    if (safeCard.imageUrl) {
        imgHtml = '<img src="' + escapeHtml(safeCard.imageUrl) + '" alt="' + escapeHtml(safeCard.name) + '" loading="lazy" onerror="this.onerror=null; this.style.display=\'none\'; this.nextElementSibling.style.display=\'flex\';">' +
                  '<div class="card-placeholder clickable" style="display:none;" title="クリックして画像を検索・選択">' + placeholderInner + '</div>';
    } else {
        imgHtml = '<div class="card-placeholder clickable" title="クリックして画像を検索・選択">' + placeholderInner + '</div>';
    }

    // onclick の中の JS 文字列として安全にしたうえで、属性値として HTML エスケープする
    const escapedName = escapeHtml(safeCard.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    let swapBtnHtml = isCandidate ? '<div class="card-mini-actions"><button class="mini-btn" style="background:#2980b9;" onclick="openSwapModal(\'' + escapedName + '\')">🔄 メインと入替</button></div>' : '';
    // 一覧から直接出し入れする（統率者と、共有デッキの表示中は出さない）
    let moveBtnHtml = '';
    if (!safeCard.isCommander && !sharedDeckViewActive) {
        const zone = isCandidate ? 'candidate' : 'main';
        const other = isCandidate ? 'main' : 'candidate';
        moveBtnHtml = '<div class="card-mini-actions">' +
            '<button class="mini-btn" onclick="moveDeckCard(\'' + escapedName + '\', \'' + zone + '\', \'' + other + '\')" title="' + (isCandidate ? 'メインデッキに入れる（入れ替えはしない）' : '候補カード枠へ移す') + '">' + (isCandidate ? '⬆ メインへ' : '⬇ 候補へ') + '</button>' +
            '<button class="mini-btn danger" onclick="moveDeckCard(\'' + escapedName + '\', \'' + zone + '\')" title="リストから外す">✕ 外す</button>' +
            '</div>';
    }
    let assignImgBtnHtml = '<div class="card-mini-actions">' +
        '<button class="mini-btn" onclick="openTagModal(\'' + safeCard.uid + '\')" title="枠・マナソースのタグを編集">🏷️ タグ</button>' +
        '<button class="mini-btn" onclick="openImageAssignModal(\'' + escapedName + '\')" title="別のイラスト・版に変更">🖼️ 画像</button>' +
        '</div>';

    const issueHtml = issueText ? '<div class="rule-issue-chip" title="統率者戦の決まりごとに合っていない可能性があります">⚠ ' + escapeHtml(issueText) + '</div>' : '';
    wrapper.innerHTML = '<div class="card-frame">' +
        '<div class="card-visual">' + imgHtml + '</div>' + issueHtml +
        '<div class="card-overlay">' + swapBtnHtml + assignImgBtnHtml + moveBtnHtml + '</div>' +
        '</div>' +
        '<div class="card-tags-row">' +
        '<div class="card-icon-badges">' + badgesHtml + '</div>' +
        '</div>' +
        '<div class="card-name" title="' + escapeHtml(safeCard.name) + '">' + escapeHtml(safeCard.name) + '</div>';
    
    const imgEl = wrapper.querySelector('img');
    if (imgEl && safeCard.imageUrl) {
        wrapper.dataset.viewerImg = safeCard.imageUrl;
        wrapper.dataset.viewerName = safeCard.name;
        if (safeCard.backFace && safeCard.backFace.imageUrl) {
            wrapper.dataset.viewerBackImg = safeCard.backFace.imageUrl;
            wrapper.dataset.viewerBackName = safeCard.backFace.name || '';
        }
        // 表示中のカード全体を一覧にして、このカードから拡大表示を始める
        imgEl.addEventListener('click', () => {
            const items = collectBuilderViewerItems();
            const idx = items.findIndex(it => it.el === wrapper);
            if (idx >= 0) openCardViewer(items, idx);
            else openModal(safeCard.imageUrl, safeCard.name);
        });
    }
    
    const placeholderEl = wrapper.querySelector('.card-placeholder');
    if (placeholderEl) {
        placeholderEl.addEventListener('click', () => openImageAssignModal(safeCard.name));
    }

    return wrapper;
}

// 「1枚ずつ見る」ボタン。表示中のカードを先頭から拡大表示する
function openBuilderViewer() {
    const items = collectBuilderViewerItems();
    if (items.length === 0) { showToast('拡大表示できる画像がありません', 'warn'); return; }
    openCardViewer(items, 0);
}

function updateViewerOpenButton() {
    updateOpeningHandButton();
    const btn = document.getElementById('viewerOpenBtn');
    if (!btn) return;
    const count = collectBuilderViewerItems().length;
    btn.style.display = count > 0 ? '' : 'none';
    btn.innerText = '🔍 1枚ずつ見る (' + count + '枚)';
}
