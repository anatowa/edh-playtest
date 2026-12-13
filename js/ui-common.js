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

function isAnyModalOpen() {
    return ['dialogModal', 'imageModal', 'manaSimInfoModal', 'handSimModal', 'openingHandModal', 'imageAssignModal', 'attachModal', 'tokenModal', 'swapModal', 'tagModal', 'peekModal', 'searchModal', 'zoneModal', 'deckLibraryModal'].some(isModalOpen);
}

// Esc では一番手前に出ているものだけを閉じる
function closeTopmostModal() {
    if (isModalOpen('dialogModal')) { closeDialog(null); return; }
    if (isModalOpen('imageModal')) { closeModal(); return; }
    if (isModalOpen('manaSimInfoModal')) { closeManaSimInfo(); return; }
    if (isModalOpen('handSimModal')) { closeHandSimulation(); return; }
    if (isModalOpen('openingHandModal')) { closeOpeningHand(); return; }
    if (isModalOpen('imageAssignModal')) { closeImageAssignModal(); return; }
    if (isModalOpen('attachModal')) { closeAttachModal(); return; }
    if (isModalOpen('tokenModal')) { closeTokenModal(); return; }
    if (isModalOpen('swapModal')) { closeSwapModal(); return; }
    if (isModalOpen('tagModal')) { closeTagModal(); return; }
    if (isModalOpen('peekModal')) { closePeekModal(); return; }
    if (isModalOpen('searchModal')) { closeSearchModal(); return; }
    if (isModalOpen('zoneModal')) { closeZoneModal(); return; }
    if (isModalOpen('deckLibraryModal')) { closeDeckLibrary(); return; }
}

// 一人回し画面でカードにカーソルを置くと拡大プレビューを出す
function initHoverPreview() {
    const box = document.getElementById('hoverPreview');
    if (!box) return;
    const previewImg = box.querySelector('img');
    let timer = null;

    const hide = () => {
        clearTimeout(timer);
        box.classList.remove('show');
    };

    document.addEventListener('mouseover', (e) => {
        const t = e.target;
        if (!(t instanceof HTMLImageElement) || !t.closest('#viewPlay .card-visual')) return;
        // 手札はカーソルを置くとカード自体が大きくせり上がるので、プレビューは出さない
        if (t.closest('.hand-zone')) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!t.isConnected || draggedCardUid || isAnyModalOpen()) return;
            previewImg.src = t.src;
            const r = t.getBoundingClientRect();
            const w = 300, h = 418, gap = 16;
            let left = r.right + gap;
            let top = r.top + r.height / 2 - h / 2;
            if (left + w > window.innerWidth - 8) {
                left = r.left - gap - w;
            }
            left = Math.min(Math.max(8, left), window.innerWidth - w - 8);
            top = Math.min(Math.max(8, top), window.innerHeight - h - 8);
            box.style.left = left + 'px';
            box.style.top = top + 'px';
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

// 指定した要素の横に、カード画像の拡大プレビューを出す（デッキ一覧のリスト表示で使う）
function showHoverPreviewFor(el, imageUrl) {
    const box = document.getElementById('hoverPreview');
    if (!box || !el || !imageUrl || isAnyModalOpen()) return;
    box.querySelector('img').src = imageUrl;
    const r = el.getBoundingClientRect();
    const w = 300, h = 418, gap = 12;
    let left = r.right + gap;
    if (left + w > window.innerWidth - 8) left = r.left - gap - w;
    left = Math.min(Math.max(8, left), window.innerWidth - w - 8);
    const top = Math.min(Math.max(8, r.top + r.height / 2 - h / 2), window.innerHeight - h - 8);
    box.style.left = left + 'px';
    box.style.top = top + 'px';
    box.classList.add('show');
}

function hideHoverPreview() {
    const box = document.getElementById('hoverPreview');
    if (box) box.classList.remove('show');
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
