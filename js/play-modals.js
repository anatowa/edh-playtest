// 一人回しのモーダル。
// ライブラリー検索、トークン生成、カウンター、装備・エンチャントの装着、ライブラリーの上を見る操作。

// 墓地・追放領域の一覧。開いている領域（'graveyard' / 'exile'）を覚えておく
let zoneModalKey = null;

function openZoneModal(zoneKey) {
    zoneModalKey = zoneKey === 'exile' ? 'exile' : 'graveyard';
    renderZoneModal();
    const modal = document.getElementById('zoneModal');
    if (modal) modal.classList.add('show');
}

function closeZoneModal() {
    const modal = document.getElementById('zoneModal');
    if (modal) modal.classList.remove('show');
    zoneModalKey = null;
}

function renderZoneModal() {
    const grid = document.getElementById('zoneCardGrid');
    if (!grid || !zoneModalKey) return;
    const isExile = zoneModalKey === 'exile';
    const cards = isExile ? exile : graveyard;
    const title = document.getElementById('zoneModalTitle');
    const sub = document.getElementById('zoneModalSub');
    if (title) title.innerText = isExile ? '🌀 追放領域' : '🪦 墓地';
    if (sub) sub.innerText = cards.length + '枚 ／ 左上が最後に置いたカードです';

    grid.innerHTML = '';
    if (cards.length === 0) {
        grid.innerHTML = '<span class="status-text" style="padding:40px 20px; grid-column:1 / -1;">' + (isExile ? '追放領域' : '墓地') + 'にカードはありません。</span>';
        return;
    }
    const makeBtn = (label, cls, titleText, to, uid) => {
        const btn = document.createElement('button');
        btn.className = 'peek-btn ' + cls;
        btn.innerText = label;
        btn.title = titleText;
        btn.addEventListener('click', () => moveZoneCard(uid, to));
        return btn;
    };
    // 新しく置いたカードほど先に見せる
    cards.slice().reverse().forEach((card) => {
        const safeCard = createSafeCardObject(card);
        const wrapper = document.createElement('div');
        wrapper.className = 'card-wrapper';
        wrapper.innerHTML = '<div class="card-frame"><div class="card-visual">' + buildCardVisualHtml(safeCard, false) + '</div></div>' +
            '<div class="card-name" title="' + escapeHtml(safeCard.name) + '">' + (safeCard.isCommander ? '👑 ' : '') + escapeHtml(safeCard.name) + '</div>';
        const imgEl = wrapper.querySelector('img');
        if (imgEl && safeCard.imageUrl) imgEl.addEventListener('click', () => openModal(safeCard.imageUrl, safeCard.name));

        const row1 = document.createElement('div');
        row1.className = 'peek-row';
        row1.appendChild(makeBtn('✋ 手札へ', 'hand', '手札に戻す', 'hand', safeCard.uid));
        row1.appendChild(makeBtn('⚔ 戦場へ', 'top', '戦場に出す', 'battlefield', safeCard.uid));
        const row2 = document.createElement('div');
        row2.className = 'peek-row';
        row2.appendChild(isExile
            ? makeBtn('🪦 墓地へ', 'grave', '墓地に置く', 'graveyard', safeCard.uid)
            : makeBtn('🌀 追放へ', 'exile', '追放領域に置く', 'exile', safeCard.uid));
        const row3 = document.createElement('div');
        row3.className = 'peek-row';
        row3.appendChild(makeBtn('⬆ 山札上', 'order', '山札の一番上に置く', 'libraryTop', safeCard.uid));
        row3.appendChild(makeBtn('⬇ 山札下', 'order', '山札の一番下に置く', 'libraryBottom', safeCard.uid));
        wrapper.appendChild(row1);
        wrapper.appendChild(row2);
        wrapper.appendChild(row3);
        grid.appendChild(wrapper);
    });
}

// 開いている領域のカードを、別の場所へ動かす
function moveZoneCard(uid, to) {
    const list = zoneModalKey === 'exile' ? exile : graveyard;
    const idx = (list || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx === -1) return;
    const safeC = createSafeCardObject(list.splice(idx, 1)[0]);
    safeC.tapped = false;
    safeC.isFlipped = false;
    safeC.counters = 0;
    safeC.attachedToUid = null;
    if (to === 'hand') hand.push(safeC);
    else if (to === 'battlefield') battlefield.push(safeC);
    else if (to === 'graveyard') graveyard.push(safeC);
    else if (to === 'exile') exile.push(safeC);
    else if (to === 'libraryTop') library.push(safeC);
    else if (to === 'libraryBottom') library.unshift(safeC);
    renderPlayBoard();
    renderZoneModal();
}

function openSearchModal() {
    if (library.length === 0) { showToast('山札が空です', 'warn'); return; }
    const filterInput = document.getElementById('searchFilterInput');
    if (filterInput) filterInput.value = '';
    renderSearchGrid();
    const searchModal = document.getElementById('searchModal');
    if (searchModal) searchModal.classList.add('show');
    // 開いてすぐ名前を打てるようにする
    if (filterInput) filterInput.focus();
}

// 山札サーチの表示用。探しやすいよう、土地以外をマナ総量・名前の順、土地を最後に並べる（山札そのものの順は変えない）
function listLibraryForSearch(cards, query) {
    const q = String(query || '').trim().toLowerCase();
    const matches = (c) => !q || [c.name, c.typeLine, c.backFace ? c.backFace.name : ''].some(t => String(t || '').toLowerCase().includes(q));
    return (cards || []).filter(matches).sort((a, b) =>
        (a.isLand ? 1 : 0) - (b.isLand ? 1 : 0) || (a.cmc || 0) - (b.cmc || 0) || String(a.name).localeCompare(String(b.name), 'ja'));
}

function closeSearchModal() {
    shuffleLibrary();
    const searchModal = document.getElementById('searchModal');
    if (searchModal) searchModal.classList.remove('show');
    renderPlayBoard();
}

function shuffleLibrary() {
    for (let i = library.length - 1; i > 0; i--) {
        let j = Math.floor(Math.random() * (i + 1));
        [library[i], library[j]] = [library[j], library[i]];
    }
}

function searchTakeToHand(uid) {
    const idx = library.findIndex(c => c && typeof c === 'object' && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = library.splice(idx, 1)[0];
        if (card) { 
            let safeC = createSafeCardObject(card);
            safeC.tapped = false; 
            safeC.isFlipped = false;
            hand.push(safeC); 
        }
        renderSearchGrid();
    }
}

function searchTakeToBattlefield(uid, isLand) {
    const idx = library.findIndex(c => c && typeof c === 'object' && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = library.splice(idx, 1)[0];
        if (card) { 
            let safeC = createSafeCardObject(card);
            safeC.tapped = false; 
            safeC.isFlipped = false;
            safeC.isLand = isLand; 
            battlefield.push(safeC); 
        }
        renderSearchGrid();
    }
}

function renderSearchGrid() {
    const grid = document.getElementById('searchCardGrid');
    if (!grid) return;
    grid.innerHTML = '';
    library = (library || []).filter(c => c && typeof c === 'object').map(c => createSafeCardObject(c));
    const filterInput = document.getElementById('searchFilterInput');
    const shown = listLibraryForSearch(library, filterInput ? filterInput.value : '');
    const countText = document.getElementById('searchCountText');
    if (countText) countText.innerText = '（' + (shown.length === library.length ? '' : shown.length + '枚を表示 ／ ') + '山札 ' + library.length + '枚）';
    if (library.length === 0) { grid.innerHTML = '<span class="status-text" style="padding:20px; grid-column:1 / -1;">山札のカードがすべてなくなりました。</span>'; return; }
    if (shown.length === 0) { grid.innerHTML = '<span class="status-text" style="padding:20px; grid-column:1 / -1;">絞り込みに合うカードがありません。</span>'; return; }

    shown.forEach((card) => {
        const safeCard = createSafeCardObject(card);
        const wrapper = document.createElement('div');
        wrapper.className = 'card-wrapper';
        const img = document.createElement('div');
        img.className = 'card-frame';
        img.innerHTML = '<div class="card-visual">' + buildCardVisualHtml(safeCard, false) + '</div>';
        const imgEl = img.querySelector('img');
        if (imgEl) imgEl.addEventListener('click', () => openModal(safeCard.imageUrl, safeCard.name));
        const nameEl = document.createElement('div');
        nameEl.className = 'card-name';
        nameEl.title = safeCard.name;
        nameEl.innerText = safeCard.name;

        const actions = document.createElement('div');
        actions.className = 'peek-row';
        const btnHand = document.createElement('button');
        btnHand.className = 'peek-btn hand';
        btnHand.innerText = '✋ 手札へ';
        btnHand.title = '手札に加える';
        btnHand.addEventListener('click', () => searchTakeToHand(safeCard.uid));

        const btnBf = document.createElement('button');
        btnBf.className = 'peek-btn top';
        btnBf.innerText = '⚔ 戦場へ';
        btnBf.title = safeCard.isLand ? '土地として戦場に出す' : '戦場に出す';
        btnBf.addEventListener('click', () => searchTakeToBattlefield(safeCard.uid, safeCard.isLand));

        actions.appendChild(btnHand);
        actions.appendChild(btnBf);
        wrapper.appendChild(img);
        wrapper.appendChild(nameEl);
        wrapper.appendChild(actions);
        grid.appendChild(wrapper);
    });
}

// =========================================================================
// トークン生成
// =========================================================================
// よく使うトークン。ここにない名前を生成したら、その回のあいだだけ先頭に「最近使った」として並べる
const TOKEN_PRESETS = [
    { name: '宝物' }, { name: '手掛かり' }, { name: '食物' }, { name: '血' }, { name: '地図' },
    { name: '1/1 兵士' }, { name: '1/1 人間' }, { name: '1/1 ゴブリン' }, { name: '1/1 スピリット（飛行）' },
    { name: '2/2 ゾンビ' }, { name: '3/3 ビースト' }, { name: '4/4 天使（飛行）' }, { name: '5/5 ドラゴン（飛行）' }
];
const TOKEN_RECENT_MAX = 4;
let recentTokenNames = [];

function openTokenModal() {
    const nameInput = document.getElementById('tokenNameInput');
    const countInput = document.getElementById('tokenCountInput');
    const isLandCheck = document.getElementById('tokenIsLandInput');
    if (nameInput && !nameInput.value.trim()) nameInput.value = '宝物';
    if (countInput) countInput.value = '1';
    if (isLandCheck) isLandCheck.checked = false;
    updateTokenModal();

    const modal = document.getElementById('tokenModal');
    if (modal) modal.classList.add('show');
    // 開いてすぐ名前を書き換えられるようにする
    if (nameInput) { nameInput.focus(); nameInput.select(); }
}

function readTokenCount() {
    const countInput = document.getElementById('tokenCountInput');
    return Math.max(1, Math.min(50, parseInt(countInput ? countInput.value : '1', 10) || 1));
}

function setTokenCount(count) {
    const countInput = document.getElementById('tokenCountInput');
    if (countInput) countInput.value = String(Math.max(1, Math.min(50, count)));
    updateTokenModal();
}

function adjustTokenCount(delta) { setTokenCount(readTokenCount() + delta); }

// 入力中の Enter でそのまま生成する（日本語入力の変換確定の Enter は除く）
function handleTokenKey(e) {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    createTokensToBattlefield();
}

// よく使うトークンの一覧と、生成ボタンの文言を、いまの入力に合わせて描き直す
function updateTokenModal() {
    const nameInput = document.getElementById('tokenNameInput');
    const current = nameInput ? nameInput.value.trim() : '';
    const grid = document.getElementById('tokenPresetGrid');
    if (grid) {
        grid.innerHTML = '';
        const recents = recentTokenNames.map(name => ({ name, recent: true }));
        recents.concat(TOKEN_PRESETS).forEach(preset => {
            const btn = document.createElement('button');
            btn.className = 'token-preset' + (preset.recent ? ' recent' : '') + (preset.name === current ? ' selected' : '');
            btn.innerText = preset.name;
            if (preset.recent) btn.title = '最近使ったトークン';
            btn.addEventListener('click', () => setTokenPreset(preset.name, false));
            grid.appendChild(btn);
        });
    }
    const createBtn = document.getElementById('tokenCreateBtn');
    if (createBtn) createBtn.innerText = '「' + (current || 'トークン') + '」を ' + readTokenCount() + ' 体生成する';
}

function setTokenPreset(name, isLand = false) {
    const nameInput = document.getElementById('tokenNameInput');
    const isLandCheck = document.getElementById('tokenIsLandInput');
    if (nameInput) nameInput.value = name;
    if (isLandCheck) isLandCheck.checked = isLand;
    updateTokenModal();
}

function closeTokenModal() {
    const modal = document.getElementById('tokenModal');
    if (modal) modal.classList.remove('show');
}

function createTokensToBattlefield() {
    const nameInput = document.getElementById('tokenNameInput');
    const countInput = document.getElementById('tokenCountInput');
    const isLandCheck = document.getElementById('tokenIsLandInput');

    const rawName = nameInput ? nameInput.value.trim() : '';
    const tokenName = rawName || 'トークン';
    const count = readTokenCount();
    if (rawName && !TOKEN_PRESETS.some(p => p.name === rawName)) {
        recentTokenNames = [rawName].concat(recentTokenNames.filter(n => n !== rawName)).slice(0, TOKEN_RECENT_MAX);
    }
    const isLand = !!(isLandCheck && isLandCheck.checked);

    for (let i = 0; i < count; i++) {
        const tokenCard = createSafeCardObject({
            uid: 'token_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            name: tokenName,
            imageUrl: '',
            typeLine: isLand ? 'Token Land' : 'Token',
            isLand: isLand,
            isToken: true,
            counters: 0,
            attachedToUid: null,
            tapped: false,
            manaSources: []
        }, tokenName);
        battlefield.push(tokenCard);
    }

    closeTokenModal();
    renderPlayBoard();
    showToast("「" + tokenName + "」トークンを" + count + "体生成しました！");
}

// =========================================================================
// カウンター付与・増減
// =========================================================================
function adjustCardCounter(uid, delta) {
    const card = (battlefield || []).find(c => c && String(c.uid) === String(uid));
    if (!card) return;
    const current = typeof card.counters === 'number' ? card.counters : 0;
    card.counters = Math.max(0, current + delta);
    renderPlayBoard();
}

// =========================================================================
// 装備品・エンチャント装着機能
// =========================================================================
function openAttachModal(sourceUid) {
    const sourceCard = (battlefield || []).find(c => c && String(c.uid) === String(sourceUid));
    if (!sourceCard) return;

    const candidates = (battlefield || []).filter(c => c && String(c.uid) !== String(sourceUid));
    const listContainer = document.getElementById('attachTargetListContainer');
    const titleEl = document.getElementById('attachModalTitle');
    if (!listContainer) return;

    attachingSourceUid = String(sourceUid);
    const dispSource = getDisplayCardFace(sourceCard);
    if (titleEl) {
        titleEl.innerText = '📎 「' + dispSource.name + '」をどのカードに装着しますか？';
    }
    listContainer.innerHTML = '';

    if (candidates.length === 0) {
        listContainer.innerHTML = '<span class="status-text" style="color:var(--text-muted);">戦場に装着先となる他のパーマネントがありません。</span>';
    } else {
        candidates.forEach(target => {
            const dispTarget = getDisplayCardFace(target);
            const btn = document.createElement('button');
            btn.className = 'list-btn';
            const kindLabel = target.isCommander ? ' [統率者]' : (target.isToken ? ' [トークン]' : (target.isLand ? ' [土地]' : ''));
            btn.innerHTML = '📎 <b>' + escapeHtml(dispTarget.name) + '</b>' + kindLabel + ' に装着する';
            btn.addEventListener('click', () => attachCardToTarget(attachingSourceUid, String(target.uid)));
            listContainer.appendChild(btn);
        });
    }

    const modal = document.getElementById('attachModal');
    if (modal) modal.classList.add('show');
}

function closeAttachModal() {
    const modal = document.getElementById('attachModal');
    if (modal) modal.classList.remove('show');
    attachingSourceUid = null;
}

// source を target に装着する。盤面は装着を1段までしか描画しないので、2段以上や輪にならないようにつなぎ直す。
// 戻り値は実際の装着先（target がすでに何かに付いていれば、そのいちばん上のカード）。
function resolveAttachHost(cards, sourceCard, targetCard) {
    const byUid = (uid) => (cards || []).find(c => c && String(c.uid) === String(uid));
    let host = targetCard;
    const seen = new Set();
    while (host.attachedToUid && !seen.has(String(host.uid))) {
        seen.add(String(host.uid));
        const next = byUid(host.attachedToUid);
        if (!next) break;
        host = next;
    }
    // たどった先が source 自身なら、target を外して target を装着先にする
    if (host === sourceCard || seen.has(String(sourceCard.uid))) {
        targetCard.attachedToUid = null;
        host = targetCard;
    }
    sourceCard.attachedToUid = String(host.uid);
    // source に付いていたカードも、同じ装着先へ付け替える
    (cards || []).forEach(c => {
        if (c && c !== host && c !== sourceCard && c.attachedToUid && String(c.attachedToUid) === String(sourceCard.uid)) {
            c.attachedToUid = String(host.uid);
        }
    });
    return host;
}

function attachCardToTarget(sourceUid, targetUid) {
    const sourceCard = (battlefield || []).find(c => c && String(c.uid) === String(sourceUid));
    const targetCard = (battlefield || []).find(c => c && String(c.uid) === String(targetUid));
    if (!sourceCard || !targetCard || sourceCard === targetCard) return;

    const hostCard = resolveAttachHost(battlefield, sourceCard, targetCard);
    closeAttachModal();
    renderPlayBoard();
    showToast("「" + getDisplayCardFace(sourceCard).name + "」を「" + getDisplayCardFace(hostCard).name + "」の下に装着しました");
}

function detachCard(sourceUid) {
    const sourceCard = (battlefield || []).find(c => c && String(c.uid) === String(sourceUid));
    if (!sourceCard) return;

    sourceCard.attachedToUid = null;
    renderPlayBoard();
    showToast("「" + getDisplayCardFace(sourceCard).name + "」の装着を解除しました");
}

function clearAttachmentsOnTargetLeave(targetUid) {
    (battlefield || []).forEach(c => {
        if (c && String(c.attachedToUid) === String(targetUid)) {
            c.attachedToUid = null;
        }
    });
}

// =========================================================================
// ライブラリー操作（上からX枚見る・移動・並べ替え）
// =========================================================================
function openPeekModal() {
    if (!Array.isArray(library) || library.length === 0) {
        showToast('山札が空です', 'warn');
        return;
    }
    const countInput = document.getElementById('peekCountInput');
    let requested = parseInt(countInput ? countInput.value : '3', 10);
    if (isNaN(requested) || requested < 1) requested = 3;
    // 0 や文字が入っていたときは、実際に使った枚数を入力欄にも戻す
    if (countInput) countInput.value = String(requested);

    const actualCount = Math.min(requested, library.length);
    topPeekCards = [];
    for (let i = 0; i < actualCount; i++) {
        const card = library.pop();
        if (card) topPeekCards.push(createSafeCardObject(card));
    }

    renderPeekModal();
    const modal = document.getElementById('peekModal');
    if (modal) modal.classList.add('show');
}

function renderPeekModal() {
    const grid = document.getElementById('peekCardGrid');
    const info = document.getElementById('peekInfoText');
    if (!grid) return;

    if (info) {
        info.innerText = '見ているカード ' + topPeekCards.length + '枚（左が山札の一番上） ／ 残りの山札 ' + library.length + '枚';
    }
    // 枚数が少ないほどカードを大きく出す（幅の計算は CSS 側）
    grid.style.setProperty('--n', String(Math.min(7, Math.max(3, topPeekCards.length))));

    grid.innerHTML = '';
    if (topPeekCards.length === 0) {
        grid.innerHTML = '<span class="status-text" style="padding:40px 20px;">見ているカードはもうありません。</span>';
        // 残りがないので、閉じる以外にすることがないことを示す
        document.querySelectorAll('#peekModal .peek-foot .secondary-btn').forEach(b => { b.disabled = true; });
        const closeBtn = document.querySelector('#peekModal .peek-foot .primary-btn');
        if (closeBtn) closeBtn.innerText = '閉じる';
        return;
    }
    document.querySelectorAll('#peekModal .peek-foot .secondary-btn').forEach(b => { b.disabled = false; });
    const topBtn = document.querySelector('#peekModal .peek-foot .primary-btn');
    if (topBtn) topBtn.innerText = '山札の上に戻して閉じる';

    const makeBtn = (label, cls, title, onClick, disabled) => {
        const btn = document.createElement('button');
        btn.className = 'peek-btn ' + cls;
        btn.innerText = label;
        btn.title = title;
        btn.disabled = !!disabled;
        btn.addEventListener('click', onClick);
        return btn;
    };

    topPeekCards.forEach((card, idx) => {
        const safeCard = createSafeCardObject(card);
        const wrapper = document.createElement('div');
        wrapper.className = 'peek-card';

        const orderLabel = idx === 0 ? '一番上' : (idx + 1) + '枚目';
        wrapper.innerHTML = '<div class="peek-order">' + orderLabel + '</div>' +
            '<div class="card-visual">' + buildCardVisualHtml(safeCard, false) + '</div>' +
            '<div class="peek-name" title="' + escapeHtml(safeCard.name) + '">' + escapeHtml(safeCard.name) + '</div>';

        const imgEl = wrapper.querySelector('img');
        if (imgEl && safeCard.imageUrl) {
            imgEl.title = 'クリックで拡大';
            imgEl.addEventListener('click', () => openModal(safeCard.imageUrl, safeCard.name));
        }

        // 山札に戻す順番の入れ替え
        const orderRow = document.createElement('div');
        orderRow.className = 'peek-row';
        orderRow.appendChild(makeBtn('◀ 上へ', 'order', '山札に戻すときの順番を1つ上（左）にする', () => peekReorder(idx, -1), idx === 0));
        orderRow.appendChild(makeBtn('下へ ▶', 'order', '山札に戻すときの順番を1つ下（右）にする', () => peekReorder(idx, 1), idx === topPeekCards.length - 1));
        wrapper.appendChild(orderRow);

        const row1 = document.createElement('div');
        row1.className = 'peek-row';
        row1.appendChild(makeBtn('✋ 手札へ', 'hand', 'このカードを手札に加える', () => peekMoveToHand(idx)));
        row1.appendChild(makeBtn('⚔ 戦場へ', 'top', safeCard.isLand ? '土地として戦場に出す' : '戦場に出す', () => peekMoveToBattlefield(idx)));
        wrapper.appendChild(row1);

        const rowLeave = document.createElement('div');
        rowLeave.className = 'peek-row';
        rowLeave.appendChild(makeBtn('🪦 墓地へ', 'grave', 'このカードを墓地に置く', () => peekMoveToGraveyard(idx)));
        rowLeave.appendChild(makeBtn('🌀 追放へ', 'exile', 'このカードを追放する', () => peekMoveToExile(idx)));
        wrapper.appendChild(rowLeave);

        const row2 = document.createElement('div');
        row2.className = 'peek-row';
        row2.appendChild(makeBtn('⬆ 山札の上', 'libtop', 'このカードだけ先に山札の一番上へ置く', () => peekMoveToTop(idx)));
        row2.appendChild(makeBtn('⬇ 山札の下', 'bottom', 'このカードを山札の一番下へ送る', () => peekMoveToBottom(idx)));
        wrapper.appendChild(row2);

        grid.appendChild(wrapper);
    });
}

// 見ているカードの順番を入れ替える（dir: -1 で上、1 で下）
function peekReorder(idx, dir) {
    const to = idx + dir;
    if (to < 0 || to >= topPeekCards.length) return;
    [topPeekCards[idx], topPeekCards[to]] = [topPeekCards[to], topPeekCards[idx]];
    renderPeekModal();
}

function peekMoveToExile(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        removed.tapped = false;
        removed.isFlipped = false;
        exile.push(createSafeCardObject(removed));
        showToast("「" + removed.name + "」を追放しました");
    }
    renderPeekModal();
}

function peekMoveToBattlefield(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        const safeC = createSafeCardObject(removed);
        safeC.tapped = false;
        safeC.isFlipped = false;
        battlefield.push(safeC);
        showToast("「" + removed.name + "」を戦場に出しました");
    }
    renderPeekModal();
}

function peekMoveToHand(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        removed.tapped = false;
        removed.isFlipped = false;
        hand.push(createSafeCardObject(removed));
        showToast("「" + removed.name + "」を手札に加えました");
    }
    renderPeekModal();
}

function peekMoveToGraveyard(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        removed.tapped = false;
        removed.isFlipped = false;
        graveyard.push(createSafeCardObject(removed));
        showToast("「" + removed.name + "」を墓地に送りました");
    }
    renderPeekModal();
}

function peekMoveToTop(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        removed.isFlipped = false;
        library.push(createSafeCardObject(removed));
        showToast("「" + removed.name + "」を山札の一番上に置きました");
    }
    renderPeekModal();
}

function peekMoveToBottom(idx) {
    const removed = topPeekCards.splice(idx, 1)[0];
    if (removed) {
        removed.isFlipped = false;
        library.unshift(createSafeCardObject(removed));
        showToast("「" + removed.name + "」を山札の一番下に送りました");
    }
    renderPeekModal();
}

function peekAllToTop() {
    const count = topPeekCards.length;
    for (let i = topPeekCards.length - 1; i >= 0; i--) {
        const c = createSafeCardObject(topPeekCards[i]);
        c.isFlipped = false;
        library.push(c);
    }
    topPeekCards = [];
    closePeekModal();
    if (count > 0) showToast("残りの" + count + "枚を山札の上に戻しました");
}

function peekAllToBottom() {
    topPeekCards.forEach(c => {
        const safeC = createSafeCardObject(c);
        safeC.isFlipped = false;
        library.unshift(safeC);
    });
    topPeekCards = [];
    closePeekModal();
    showToast("残りのカードを山札の下に送りました");
}

function peekAllShuffle() {
    topPeekCards.forEach(c => {
        const safeC = createSafeCardObject(c);
        safeC.isFlipped = false;
        library.push(safeC);
    });
    topPeekCards = [];
    shuffleLibrary();
    closePeekModal();
    showToast("残りのカードを山札に戻してシャッフルしました");
}

function closePeekModal() {
    if (topPeekCards.length > 0) {
        for (let i = topPeekCards.length - 1; i >= 0; i--) {
            const c = createSafeCardObject(topPeekCards[i]);
            c.isFlipped = false;
            library.push(c);
        }
        topPeekCards = [];
    }
    const modal = document.getElementById('peekModal');
    if (modal) modal.classList.remove('show');
    renderPlayBoard();
}
