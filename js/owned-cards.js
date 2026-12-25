// 所持チェック。デッキ構築の一覧で、持っているカードに印を付ける。
// 印はデッキごとに、カード名で覚える（同じカードでも、別のデッキでは別に付ける）。
// 所持チェック中だけ、カードを押すと印が切り替わる（ふだんの拡大表示やボタンと取り合わないように）。

// いま開いているデッキの印。デッキのデータ（edh_decks_data の ownedCards）に入れて、デッキと一緒に保存する
function getOwnedCards() {
    const deck = decksData[currentDeckId];
    return normalizeOwnedCards(deck && deck.ownedCards);
}

function saveOwnedCards(list) {
    const deck = decksData[currentDeckId];
    if (!deck) return;
    deck.ownedCards = normalizeOwnedCards(list);
    try { persistDecksData(); }
    catch (e) { showToast('所持チェックを保存できませんでした（ブラウザの保存領域がいっぱいです）', 'warn'); }
}

function isCardOwned(name) {
    return getOwnedCards().includes(ownedCardKey(name));
}

// 統率者とメインデッキ（候補カード枠は数えない）
function ownedCountTargets() {
    return (masterCommander ? [masterCommander] : []).concat(masterDeck || []);
}

function toggleOwnedCheckMode() {
    // 共有 URL で開いたデッキは保存しないので、印も付けられない
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は所持チェックを使えません', 'warn'); return; }
    ownedCheckMode = !ownedCheckMode;
    if (!ownedCheckMode) currentOwnedFilter = 'all';
    hideHoverPreview();
    renderBuilderPreview();
}

function setOwnedFilter(key) {
    currentOwnedFilter = (key === 'owned' || key === 'missing') ? key : 'all';
    renderBuilderPreview();
}

// ふだんの一覧に出す、押せない小さな印。印を付けていないカードは「持ってない」として出す
// （まだ一度も所持チェックをしていないデッキは、全部が「持ってない」になる）
function ownedFlagHtml(name) {
    if (ownedCheckMode || sharedDeckViewActive) return '';
    const owned = isCardOwned(name);
    return '<span class="owned-flag ' + (owned ? 'owned' : 'missing') + '" title="' + (owned ? '持ってる' : '持ってない') + '（所持チェックで切り替え）">' + (owned ? '✓' : '持ってない') + '</span>';
}

// 所持チェック中のカードに付ける印（画像の上にかぶせるボタン）
function ownedMarkHtml(name) {
    const owned = isCardOwned(name);
    return '<button type="button" class="owned-mark' + (owned ? ' owned' : '') + '" aria-pressed="' + (owned ? 'true' : 'false') + '" title="押すと、持ってる／持ってないを切り替えます">' +
        '<span class="owned-mark-label">' + (owned ? '✓ 持ってる' : '持ってない') + '</span></button>';
}

// カード1枚（画像の枠か、リストの行）を所持チェック用にする。el の中の印と、押したときの切り替えを付ける
function attachOwnedMark(el, name) {
    el.dataset.ownedKey = ownedCardKey(name);
    el.classList.add('owned-check');
    el.classList.toggle('is-owned', isCardOwned(name));
    const btn = el.querySelector('.owned-mark');
    if (btn) btn.addEventListener('click', (e) => { e.stopPropagation(); toggleCardOwned(name); });
}

// 印を切り替える。一覧は描き直さず、同じカードの印だけを書き換える
// （描き直すと、絞り込み中に押したカードがその場で消えて、押し間違いに気づけない）
function toggleCardOwned(name) {
    const key = ownedCardKey(name);
    if (!key) return;
    const list = getOwnedCards();
    saveOwnedCards(list.includes(key) ? list.filter(k => k !== key) : list.concat([key]));
    refreshOwnedMarks();
}

function refreshOwnedMarks() {
    const owned = getOwnedCards();
    document.querySelectorAll('#previewScrollArea .owned-check').forEach(el => {
        const has = owned.includes(el.dataset.ownedKey);
        el.classList.toggle('is-owned', has);
        const btn = el.querySelector('.owned-mark');
        if (!btn) return;
        btn.classList.toggle('owned', has);
        btn.setAttribute('aria-pressed', has ? 'true' : 'false');
        const label = btn.querySelector('.owned-mark-label');
        if (label) label.innerText = has ? '✓ 持ってる' : '持ってない';
    });
    updateOwnedBar();
}

// 表示中のカードをまとめて切り替える（絞り込みと組み合わせて、土地だけ・クリーチャーだけ、のように使う）
async function markShownCardsOwned(owned) {
    const keys = [];
    document.querySelectorAll('#previewScrollArea .owned-check').forEach(el => {
        if (el.dataset.ownedKey && !keys.includes(el.dataset.ownedKey)) keys.push(el.dataset.ownedKey);
    });
    if (keys.length === 0) { showToast('表示中のカードがありません', 'warn'); return; }
    const ok = await uiConfirm('所持チェック', '表示中のカード ' + keys.length + '種を、すべて「' + (owned ? '持ってる' : '持ってない') + '」にします。\n（統率者・メインデッキ・候補カード枠のうち、いま画面に出ているカードが対象です）', owned ? '持ってるにする' : '持ってないにする');
    if (!ok) return;
    const list = getOwnedCards();
    saveOwnedCards(owned ? list.concat(keys) : list.filter(k => !keys.includes(k)));
    refreshOwnedMarks();
}

// 価格調査のカードリストに入れる内容。選んでいるデッキの持っていないカード（印を付けていないデッキは全部が持っていない扱い）。
// デッキを適用していないときと、共有 URL で開いたデッキでは、デッキリストをそのまま返す。
// 戻り値: { text, missingOnly, kinds（持っていないカードの種類数） }
function priceListFromCurrentDeck() {
    const targets = ownedCountTargets();
    if (sharedDeckViewActive || targets.length === 0) {
        const deckInput = document.getElementById('deckInput');
        return { text: deckInput ? deckInput.value.trim() : '', missingOnly: false, kinds: 0 };
    }
    const summary = summarizeOwnedCards(targets, getOwnedCards());
    return { text: missingCardListText(summary.missing), missingOnly: true, kinds: summary.missing.length };
}

function copyMissingCards() {
    const summary = summarizeOwnedCards(ownedCountTargets(), getOwnedCards());
    if (summary.missing.length === 0) { showToast('持っていないカードはありません', 'warn'); return; }
    navigator.clipboard.writeText(missingCardListText(summary.missing)).then(() => {
        showToast('持っていないカード ' + summary.missing.length + '種をコピーしました！');
    });
}

// 所持チェックのボタンと、チェック中に出す帯を、いまの状態に合わせる
function updateOwnedBar() {
    const summary = summarizeOwnedCards(ownedCountTargets(), getOwnedCards());
    const missingCount = summary.total - summary.owned;
    const btn = document.getElementById('ownedModeBtn');
    if (btn) {
        btn.hidden = sharedDeckViewActive;
        btn.classList.toggle('active', ownedCheckMode);
        btn.setAttribute('aria-pressed', ownedCheckMode ? 'true' : 'false');
        const showCount = !ownedCheckMode && missingCount > 0;
        btn.innerText = ownedCheckMode ? '✓ 所持チェックを終わる' : '☑ 所持チェック' + (showCount ? '（持ってない ' + missingCount + '枚）' : '');
    }
    const bar = document.getElementById('ownedBar');
    if (!bar) return;
    bar.hidden = !ownedCheckMode;
    if (!ownedCheckMode) return;
    const countEl = document.getElementById('ownedBarCount');
    if (countEl) countEl.innerHTML = '持ってる <b>' + summary.owned + '</b> / ' + summary.total + '枚<span class="owned-bar-missing' + (missingCount === 0 ? ' done' : '') + '">' +
        (missingCount === 0 ? '✓ すべて持っています' : '持ってない ' + missingCount + '枚') + '</span>';
    bar.querySelectorAll('.owned-filter-btn').forEach(el => el.classList.toggle('active', el.dataset.owned === currentOwnedFilter));
    const copyBtn = document.getElementById('ownedCopyBtn');
    if (copyBtn) copyBtn.disabled = summary.missing.length === 0;
}
