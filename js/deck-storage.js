// デッキの保存と切り替え。
// localStorage への保存・読み込み、デッキの新規作成・改名・削除、ファイルへの書き出し・読み込み。

function initDecksStorage() {
    const saved = localStorage.getItem('edh_decks_data');
    if (saved) {
        try { decksData = JSON.parse(saved); } catch (e) { decksData = {}; }
    }

    if (Object.keys(decksData).length === 0) {
        decksData = {
            "deck_default": {
                name: "サンプルデッキ",
                list: "1 統率者の名前\n1 太陽の指輪\n1 平地",
                candidate: "1 思考の器"
            }
        };
    }

    for (let id in decksData) {
        if (decksData[id].candidate === undefined) {
            decksData[id].candidate = "";
        }
    }

    const ids = Object.keys(decksData);
    currentDeckId = ids[0];
    updateDeckSelectorOptions();
    loadCurrentDeckIntoTextarea();
}

// デッキ一覧を localStorage に書く。共有 URL で開いたデッキの表示中は書かない
// （他人のデッキを、見ただけで自分の保存データに混ぜないため）
function persistDecksData() {
    if (sharedDeckViewActive) return;
    localStorage.setItem('edh_decks_data', JSON.stringify(decksData));
}

function saveDecksToStorage() {
    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (currentDeckId && decksData[currentDeckId]) {
        if (deckInput) decksData[currentDeckId].list = deckInput.value;
        if (candidateInput) decksData[currentDeckId].candidate = candidateInput.value;
        
        if (!decksData[currentDeckId].customCardData) {
            decksData[currentDeckId].customCardData = {};
        }
        let customCardData = decksData[currentDeckId].customCardData;

        const saveCardCustom = (c) => {
            if (!c || !c.name) return;
            // カード情報が未取得のときは、保存済みの情報を空で上書きしない
            const prev = customCardData[c.name] || {};
            const hasData = hasCardData(c);
            // 未取得のカードに自動で付いた仮のタグは保存しない（取得後のタグを上書きしてしまうため）
            const provisional = looksLikePlaceholderCard(c);
            // ルール文は、Scryfall から取得できているとき（producedMana がある）だけ保存する
            const fetched = hasData && Array.isArray(c.producedMana);
            customCardData[c.name] = {
                roles: provisional ? prev.roles : [...(c.roles || [])],
                manaSources: provisional ? prev.manaSources : [...(c.manaSources || [])],
                imageUrl: c.imageUrl,
                backFace: c.backFace ? { ...c.backFace } : null,
                typeLine: hasData ? c.typeLine : prev.typeLine,
                manaCost: hasData ? c.manaCost : prev.manaCost,
                oracleText: fetched ? (c.oracleText || '') : prev.oracleText,
                cmc: hasData ? c.cmc : prev.cmc,
                isLand: hasData ? c.isLand : prev.isLand,
                producedMana: Array.isArray(c.producedMana) ? [...c.producedMana] : prev.producedMana,
                commanderLegality: c.commanderLegality || prev.commanderLegality || ''
            };
        };

        if (masterCommander) saveCardCustom(masterCommander);
        (masterDeck || []).forEach(saveCardCustom);
        (candidateDeck || []).forEach(saveCardCustom);
    }
    persistDecksData();
}

function updateDeckSelectorOptions(selectId = currentDeckId) {
    const selector = document.getElementById('deckSelector');
    if (!selector) return;
    selector.innerHTML = '';
    for (let id in decksData) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.innerText = decksData[id].name;
        if (id === selectId) opt.selected = true;
        selector.appendChild(opt);
    }
    syncClosedDeckSelector();
    updateDeckCompareButton();
}

// 左のメニューを閉じている間に出す、もう1つのデッキの選択欄。中身と選択を、メニューの選択欄にそろえる
function syncClosedDeckSelector() {
    const selector = document.getElementById('deckSelector');
    const closed = document.getElementById('deckSelectorClosed');
    if (!selector || !closed) return;
    closed.innerHTML = selector.innerHTML;
    closed.value = selector.value;
}

// 閉じている間の選択欄で選んだデッキに切り替える（切り替えの処理は、メニューの選択欄と同じものを使う）
function switchDeckFromClosedBar(id) {
    const selector = document.getElementById('deckSelector');
    if (!selector || !decksData[id] || id === currentDeckId) return;
    selector.value = id;
    switchSelectedDeck();
}

// 左のメニュー（カード検索・デッキリスト）の開閉。カードの一覧を広く使うため。開閉はブラウザに覚えておく
const SIDEBAR_COLLAPSED_KEY = 'edh_sidebar_collapsed';
function loadSidebarCollapsed() {
    try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'; } catch (e) { return false; }
}

function applySidebarCollapsed(collapsed) {
    document.body.classList.toggle('sidebar-collapsed', !!collapsed);
    if (collapsed) syncClosedDeckSelector();
}

function toggleBuilderSidebar() {
    const collapsed = !document.body.classList.contains('sidebar-collapsed');
    applySidebarCollapsed(collapsed);
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0'); } catch (e) { /* 保存できなくても開閉はできる */ }
}

function loadCurrentDeckIntoTextarea() {
    const textarea = document.getElementById('deckInput');
    const candidateArea = document.getElementById('candidateInput');
    if (decksData[currentDeckId]) {
        if (textarea) textarea.value = decksData[currentDeckId].list || '';
        if (candidateArea) candidateArea.value = decksData[currentDeckId].candidate || '';
    }
}

// 読み込み済みのカードを破棄する（別デッキへタグ等が混ざらないようにする）
function resetLoadedDeckState() {
    hideDeckUndoBar();
    bulkFetchToken++;
    masterCommander = null;
    masterDeck = [];
    candidateDeck = [];
}

function switchSelectedDeck() {
    saveDecksToStorage();
    const selector = document.getElementById('deckSelector');
    if (!selector) return;
    resetLoadedDeckState();
    currentDeckId = selector.value;
    loadCurrentDeckIntoTextarea();
    loadDeckData({ silent: true });
    // 価格調査のカードリストも、選んだデッキの持っていないカードに入れ替える
    fillPriceCardsForSelectedDeck();
    syncClosedDeckSelector();
    showToast("「" + decksData[currentDeckId].name + "」に切り替えました");
}

// デッキの一覧。保存してあるデッキを、統率者・固有色・枚数つきのタイルで並べて選ぶ
function openDeckLibrary() {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は切り替えられません', 'warn'); return; }
    const input = document.getElementById('deckLibraryFilter');
    if (input) input.value = '';
    renderDeckLibrary();
    const modal = document.getElementById('deckLibraryModal');
    if (modal) modal.classList.add('show');
}

function closeDeckLibrary() {
    const modal = document.getElementById('deckLibraryModal');
    if (modal) modal.classList.remove('show');
}

function renderDeckLibrary() {
    const grid = document.getElementById('deckLibraryGrid');
    if (!grid) return;
    const input = document.getElementById('deckLibraryFilter');
    const word = input ? input.value.trim().toLowerCase() : '';
    const deckInput = document.getElementById('deckInput');
    grid.innerHTML = '';
    let shown = 0;
    const ids = Object.keys(decksData);
    ids.forEach(id => {
        const deck = decksData[id];
        // 今開いているデッキは、まだ保存していない入力欄の内容で数える
        const info = summarizeSavedDeck(id === currentDeckId && deckInput ? { ...deck, list: deckInput.value } : deck);
        if (word && !(String(deck.name) + '\n' + info.commander).toLowerCase().includes(word)) return;
        shown++;
        const tile = document.createElement('button');
        tile.className = 'deck-tile' + (id === currentDeckId ? ' current' : '');
        const colorsHtml = colorIdentityIconsHtml(info.colors);
        tile.innerHTML = '<span class="deck-tile-art">' +
            (info.imageUrl ? '<img src="' + escapeHtml(info.imageUrl) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</span>' +
            '<span class="deck-tile-body">' +
            '<b class="deck-tile-name">' + escapeHtml(deck.name) + '</b>' +
            '<span class="deck-tile-commander">' + escapeHtml(info.commander || '（統率者なし）') + '</span>' +
            '<span class="deck-tile-meta"><span class="deck-tile-colors">' + colorsHtml + '</span>' +
            '<span class="deck-tile-count' + (info.count === 100 ? ' ok' : '') + '">' + info.count + ' / 100枚</span></span>' +
            (id === currentDeckId ? '<span class="deck-tile-now">表示中</span>' : '') +
            '</span>';
        tile.addEventListener('click', () => chooseDeckFromLibrary(id));
        grid.appendChild(tile);
    });
    if (shown === 0) grid.innerHTML = '<span class="status-text">該当するデッキはありません。</span>';
    const sub = document.getElementById('deckLibrarySub');
    if (sub) sub.innerText = word ? shown + ' / ' + ids.length + ' 個を表示' : ids.length + ' 個のデッキ';
}

function chooseDeckFromLibrary(id) {
    closeDeckLibrary();
    if (!decksData[id] || id === currentDeckId) return;
    const selector = document.getElementById('deckSelector');
    if (!selector) return;
    selector.value = id;
    switchSelectedDeck();
}

// 一覧から新しいデッキを作る（名前を聞く小窓と重ならないよう、先に一覧を閉じる）
function createNewDeckFromLibrary() {
    closeDeckLibrary();
    createNewDeck();
}

async function createNewDeck() {
    const input = await uiPrompt('新規デッキ', '新しいデッキの名前を入力してください', 'マイデッキ');
    const name = input ? input.trim() : '';
    if (!name) return;

    saveDecksToStorage();
    resetLoadedDeckState();
    const newId = 'deck_' + Date.now();
    decksData[newId] = { name: name, list: "1 統率者の名前\n1 平地", candidate: "" };
    currentDeckId = newId;
    updateDeckSelectorOptions(newId);
    loadCurrentDeckIntoTextarea();
    loadDeckData({ silent: true });
    showToast("「" + name + "」を作成しました");
}

async function renameCurrentDeck() {
    if (!currentDeckId || !decksData[currentDeckId]) return;
    const currentName = decksData[currentDeckId].name;
    const input = await uiPrompt('デッキ名の変更', 'デッキの新しい名前を入力してください', currentName);
    const newName = input ? input.trim() : '';
    if (!newName || newName === currentName) return;

    decksData[currentDeckId].name = newName;
    saveDecksToStorage();
    updateDeckSelectorOptions(currentDeckId);
    showToast("デッキ名を「" + newName + "」に変更しました");
}

async function deleteCurrentDeck() {
    const ids = Object.keys(decksData);
    if (ids.length <= 1) { showToast('最後のデッキは削除できません', 'warn'); return; }
    const deckName = decksData[currentDeckId].name;
    const ok = await uiConfirm('デッキの削除', 'デッキ「' + deckName + '」を削除します。この操作は取り消せません。', '削除する', true);
    if (!ok) return;

    resetLoadedDeckState();
    removeDeckVersions(currentDeckId);
    delete decksData[currentDeckId];
    const remainingIds = Object.keys(decksData);
    currentDeckId = remainingIds[0];
    persistDecksData();
    updateDeckSelectorOptions(currentDeckId);
    loadCurrentDeckIntoTextarea();
    loadDeckData({ silent: true });
    fillPriceCardsForSelectedDeck();
    showToast("デッキ「" + deckName + "」を削除しました");
}

function copyDeckList() {
    const text = document.getElementById('deckInput').value;
    navigator.clipboard.writeText(text).then(() => {
        showToast('メインデッキリストをコピーしました！');
    });
}

function copyCandidateList() {
    const text = document.getElementById('candidateInput').value;
    navigator.clipboard.writeText(text).then(() => {
        showToast('候補カードリストをコピーしました！');
    });
}

// デッキの欄の「その他」のメニュー。たまに使う操作（名前の変更、共有、書き出し・読込、削除、全データのバックアップ）をまとめている
function isDeckMenuOpen() {
    const menu = document.getElementById('deckMenu');
    return !!menu && !menu.hidden;
}

function toggleDeckMenu() {
    if (isDeckMenuOpen()) { closeDeckMenu(); return; }
    const menu = document.getElementById('deckMenu');
    const btn = document.getElementById('deckMenuBtn');
    if (!menu || !btn) return;
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('.deck-menu-item');
    if (first) first.focus();
}

function closeDeckMenu() {
    const menu = document.getElementById('deckMenu');
    const btn = document.getElementById('deckMenuBtn');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
}

// メニューの外を押したら閉じる（main.js で document の click に付ける）
function closeDeckMenuOnOutsideClick(event) {
    if (!isDeckMenuOpen()) return;
    if (event.target && event.target.closest && event.target.closest('.deck-menu-wrap')) return;
    closeDeckMenu();
}

function runDeckMenuItem(action) {
    closeDeckMenu();
    action();
}

function pickDeckImportFile() {
    document.getElementById('importFileElem').click();
}

function pickBackupFile() {
    document.getElementById('backupFileElem').click();
}

function exportDeckFile() {
    saveDecksToStorage();
    if (!currentDeckId || !decksData[currentDeckId]) return;

    const deckObj = decksData[currentDeckId];
    let exportContent = "[Deck]\n" + deckObj.list + "\n\n[Candidate]\n" + (deckObj.candidate || '');
    const blob = new Blob([exportContent], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    const safeName = deckObj.name.replace(/[\\/:*?"<>|]/g, '_');
    a.download = safeName + ".txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast("「" + deckObj.name + ".txt」をダウンロードしました");
}

function importDeckFile(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
        const text = e.target.result;
        const textarea = document.getElementById('deckInput');
        const candidateArea = document.getElementById('candidateInput');
        event.target.value = '';

        // 選択中のデッキに中身があるときは、上書きする前に確認する
        const hasContent = !!((textarea && textarea.value.trim()) || (candidateArea && candidateArea.value.trim()));
        if (hasContent) {
            const current = (currentDeckId && decksData[currentDeckId] && decksData[currentDeckId].name) || '選択中のデッキ';
            const ok = await uiConfirm('デッキの読込', '「' + current + '」のリストと名前を「' + file.name + '」の内容で置き換えます。元に戻せません。\n残したい場合は、先に「新規デッキ」を作ってから読み込んでください。', '置き換える', true);
            if (!ok) return;
        }

        if (text.includes('[Candidate]')) {
            let parts = text.split('[Candidate]');
            let mainPart = parts[0].replace('[Deck]', '').trim();
            let candPart = parts[1].trim();
            if (textarea) textarea.value = mainPart;
            if (candidateArea) candidateArea.value = candPart;
        } else {
            if (textarea) textarea.value = text.replace('[Deck]', '').trim();
            // 候補の区切りが無いファイルでは、前のデッキの候補を残さない
            if (candidateArea) candidateArea.value = '';
        }
        
        saveDecksToStorage();
        const baseName = file.name.replace(/\.[^/.]+$/, "");
        if (currentDeckId && decksData[currentDeckId]) {
            decksData[currentDeckId].name = baseName;
            updateDeckSelectorOptions(currentDeckId);
        }
        loadDeckData({ silent: true });
        showToast("「" + file.name + "」をインポートしました！");
    };
    reader.readAsText(file);
}
