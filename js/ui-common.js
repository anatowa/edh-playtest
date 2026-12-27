// 画面共通の部品。
// 確認・入力ダイアログ、モーダルの開閉判定、トースト、カードのホバープレビュー、タブ切り替え。

// =========================================================================
// 共通ダイアログ（alert / confirm / prompt の代替）
// =========================================================================
let dialogResolver = null;
let dialogHasInput = false;

function openDialog(opts) {
    const modal = document.getElementById('dialogModal');
    if (!modal) return Promise.resolve(null);
    if (dialogResolver) closeDialog(null);

    document.getElementById('dialogTitle').innerText = opts.title || '';
    document.getElementById('dialogMessage').innerText = opts.message || '';
    const input = document.getElementById('dialogInput');
    const okBtn = document.getElementById('dialogOkBtn');
    dialogHasInput = opts.input === true;
    input.style.display = dialogHasInput ? 'block' : 'none';
    input.type = opts.inputType === 'password' ? 'password' : 'text'; // 合言葉の入力は伏せ字にする
    input.value = opts.defaultValue !== undefined ? String(opts.defaultValue) : '';
    okBtn.innerText = opts.okLabel || 'OK';
    document.getElementById('dialogCancelBtn').innerText = opts.cancelLabel || 'キャンセル';
    okBtn.classList.toggle('danger', opts.danger === true);

    modal.classList.add('show');
    if (dialogHasInput) { input.focus(); input.select(); }
    else { okBtn.focus(); }

    return new Promise(resolve => { dialogResolver = resolve; });
}

function closeDialog(accepted) {
    const modal = document.getElementById('dialogModal');
    if (modal) modal.classList.remove('show');
    const resolve = dialogResolver;
    dialogResolver = null;
    if (!resolve) return;
    // 入力なしのダイアログ: 左のボタン（キャンセル）は false、Esc や枠外クリックで閉じたら null
    if (!accepted) { resolve(dialogHasInput || accepted !== false ? null : false); return; }
    resolve(dialogHasInput ? document.getElementById('dialogInput').value : true);
}

function uiConfirm(title, message, okLabel, danger) {
    return openDialog({ title: title, message: message, okLabel: okLabel, danger: danger === true });
}

function uiPrompt(title, message, defaultValue) {
    return openDialog({ title: title, message: message, input: true, defaultValue: defaultValue });
}

function isModalOpen(id) {
    const el = document.getElementById(id);
    if (!el) return false;
    return el.classList.contains('show') || (id === 'imageAssignModal' && el.style.display === 'flex');
}

// 固有色のマナ記号を並べた HTML。colors が null（統率者のカード情報が未取得）なら空、無色なら {C} を出す
function colorIdentityIconsHtml(colors) {
    if (colors === null || colors === undefined) return '';
    return (colors.length ? colors : ['C']).map(c => '<i class="ms ms-' + String(c).toLowerCase() + ' ms-cost"></i>').join('');
}

// モーダルと、その閉じ方。手前に出るものから順に並べる（Esc では一番手前だけを閉じる）
const MODAL_CLOSERS = [
    ['dialogModal', () => closeDialog(null)],
    ['imageModal', () => closeModal()],
    ['manaSimInfoModal', () => closeManaSimInfo()],
    ['openingHandModal', () => closeOpeningHand()],
    ['imageAssignModal', () => closeImageAssignModal()],
    ['attachModal', () => closeAttachModal()],
    ['tokenModal', () => closeTokenModal()],
    ['swapModal', () => closeSwapModal()],
    ['candidateSuggestModal', () => closeCandidateSuggest()],
    ['roleSearchModal', () => closeRoleSearch()],
    ['deckTokensModal', () => closeDeckTokens()],
    ['deckTutorsModal', () => closeDeckTutors()],
    ['tagModal', () => closeTagModal()],
    ['peekModal', () => closePeekModal()],
    ['searchModal', () => closeSearchModal()],
    ['zoneModal', () => closeZoneModal()],
    ['deckCompareModal', () => closeDeckCompare()],
    ['deckVersionModal', () => closeDeckVersions()],
    ['deckLibraryModal', () => closeDeckLibrary()]
];

function isAnyModalOpen() {
    return MODAL_CLOSERS.some(entry => isModalOpen(entry[0]));
}

function closeTopmostModal() {
    const open = MODAL_CLOSERS.find(entry => isModalOpen(entry[0]));
    if (open) open[1]();
}

// 拡大プレビューの大きさと位置を決める。large のときは、クリックで開く拡大表示と同じくらいの大きさにする。
// rect はカーソルを置いた要素の位置。右に置けなければ左に、どちらにも収まらなければ広いほうに寄せる
function computeHoverPreviewBox(rect, viewW, viewH, large) {
    const ratio = 300 / 418, gap = 16, margin = 8;
    let h = large ? Math.min(viewH * 0.82, 936) : 418;
    h = Math.min(h, viewH - margin * 2, (viewW - margin * 2) / ratio);
    const w = h * ratio;
    let left = rect.right + gap;
    if (left + w > viewW - margin) {
        const roomRight = viewW - rect.right, roomLeft = rect.left;
        left = (rect.left - gap - w >= margin || roomLeft > roomRight) ? rect.left - gap - w : left;
    }
    left = Math.min(Math.max(margin, left), viewW - w - margin);
    const top = Math.min(Math.max(margin, rect.top + rect.height / 2 - h / 2), viewH - h - margin);
    return { left, top, width: w, height: h };
}

// 拡大プレビューの横に並べる小さい絵（裏面やトークン）の位置。count 枚を縦に並べ、高さの合計はプレビューを超えない。
// プレビューの外側に置けなければ、カーソルを置いた要素をはさんだ反対側。どちらにも置けなければ null
function computeHoverExtrasBox(pos, rect, viewW, count) {
    if (!(count > 0)) return null;
    const ratio = 300 / 418, gap = 8, margin = 8;
    const itemHeight = Math.min(pos.height * 0.55, (pos.height - gap * (count - 1)) / count);
    const w = itemHeight * ratio;
    const fits = (x) => x >= margin && x + w <= viewW - margin;
    const onRight = pos.left >= rect.left;
    let left = onRight ? pos.left + pos.width + gap : pos.left - gap - w;
    if (!fits(left)) left = onRight ? rect.left - 16 - w : rect.right + 16;
    if (!fits(left)) return null;
    return { left, top: pos.top, width: w, itemHeight };
}

function placeHoverPreview(box, pos) {
    box.style.left = pos.left + 'px';
    box.style.top = pos.top + 'px';
    box.style.width = pos.width + 'px';
    box.style.height = pos.height + 'px';
}

// 一人回し画面でカードにカーソルを置くと拡大プレビューを出す
function initHoverPreview() {
    const box = document.getElementById('hoverPreview');
    if (!box) return;
    const previewImg = box.querySelector('img');
    let timer = null;

    const hide = () => {
        clearTimeout(timer);
        hideHoverPreview();
    };

    document.addEventListener('mouseover', (e) => {
        const t = e.target;
        if (!(t instanceof HTMLImageElement) || !t.closest('#viewPlay .card-visual')) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!t.isConnected || draggedCardUid || isAnyModalOpen()) return;
            const url = t.src;
            previewImg.src = url;
            previewImg.dataset.shown = url;
            // 大きく出すとぼやけるので、高解像度版が読み込めたら差し替える（拡大表示と同じやり方）
            const large = largeImageUrlOf(url);
            if (large) {
                const loader = new Image();
                loader.onload = () => { if (previewImg.dataset.shown === url && box.classList.contains('show')) previewImg.src = large; };
                loader.src = large;
            }
            placeHoverPreview(box, computeHoverPreviewBox(t.getBoundingClientRect(), window.innerWidth, window.innerHeight, true));
            box.classList.add('show');
        }, 450);
    });
    document.addEventListener('mouseout', (e) => {
        if (e.target instanceof HTMLImageElement) hide();
    });
    document.addEventListener('mousedown', hide, true);
    document.addEventListener('dragstart', hide, true);
    document.addEventListener('scroll', hide, true);
}

// 指定した要素の横に、カード画像の拡大プレビューを出す（デッキ一覧のリストの行と、重ねた列のカードで使う）。
// opts.large: 一人回しと同じ大きさで出す。opts.extras: 横に小さく並べる絵の URL（裏面やトークン）
function showHoverPreviewFor(el, imageUrl, opts) {
    const box = document.getElementById('hoverPreview');
    if (!box || !el || !imageUrl || isAnyModalOpen()) return;
    const large = !!(opts && opts.large);
    const img = box.querySelector('img');
    img.src = imageUrl;
    img.dataset.shown = imageUrl;
    // 大きく出すとぼやけるので、高解像度版が読み込めたら差し替える
    const big = large ? largeImageUrlOf(imageUrl) : '';
    if (big) {
        const loader = new Image();
        loader.onload = () => { if (img.dataset.shown === imageUrl && box.classList.contains('show')) img.src = big; };
        loader.src = big;
    }
    const rect = el.getBoundingClientRect();
    const pos = computeHoverPreviewBox(rect, window.innerWidth, window.innerHeight, large);
    placeHoverPreview(box, pos);
    box.classList.add('show');

    const side = document.getElementById('hoverPreviewExtras');
    if (!side) return;
    const extras = (opts && opts.extras) || [];
    const sidePos = computeHoverExtrasBox(pos, rect, window.innerWidth, extras.length);
    side.classList.toggle('show', !!sidePos);
    if (!sidePos) return;
    side.innerHTML = extras.map(url => '<img src="' + escapeHtml(url) + '" alt="" style="height:' + sidePos.itemHeight + 'px;">').join('');
    side.style.left = sidePos.left + 'px';
    side.style.top = sidePos.top + 'px';
    side.style.width = sidePos.width + 'px';
}

function hideHoverPreview() {
    const box = document.getElementById('hoverPreview');
    if (box) box.classList.remove('show');
    const side = document.getElementById('hoverPreviewExtras');
    if (side) side.classList.remove('show');
}

let toastTimer = null;
function showToast(message, type) {
    const toast = document.getElementById('toastMessage');
    if (!toast) return;
    toast.innerText = message;
    toast.classList.toggle('warn', type === 'warn');
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.classList.remove('show'); }, type === 'warn' ? 3200 : 2200);
}

// tabName: 'builder' | 'play' | 'price'
function switchTab(tabName) {
    const tabs = { builder: 'Builder', play: 'Play', price: 'Price' };
    const name = tabs[tabName] ? tabName : 'play';
    Object.keys(tabs).forEach(key => {
        const btn = document.getElementById('tab' + tabs[key]);
        const view = document.getElementById('view' + tabs[key]);
        if (btn) btn.classList.toggle('active', key === name);
        if (view) view.classList.toggle('active', key === name);
    });

    // 選んでいるデッキの持っていないカードを、カードリストに入れておく
    if (name === 'price') autoFillPriceCardsFromDeck();

    if (name === 'play') {
        const validCards = (masterDeck || []).filter(c => c && typeof c === 'object');
        const emptyState = document.getElementById('playEmptyState');
        if (emptyState) emptyState.style.display = (masterCommander || validCards.length > 0) ? 'none' : 'flex';
        if ((masterCommander || validCards.length > 0) && library.length === 0 && hand.length === 0 && battlefield.length === 0) {
            startNewGame();
        }
        // 別のタブを表示している間は手札の幅が測れないので、表示したときに並べ直す
        layoutHandFan();
        fitBattlefieldRows();
    }
}
