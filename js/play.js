// 一人回しの操作。
// ターンとステップ、マナプール、ライフ、ゲーム開始、カードの移動、ドラッグ＆ドロップ、キーボードショートカット。

// いまのステップがメイン1より前（アンタップ・アップキープ・ドロー）かどうか。
// ゲーム開始直後の第1ターンがこれにあたる（統率者戦は先攻も1ターン目に引く）
function isBeforeMain1(stepIndex) {
    return stepIndex < Math.max(0, stepsOrder.indexOf('main1'));
}

// メイン1へ進む。そこまでに毎ターン必ず行うこと（マナを空にする・全アンタップ・1枚引く）は
// まとめて済ませるので、ステップもアンタップではなくメイン1から始める。
// メイン1より前にいるときは同じターンのメイン1へ、それ以外は次のターンのメイン1へ進む
function nextTurn() {
    if (!isBeforeMain1(currentStepIndex)) turnNumber++;
    currentStepIndex = Math.max(0, stepsOrder.indexOf('main1'));
    manaPool = { w: 0, u: 0, b: 0, r: 0, g: 0, c: 0 };
    (battlefield || []).forEach(c => { if (c) c.tapped = false; });
    const drawn = library.length > 0 ? library.pop() : null;
    if (drawn) {
        hand.push(createSafeCardObject(drawn));
        lastDrawnUid = String(drawn.uid);
    }
    updateCountersDisplay();
    updateTurnDisplay();
    renderPlayBoard();
    lastDrawnUid = null;
    if (drawn) showToast('第' + turnNumber + 'ターンのメイン1: 全アンタップして1枚引きました');
    else showToast('第' + turnNumber + 'ターンのメイン1: 全アンタップしました（山札がないので引けません）', 'warn');
}

// ---- 1手戻す ----
// 操作のたびに盤面全体を控えておき、「1手戻す」でひとつ前の控えに戻す。
// 控えは描画のあとにまとめて取るので、1回の操作（例: 次のメイン1へ）は1手として戻せる。
const PLAY_HISTORY_MAX = 40;
let playHistory = [];
let playHistoryCurrent = null;
let playHistoryTimer = null;

function capturePlayState() {
    return JSON.stringify({
        library, hand, battlefield, graveyard, exile, topPeekCards,
        commanderInZone, commanderCastCount, turnNumber, currentStepIndex,
        manaPool, opponentLife, mulliganCount, openingHandKept, mulliganBottomPending
    });
}

// 控えの列に1件足す（古いものから捨てる）。変わっていなければ足さない
function pushPlayHistory(stack, previous, current, max) {
    if (previous === null || previous === current) return stack;
    return stack.concat([previous]).slice(-max);
}

function recordPlayHistory() {
    playHistoryTimer = null;
    const now = capturePlayState();
    playHistory = pushPlayHistory(playHistory, playHistoryCurrent, now, PLAY_HISTORY_MAX);
    playHistoryCurrent = now;
    updateUndoButton();
}

// 描画のたびに呼ぶ。同じ操作の中で何度呼ばれても、控えを取るのは1回にする
function schedulePlayHistory() {
    if (playHistoryTimer !== null) return;
    playHistoryTimer = setTimeout(recordPlayHistory, 0);
}

// ゲームを始め直したときは、前のゲームへは戻れないようにする
function resetPlayHistory() {
    playHistory = [];
    playHistoryCurrent = capturePlayState();
    updateUndoButton();
}

function updateUndoButton() {
    const btn = document.getElementById('undoBtn');
    if (btn) btn.disabled = playHistory.length === 0;
}

function undoPlay() {
    // まだ控えていない操作があれば、先に控えてから戻す
    if (playHistoryTimer !== null) { clearTimeout(playHistoryTimer); recordPlayHistory(); }
    if (playHistory.length === 0) { showToast('これ以上は戻せません', 'warn'); return; }
    const snapshot = playHistory[playHistory.length - 1];
    playHistory = playHistory.slice(0, -1);
    const s = JSON.parse(snapshot);
    library = s.library; hand = s.hand; battlefield = s.battlefield; graveyard = s.graveyard; exile = s.exile;
    topPeekCards = s.topPeekCards;
    commanderInZone = s.commanderInZone; commanderCastCount = s.commanderCastCount;
    turnNumber = s.turnNumber; currentStepIndex = s.currentStepIndex;
    manaPool = s.manaPool; opponentLife = s.opponentLife; mulliganCount = s.mulliganCount || 0;
    openingHandKept = !!s.openingHandKept; mulliganBottomPending = s.mulliganBottomPending || 0;
    playHistoryCurrent = snapshot;
    updateCountersDisplay();
    updateOpponentLifeDisplay();
    updateTurnDisplay();
    renderPlayBoard();
    updateUndoButton();
    showToast('1手戻しました');
}

// ---- マリガン ----
let mulliganCount = 0;
// 初手をキープしたか、キープのあと山札の下に置く残りの枚数
let openingHandKept = false;
let mulliganBottomPending = 0;

// 手札の上に出す案内の種類。'decide' = キープかマリガンかを選ぶ、'bottom' = 山札の下に置くカードを選ぶ
// 何も出していないうちに操作を始めたら（戦場に出す、メイン1へ進む）、キープしたものとして案内を消す
function openingPromptMode(s) {
    if (s.bottomPending > 0) return 'bottom';
    if (s.turnNumber === 1 && !s.kept && s.beforeMain1 && s.battlefieldCount === 0) return 'decide';
    return 'none';
}

function updateOpeningBanner() {
    const banner = document.getElementById('openingBanner');
    const handZone = document.getElementById('playHandZone');
    if (!banner) return;
    const mode = (hand || []).length === 0 ? 'none' : openingPromptMode({
        bottomPending: mulliganBottomPending, turnNumber, kept: openingHandKept,
        beforeMain1: isBeforeMain1(currentStepIndex), battlefieldCount: (battlefield || []).length
    });
    banner.hidden = mode === 'none';
    banner.classList.toggle('bottom', mode === 'bottom');
    if (handZone) handZone.classList.toggle('choosing-bottom', mode === 'bottom');
    const text = document.getElementById('openingBannerText');
    if (!text || mode === 'none') return;
    if (mode === 'bottom') {
        text.innerText = '山札の下に置くカードをクリック（あと ' + mulliganBottomPending + '枚）';
        return;
    }
    const bottom = mulliganBottomCount(mulliganCount);
    text.innerText = mulliganCount === 0 ? '初手 ' + hand.length + '枚 ― キープしますか？'
        : 'マリガン ' + mulliganCount + '回目' + (bottom > 0 ? ' ― キープすると ' + bottom + '枚を山札の下へ' : ' ― 1回目は枚数を減らしません');
}

// 初手をキープする。マリガンしていたら、そのぶんを山札の下に置く案内に進む
function keepOpeningHand() {
    openingHandKept = true;
    // 統率者は山札に置けないので、置ける枚数までにする
    const movable = (hand || []).filter(c => c && !c.isCommander).length;
    mulliganBottomPending = Math.min(mulliganBottomCount(mulliganCount), movable);
    renderPlayBoard();
    showToast(mulliganBottomPending > 0 ? 'キープ: 手札から ' + mulliganBottomPending + '枚を選んで山札の下に置いてください' : '初手をキープしました');
}

// マリガンのぶんとして、手札の1枚を山札の下に置く
function mulliganPutBottom(uid) {
    if (mulliganBottomPending <= 0) return;
    const idx = hand.findIndex(c => String(c.uid) === String(uid));
    if (idx === -1) return;
    if (hand[idx].isCommander) { showToast('統率者は山札の下に置けません', 'warn'); return; }
    const safeC = createSafeCardObject(hand.splice(idx, 1)[0]);
    safeC.isFlipped = false;
    library.unshift(safeC);
    mulliganBottomPending--;
    renderPlayBoard();
    showToast('「' + safeC.name + '」を山札の下に置きました' + (mulliganBottomPending > 0 ? '（あと ' + mulliganBottomPending + '枚）' : '。手札は ' + hand.length + '枚です'));
}

// 統率者戦は最初の1回が無料なので、N 回目のマリガンでは N-1 枚を山札の下に置く
function mulliganBottomCount(count) {
    return Math.max(0, count - 1);
}

// 手札を山札に混ぜて7枚引き直す。第1ターンだけできる
function mulligan() {
    if (turnNumber !== 1) { showToast('マリガンは第1ターンだけできます', 'warn'); return; }
    // 手札に統率者があるときは、山札に混ぜずに手札に残す
    const keep = (hand || []).filter(c => c && c.isCommander);
    (hand || []).filter(c => c && !c.isCommander).forEach(c => {
        const safeC = createSafeCardObject(c);
        safeC.tapped = false;
        safeC.isFlipped = false;
        library.push(safeC);
    });
    hand = keep;
    shuffleLibrary();
    for (let i = 0; i < 7 && library.length > 0; i++) {
        const drawn = library.pop();
        if (drawn) hand.push(createSafeCardObject(drawn));
    }
    mulliganCount++;
    openingHandKept = false;
    mulliganBottomPending = 0;
    // 引き直したあとに、あらためて第1ターンのドローができるようにする
    currentStepIndex = 0;
    updateTurnDisplay();
    renderPlayBoard();
    showToast('マリガン ' + mulliganCount + '回目: 7枚引き直しました');
}

// 一人回し画面のキーボードショートカット。一覧（キー操作の小窓）もこの表から作る
const PLAY_SHORTCUTS = [
    { key: 't', label: 'T', action: 'nextTurn', text: 'メイン1へ進む（アンタップ＋1枚引く）' },
    { key: ' ', label: 'Space', action: 'nextStep', text: '次のステップへ' },
    { key: 'n', label: 'N', action: 'nextStep', text: '次のステップへ' },
    { key: 'z', label: 'Z', action: 'undo', text: '1手戻す' },
    { key: 'd', label: 'D', action: 'draw', text: '1枚引く' },
    { key: 'u', label: 'U', action: 'untapAll', text: '全アンタップ' },
    { key: 's', label: 'S', action: 'search', text: '山札サーチ' },
    { key: 'p', label: 'P', action: 'peek', text: '山札の上を見る' },
    { key: 'k', label: 'K', action: 'token', text: 'トークン生成' },
    { key: 'g', label: 'G', action: 'graveyard', text: '墓地の一覧' },
    { key: 'e', label: 'E', action: 'exile', text: '追放領域の一覧' },
    { key: '?', label: '?', action: 'help', text: 'この一覧を出す／閉じる' }
];

function findPlayShortcut(key) {
    const k = String(key || '').toLowerCase();
    return PLAY_SHORTCUTS.find(s => s.key === k) || null;
}

function isShortcutHelpOpen() {
    const box = document.getElementById('shortcutHelp');
    return !!box && !box.hidden;
}

// キー操作の一覧の小窓を出す／閉じる。外側をクリックしても閉じる
function toggleShortcutHelp(show) {
    const box = document.getElementById('shortcutHelp');
    if (!box) return;
    const open = typeof show === 'boolean' ? show : box.hidden;
    if (open) {
        box.innerHTML = '<div class="shortcut-title">⌨ キー操作</div>' + PLAY_SHORTCUTS.map(s =>
            '<div class="shortcut-row"><kbd>' + escapeHtml(s.label) + '</kbd><span>' + escapeHtml(s.text) + '</span></div>').join('');
    }
    box.hidden = !open;
}

function handleShortcutHelpOutsideClick(e) {
    if (!isShortcutHelpOpen()) return;
    if (e.target.closest('#shortcutHelp') || e.target.closest('#shortcutHelpBtn')) return;
    toggleShortcutHelp(false);
}

function handlePlayShortcut(e) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const viewPlay = document.getElementById('viewPlay');
    if (!viewPlay || !viewPlay.classList.contains('active')) return;
    if (e.key === 'Escape' && isShortcutHelpOpen()) { toggleShortcutHelp(false); return; }
    if (isAnyModalOpen()) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!masterCommander && (masterDeck || []).length === 0) return;

    // 配列によっては Shift+/ が「/」のまま届くので、「?」として扱う
    const shortcut = findPlayShortcut(e.key === '/' && e.shiftKey ? '?' : e.key);
    if (!shortcut) return;
    // ボタンにフォーカスが残っていると Space がそのボタンを押してしまうので、外してから処理する
    if (shortcut.key === ' ' && tag === 'BUTTON') e.target.blur();
    const actions = {
        nextTurn: nextTurn, nextStep: nextStep, undo: undoPlay, draw: drawCard, untapAll: untapAll,
        search: openSearchModal, peek: openPeekModal, token: openTokenModal,
        graveyard: () => openZoneModal('graveyard'), exile: () => openZoneModal('exile'),
        help: () => toggleShortcutHelp()
    };
    actions[shortcut.action]();
    e.preventDefault();
}

function nextStep() {
    // 最後のステップの次は、「次のメイン1へ」と同じにする
    if (currentStepIndex + 1 >= stepsOrder.length) { nextTurn(); return; }
    currentStepIndex++;
    updateTurnDisplay();
}

function setStep(stepName) {
    const idx = stepsOrder.indexOf(stepName);
    if (idx !== -1) { currentStepIndex = idx; updateTurnDisplay(); }
}

function updateTurnDisplay() {
    const turnDisplay = document.getElementById('turnDisplay');
    if (turnDisplay) turnDisplay.innerText = "第" + turnNumber + "ターン";
    stepsOrder.forEach((step, idx) => {
        const el = document.getElementById('step-' + step);
        if (el) {
            if (idx === currentStepIndex) { el.classList.add('active'); }
            else { el.classList.remove('active'); }
        }
    });
    // 「次へ」のボタンに、押すと進む先を出す
    const nextEl = document.getElementById('step-' + stepsOrder[currentStepIndex + 1]);
    const nextLabel = document.getElementById('dockNextStep');
    if (nextLabel) nextLabel.innerText = nextEl ? '→ ' + nextEl.innerText : '→ 第' + (turnNumber + 1) + 'ターンのメイン1';
    // いまのステップが横スクロールで隠れないようにする
    const activeEl = document.getElementById('step-' + stepsOrder[currentStepIndex]);
    if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // メイン1より前（第1ターンの開始時など）は、同じターンのメイン1へ進むボタンにする
    const turnLabel = document.getElementById('dockTurnLabel');
    if (turnLabel) turnLabel.innerText = isBeforeMain1(currentStepIndex) ? 'メイン1へ ⏩' : '次のメイン1へ ⏩';
    updateOpeningBanner();
    schedulePlayHistory();
}

function clearMana() {
    manaPool = { w: 0, u: 0, b: 0, r: 0, g: 0, c: 0 };
    updateCountersDisplay();
}

function adjustMana(colorKey, delta) {
    if (!manaPool || manaPool[colorKey] === undefined) return;
    manaPool[colorKey] = Math.max(0, (manaPool[colorKey] || 0) + delta);
    updateCountersDisplay();
}

async function editManaPrompt(colorKey) {
    if (!manaPool || manaPool[colorKey] === undefined) return;
    const labels = { w: '白 (W)', u: '青 (U)', b: '黒 (B)', r: '赤 (R)', g: '緑 (G)', c: '無色 (C)' };
    const currentVal = manaPool[colorKey] || 0;
    const input = await uiPrompt((labels[colorKey] || colorKey.toUpperCase()) + ' マナ', 'マナの数を入力してください（0以上の整数）', String(currentVal));
    if (input === null) return;
    const parsed = parseInt(input.trim(), 10);
    if (isNaN(parsed)) {
        showToast('0以上の整数を入力してください', 'warn');
        return;
    }
    manaPool[colorKey] = Math.max(0, parsed);
    updateCountersDisplay();
}

function adjustOpponentLife(amount) {
    opponentLife += amount;
    updateOpponentLifeDisplay();
}

function updateOpponentLifeDisplay() {
    const lifeEl = document.getElementById('opponentLifeDisplay');
    if (lifeEl) {
        lifeEl.innerText = opponentLife;
    }
    schedulePlayHistory();
}

function adjustCommanderTax(amount) {
    commanderCastCount = Math.max(0, commanderCastCount + amount);
    updateCountersDisplay();
}

function updateCountersDisplay() {
    if (document.getElementById('manaW')) document.getElementById('manaW').innerText = manaPool.w;
    if (document.getElementById('manaU')) document.getElementById('manaU').innerText = manaPool.u;
    if (document.getElementById('manaB')) document.getElementById('manaB').innerText = manaPool.b;
    if (document.getElementById('manaR')) document.getElementById('manaR').innerText = manaPool.r;
    if (document.getElementById('manaG')) document.getElementById('manaG').innerText = manaPool.g;
    if (document.getElementById('manaC')) document.getElementById('manaC').innerText = manaPool.c;
    ['w', 'u', 'b', 'r', 'g', 'c'].forEach(k => {
        const cell = document.getElementById('manaCell' + k.toUpperCase());
        if (cell) cell.classList.toggle('has-mana', (manaPool[k] || 0) > 0);
    });
    // 合計を出しておくと、唱えられるかをひと目で判断できる
    const manaTotal = ['w', 'u', 'b', 'r', 'g', 'c'].reduce((sum, k) => sum + (manaPool[k] || 0), 0);
    const totalEl = document.getElementById('manaTotal');
    if (totalEl) { totalEl.innerText = manaTotal; totalEl.classList.toggle('has-mana', manaTotal > 0); }
    const clearBtn = document.getElementById('manaClearBtn');
    if (clearBtn) clearBtn.disabled = manaTotal === 0;
    if (document.getElementById('commanderTaxCount')) document.getElementById('commanderTaxCount').innerText = commanderCastCount + '回';
    const taxCostEl = document.getElementById('commanderTaxCost');
    if (taxCostEl) {
        taxCostEl.innerText = '追加 +' + (commanderCastCount * 2) + 'マナ';
        taxCostEl.classList.toggle('has-tax', commanderCastCount > 0);
    }
    schedulePlayHistory();
}

// ドラッグ中のカードをどこへ置くかは、カーソルの位置ではなく「カードの真ん中」がどこにあるかで決める
// （大きなカードの端をつかんでいても、カードが半分入れば置ける）。
// layout は各領域の矩形 { hand, graveyard, exile, nonLand, land, battlefield, cards: [{ uid, isLand, rect }] }。
// 戻り値は { zone: 'nonland' | 'land' | 'graveyard' | 'exile' | 'hand' | null, cardUid?, isLand? }
// 墓地・追放領域はカードより幅が狭く、カードの真ん中を合わせにくいので、
// カーソル（cursor: { x, y }）がその上にあるときも置けるようにする。
function resolveDropTarget(x, y, layout, cursor) {
    const inside = (r) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    const cursorIn = (r) => !!r && !!cursor && cursor.x >= r.left && cursor.x <= r.right && cursor.y >= r.top && cursor.y <= r.bottom;
    if (cursorIn(layout.graveyard)) return { zone: 'graveyard' };
    if (cursorIn(layout.exile)) return { zone: 'exile' };
    // 戦場のカードの上なら、そのカードの手前に入れる
    const card = (layout.cards || []).find(c => inside(c.rect));
    if (card) return { zone: card.isLand ? 'land' : 'nonland', cardUid: card.uid, isLand: card.isLand };
    if (inside(layout.nonLand)) return { zone: 'nonland' };
    if (inside(layout.land)) return { zone: 'land' };
    if (inside(layout.graveyard)) return { zone: 'graveyard' };
    if (inside(layout.exile)) return { zone: 'exile' };
    if (inside(layout.hand)) return { zone: 'hand' };
    // 段と段のすき間（見出しなど）や、戦場と手札の境目の余白では、縦に近いほうの段に置く
    const bf = layout.battlefield;
    const bfBottom = bf ? Math.max(bf.bottom, layout.hand ? layout.hand.top : bf.bottom) : 0;
    if (bf && x >= bf.left && x <= bf.right && y >= bf.top && y <= bfBottom && layout.nonLand && layout.land) {
        const gap = (r) => (y < r.top ? r.top - y : (y > r.bottom ? y - r.bottom : 0));
        return { zone: gap(layout.land) <= gap(layout.nonLand) ? 'land' : 'nonland' };
    }
    return { zone: null };
}

// つかんだ位置からカードの真ん中までのずれ（dragstart で記録する）
let dragCenterOffset = { x: 0, y: 0 };

function currentDropTarget(e) {
    const rectOf = (el) => (el ? el.getBoundingClientRect() : null);
    const cards = Array.from(document.querySelectorAll('.battlefield-zone .battlefield-card'))
        .filter(el => el.dataset.uid && el.dataset.uid !== draggedCardUid)
        .map(el => {
            const c = (battlefield || []).find(b => b && String(b.uid) === el.dataset.uid);
            return { uid: el.dataset.uid, isLand: !!(c && c.isLand), rect: el.getBoundingClientRect() };
        });
    return resolveDropTarget(e.clientX + dragCenterOffset.x, e.clientY + dragCenterOffset.y, {
        hand: rectOf(document.querySelector('.hand-main')),
        graveyard: rectOf(document.getElementById('playGraveyardZone')),
        exile: rectOf(document.getElementById('playExileZone')),
        nonLand: rectOf(document.getElementById('battlefieldNonLand')),
        land: rectOf(document.getElementById('battlefieldLand')),
        battlefield: rectOf(document.querySelector('.battlefield-zone')),
        cards
    }, { x: e.clientX, y: e.clientY });
}

function clearDropHighlight() {
    document.querySelectorAll('.card-wrapper.drag-over').forEach(el => el.classList.remove('drag-over'));
    document.querySelectorAll('.zone-drag-over').forEach(el => el.classList.remove('zone-drag-over'));
}

// 一人回しの盤面全体でドラッグを受け、置き先はカードの真ん中の位置から決める
function setupPlayDragAndDrop() {
    const board = document.querySelector('.play-board-area');
    if (!board) return;
    const zoneEls = { nonland: 'battlefieldNonLand', land: 'battlefieldLand', graveyard: 'playGraveyardZone', exile: 'playExileZone', hand: 'playHandZone' };
    board.addEventListener('dragover', (e) => {
        if (!draggedCardUid) return;
        e.preventDefault();
        const target = currentDropTarget(e);
        clearDropHighlight();
        if (target.cardUid) {
            const cardEl = Array.from(document.querySelectorAll('.battlefield-zone .battlefield-card')).find(el => el.dataset.uid === target.cardUid);
            if (cardEl) cardEl.classList.add('drag-over');
        }
        const zoneEl = target.zone ? document.getElementById(zoneEls[target.zone]) : null;
        if (zoneEl) zoneEl.classList.add('zone-drag-over');
    });
    board.addEventListener('dragleave', (e) => {
        if (!board.contains(e.relatedTarget)) clearDropHighlight();
    });
    board.addEventListener('drop', (e) => {
        if (!draggedCardUid) return;
        const target = currentDropTarget(e);
        if (target.cardUid) dropOnCard(e, target.cardUid, target.isLand);
        else if (target.zone === 'nonland' || target.zone === 'land') dropToBattlefieldRow(e, target.zone === 'land');
        else if (target.zone === 'graveyard' || target.zone === 'exile' || target.zone === 'hand') dropToZone(e, target.zone);
        else { e.preventDefault(); setTimeout(finishDrag, 0); }
    });
}

let uidCounter = 1;
function startNewGame() {
    const validMasterDeck = (masterDeck || []).map(c => createSafeCardObject(c));
    if (!masterCommander && validMasterDeck.length === 0) {
        showToast('先に「デッキ構築・一覧」タブでデッキを読み込んでください', 'warn');
        switchTab('builder');
        return;
    }

    library = validMasterDeck.map((c) => ({ ...createSafeCardObject(c), uid: String(uidCounter++), tapped: false, isFlipped: false, counters: 0, attachedToUid: null }));
    hand = [];
    battlefield = [];
    graveyard = [];
    exile = [];
    topPeekCards = [];
    commanderInZone = true;
    commanderCastCount = 0;
    turnNumber = 1;
    currentStepIndex = 0;
    mulliganCount = 0;
    openingHandKept = false;
    mulliganBottomPending = 0;
    
    opponentLife = 40;
    updateOpponentLifeDisplay();

    clearMana();

    shuffleLibrary();

    for (let i = 0; i < 7 && library.length > 0; i++) {
        let drawn = library.pop();
        if (drawn) hand.push(createSafeCardObject(drawn));
    }

    updateCountersDisplay();
    updateTurnDisplay();
    renderPlayBoard();
    resetPlayHistory();
}

async function confirmResetGame() {
    const inProgress = turnNumber > 1 || (battlefield || []).length > 0 || (graveyard || []).length > 0 || (exile || []).length > 0;
    if (inProgress) {
        const ok = await uiConfirm('ゲームリセット', '現在の盤面を破棄して、初手7枚から始め直します。', 'リセットする', true);
        if (!ok) return;
    }
    startNewGame();
    if (masterCommander || (masterDeck || []).length > 0) showToast('新しいゲームを開始しました');
}

function playFromHandToBattlefield(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx === -1) return;
    const card = hand.splice(idx, 1)[0];
    if (card) {
        const safeC = createSafeCardObject(card);
        safeC.tapped = false;
        // 手札で裏返してあれば、その面のまま戦場に出す
        safeC.isLand = entersAsLand(safeC);
        battlefield.push(safeC);
    }
    renderPlayBoard();
}

// 引いた直後の1回の描画だけ、そのカードを目立たせる
let lastDrawnUid = null;
function drawCard() {
    if (library.length === 0) { showToast('山札がありません', 'warn'); return; }
    let card = library.pop();
    if (card) {
        hand.push(createSafeCardObject(card));
        lastDrawnUid = String(card.uid);
    }
    renderPlayBoard();
    lastDrawnUid = null;
}

function untapAll() {
    if (!(battlefield || []).some(c => c && c.tapped)) { showToast('タップ中のカードはありません', 'warn'); return; }
    battlefield.forEach(c => c.tapped = false);
    renderPlayBoard();
}


function castCommander() {
    if (!masterCommander) return;
    commanderInZone = false;
    let safeCmd = createSafeCardObject(masterCommander);
    safeCmd.isCommander = true;
    safeCmd.uid = 'cmd_battle';
    safeCmd.tapped = false;
    safeCmd.isFlipped = false;
    safeCmd.isLand = false;
    safeCmd.counters = 0;
    safeCmd.attachedToUid = null;
    battlefield.push(safeCmd);
    commanderCastCount++;
    updateCountersDisplay();
    renderPlayBoard();
}

// 統率者がいまどこにあるかを返す（'zone' / 'battlefield' / 'hand' / 'graveyard' / 'exile' / 'library' / 'peek' / 'none'）。
// 手札に戻したあと山札や墓地へ動かすこともあるので、領域の表示はここで調べた場所から作る
function locateCommander(inZone, zones) {
    if (inZone) return 'zone';
    const has = (list) => (list || []).some(c => c && c.isCommander);
    const z = zones || {};
    if (has(z.battlefield)) return 'battlefield';
    if (has(z.hand)) return 'hand';
    if (has(z.graveyard)) return 'graveyard';
    if (has(z.exile)) return 'exile';
    if (has(z.library)) return 'library';
    if (has(z.peek)) return 'peek';
    return 'none';
}

// 統率者をどこからでも統率者領域に戻す（統率者税は変えない）
function returnCommanderToZone() {
    if (!masterCommander) return;
    const onBattlefield = (battlefield || []).filter(c => c && c.isCommander);
    const notCommander = (c) => !(c && c.isCommander);
    battlefield = (battlefield || []).filter(notCommander);
    onBattlefield.forEach(c => clearAttachmentsOnTargetLeave(c.uid));
    hand = (hand || []).filter(notCommander);
    graveyard = (graveyard || []).filter(notCommander);
    exile = (exile || []).filter(notCommander);
    library = (library || []).filter(notCommander);
    topPeekCards = (topPeekCards || []).filter(notCommander);
    commanderInZone = true;
    renderPlayBoard();
    showToast('統率者を統率者領域に戻しました');
}

function toggleTapByUid(uid) {
    const card = (battlefield || []).find(c => c && String(c.uid) === String(uid));
    if (card) { card.tapped = !card.tapped; renderPlayBoard(); }
}

// 山になっているカードをまとめてタップ／アンタップする
function setTappedByUids(uids, tapped) {
    const targets = new Set((uids || []).map(String));
    let changed = 0;
    (battlefield || []).forEach(c => {
        if (c && targets.has(String(c.uid)) && !!c.tapped !== tapped) { c.tapped = tapped; changed++; }
    });
    if (changed === 0) return;
    renderPlayBoard();
    showToast(changed + '枚をまとめて' + (tapped ? 'タップ' : 'アンタップ') + 'しました');
}

function flipBattlefieldCardByUid(uid) {
    const card = (battlefield || []).find(c => c && String(c.uid) === String(uid));
    if (!card || !card.backFace) return;
    card.isFlipped = !card.isFlipped;
    renderPlayBoard();
    const disp = getDisplayCardFace(card);
    showToast('「' + disp.name + '」に裏返しました');
}

// 手札の両面カードを裏返す（どちらの面で出すかを、出す前に選べるように）
function flipHandCardByUid(uid) {
    const card = (hand || []).find(c => c && String(c.uid) === String(uid));
    if (!card || !card.backFace) return;
    card.isFlipped = !card.isFlipped;
    renderPlayBoard();
    const disp = getDisplayCardFace(card);
    showToast('「' + disp.name + '」に裏返しました');
}

function castSpellFromHand(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = hand.splice(idx, 1)[0];
        if (card) {
            const safeC = createSafeCardObject(card);
            safeC.isFlipped = false;
            // 統率者は墓地へ置かず、統率者領域に戻す
            if (safeC.isCommander) commanderInZone = true;
            else graveyard.push(safeC);
        }
        renderPlayBoard();
    }
}

// 手札から墓地に置く（統率者も墓地に置ける）
function discardFromHand(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx === -1) return;
    const card = hand.splice(idx, 1)[0];
    if (card) {
        const safeC = createSafeCardObject(card);
        safeC.isFlipped = false;
        graveyard.push(safeC);
    }
    renderPlayBoard();
}

function exileFromHand(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx === -1) return;
    const card = hand.splice(idx, 1)[0];
    if (card) {
        const safeC = createSafeCardObject(card);
        safeC.isFlipped = false;
        exile.push(safeC);
    }
    renderPlayBoard();
}

function exileFromBattlefield(uid) {
    const idx = (battlefield || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx === -1) return;
    const card = battlefield.splice(idx, 1)[0];
    clearAttachmentsOnTargetLeave(uid);
    if (card) {
        const safeC = createSafeCardObject(card);
        safeC.tapped = false;
        safeC.isFlipped = false;
        safeC.counters = 0;
        safeC.attachedToUid = null;
        // トークンは戦場を離れると消える
        if (!safeC.isToken) exile.push(safeC);
    }
    renderPlayBoard();
}

function returnToLibraryTopFromHand(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = hand.splice(idx, 1)[0];
        if (card) {
            const safeC = createSafeCardObject(card);
            safeC.tapped = false;
            safeC.isFlipped = false;
            safeC.counters = 0;
            safeC.attachedToUid = null;
            library.push(safeC);
            showToast("「" + safeC.name + "」を山札の一番上に戻しました");
        }
        renderPlayBoard();
    }
}

function returnToLibraryBottomFromHand(uid) {
    const idx = (hand || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = hand.splice(idx, 1)[0];
        if (card) {
            const safeC = createSafeCardObject(card);
            safeC.tapped = false;
            safeC.isFlipped = false;
            safeC.counters = 0;
            safeC.attachedToUid = null;
            library.unshift(safeC);
            showToast("「" + safeC.name + "」を山札の一番下に送りました");
        }
        renderPlayBoard();
    }
}

// 統率者は、ふつうは統率者領域に戻す。commanderToGraveyard を渡したときだけ墓地に置く
function destroyFromBattlefield(uid, commanderToGraveyard) {
    const idx = (battlefield || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = battlefield.splice(idx, 1)[0];
        clearAttachmentsOnTargetLeave(uid);
        if (card) {
            let safeC = createSafeCardObject(card);
            safeC.counters = 0;
            safeC.attachedToUid = null;
            safeC.isFlipped = false;
            if (safeC.isCommander && !commanderToGraveyard) { 
                commanderInZone = true; 
            } else if (!safeC.isToken) { 
                safeC.tapped = false;
                graveyard.push(safeC); 
            }
        }
        renderPlayBoard();
    }
}

function returnToHandFromBattlefield(uid) {
    const idx = (battlefield || []).findIndex(c => c && String(c.uid) === String(uid));
    if (idx !== -1) {
        const card = battlefield.splice(idx, 1)[0];
        clearAttachmentsOnTargetLeave(uid);
        if (card) {
            let safeC = createSafeCardObject(card);
            safeC.tapped = false;
            safeC.isFlipped = false;
            safeC.counters = 0;
            safeC.attachedToUid = null;
            // 統率者も手札に戻せる（バウンスされたとき）。手札から出し直すときは統率者税がかからない
            if (!safeC.isToken) hand.push(safeC);
        }
        renderPlayBoard();
    }
}

function handleDragStart(e, uid) {
    draggedCardUid = String(uid);
    const rect = e.currentTarget.getBoundingClientRect();
    dragCenterOffset = { x: rect.left + rect.width / 2 - e.clientX, y: rect.top + rect.height / 2 - e.clientY };
    e.dataTransfer.setData('text/plain', String(uid));
    setTimeout(() => {
        e.target.classList.add('dragging');
        document.body.classList.add('is-dragging');
    }, 0);
}

function handleDragEnd(e) {
    e.target.classList.remove('dragging');
    finishDrag();
}

// ドラッグ中の表示と状態を片付ける。ドロップで盤面を描き直すと、ブラウザによっては dragend が
// 発火しないことがあるので、ドロップ側からも呼ぶ。
function finishDrag() {
    clearDropHighlight();
    setTimeout(() => document.body.classList.remove('is-dragging'), 0);
    draggedCardUid = null;
}

// ドラッグ中のカードを、いまある場所（手札・戦場・墓地・追放領域）から取り出す。
// leavingBattlefield が true のときは戦場を離れるので、付いていた装着を外す
function takeDraggedCard(leavingBattlefield) {
    const pull = (list) => {
        const idx = (list || []).findIndex(c => c && String(c.uid) === draggedCardUid);
        return idx === -1 ? null : list.splice(idx, 1)[0];
    };
    let card = pull(hand) || pull(graveyard) || pull(exile);
    if (card) { card.tapped = false; return card; }
    card = pull(battlefield);
    if (card && leavingBattlefield) clearAttachmentsOnTargetLeave(draggedCardUid);
    return card;
}

function dropOnCard(e, targetUid, isLandRow) {
    e.preventDefault();
    e.stopPropagation();
    setTimeout(finishDrag, 0);
    if (!draggedCardUid || draggedCardUid === String(targetUid)) return;
    // 統率者領域からのドラッグは、唱えたものとして戦場に出す
    if (draggedCardUid === 'cmd') { if (commanderInZone) castCommander(); return; }

    const card = takeDraggedCard(false);

    if (card) {
        let safeC = createSafeCardObject(card);
        safeC.isLand = isLandRow;
        let targetIdx = (battlefield || []).findIndex(c => c && String(c.uid) === String(targetUid));
        if (targetIdx !== -1) { battlefield.splice(targetIdx, 0, safeC); }
        else { battlefield.push(safeC); }
        renderPlayBoard();
    }
}

function dropToBattlefieldRow(e, isLandRow) {
    e.preventDefault();
    setTimeout(finishDrag, 0);
    if (!draggedCardUid) return;
    if (draggedCardUid === 'cmd') { if (commanderInZone) castCommander(); return; }

    const card = takeDraggedCard(false);

    if (card) { 
        let safeC = createSafeCardObject(card);
        safeC.isLand = isLandRow; 
        battlefield.push(safeC); 
        renderPlayBoard(); 
    }
}

function dropToZone(e, targetZone) {
    e.preventDefault();
    setTimeout(finishDrag, 0);
    if (!draggedCardUid) return;

    const card = takeDraggedCard(true);

    if (card) {
        let safeC = createSafeCardObject(card);
        safeC.counters = 0;
        safeC.attachedToUid = null;
        safeC.isFlipped = false;
        if (targetZone === 'hand') { 
            safeC.tapped = false; 
            if (!safeC.isToken) {
                hand.push(safeC); 
            }
        }
        else if (targetZone === 'graveyard' || targetZone === 'exile') {
            // 統率者も墓地・追放領域に置ける（領域へ戻したいときは、統率者領域の「領域に戻す」を使う）
            safeC.tapped = false;
            if (!safeC.isToken) {
                (targetZone === 'exile' ? exile : graveyard).push(safeC);
            }
        }
    }
    renderPlayBoard();
}
