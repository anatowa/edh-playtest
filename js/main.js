// 起動処理。ページの読み込み完了時に、保存データの復元とイベントの登録を行う。
// すべてのファイルの最後に読み込む。

window.addEventListener('DOMContentLoaded', () => {
    initDecksStorage();
    applySidebarCollapsed(loadSidebarCollapsed());

    const tabBuilder = document.getElementById('tabBuilder');
    const tabPlay = document.getElementById('tabPlay');
    const tabPrice = document.getElementById('tabPrice');
    if (tabBuilder) tabBuilder.addEventListener('click', () => switchTab('builder'));
    if (tabPlay) tabPlay.addEventListener('click', () => switchTab('play'));
    if (tabPrice) tabPrice.addEventListener('click', () => switchTab('price'));

    const loadDeckBtn = document.getElementById('loadDeckBtn');
    if (loadDeckBtn) loadDeckBtn.addEventListener('click', loadDeckData);

    const searchCardBtn = document.getElementById('searchCardBtn');
    if (searchCardBtn) searchCardBtn.addEventListener('click', searchCards);

    const cardSearchInput = document.getElementById('cardSearchInput');
    if (cardSearchInput) {
        cardSearchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') searchCards();
        });
    }

    initCardSearchMode();
    initCardViewer();
    window.addEventListener('resize', positionOpeningHandRedrawButton);
    const manaSimInfoModal = document.getElementById('manaSimInfoModal');
    if (manaSimInfoModal) {
        manaSimInfoModal.addEventListener('click', (e) => {
            if (e.target === manaSimInfoModal) closeManaSimInfo();
        });
    }
    const openingHandModal = document.getElementById('openingHandModal');
    if (openingHandModal) {
        openingHandModal.addEventListener('click', (e) => {
            if (e.target === openingHandModal) closeOpeningHand();
        });
    }

    const swapModal = document.getElementById('swapModal');
    if (swapModal) {
        swapModal.addEventListener('click', (e) => {
            if (e.target === swapModal) closeSwapModal();
        });
    }

    const imageAssignModal = document.getElementById('imageAssignModal');
    if (imageAssignModal) {
        imageAssignModal.addEventListener('click', (e) => {
            if (e.target === imageAssignModal) closeImageAssignModal();
        });
    }

    const tokenModal = document.getElementById('tokenModal');
    if (tokenModal) {
        tokenModal.addEventListener('click', (e) => {
            if (e.target === tokenModal) closeTokenModal();
        });
    }

    const peekModal = document.getElementById('peekModal');
    if (peekModal) {
        peekModal.addEventListener('click', (e) => {
            if (e.target === peekModal) closePeekModal();
        });
    }

    const attachModal = document.getElementById('attachModal');
    if (attachModal) {
        attachModal.addEventListener('click', (e) => {
            if (e.target === attachModal) closeAttachModal();
        });
    }

    document.addEventListener('click', closeDeckMenuOnOutsideClick);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            // 日本語入力の変換を取り消す Esc では閉じない
            if (e.isComposing || e.keyCode === 229) return;
            // 「その他」のメニューが開いていれば、先にそれを閉じる
            if (isDeckMenuOpen() && !isAnyModalOpen()) {
                closeDeckMenu();
                const menuBtn = document.getElementById('deckMenuBtn');
                if (menuBtn) menuBtn.focus();
                return;
            }
            closeTopmostModal();
            return;
        }
        if (handleViewerKey(e)) return;
        // 初手7枚の画面では R で引き直す
        if (isModalOpen('openingHandModal') && !isModalOpen('imageModal') && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
            e.preventDefault();
            redrawOpeningHand();
            return;
        }
        handlePlayShortcut(e);
    });

    const dialogModal = document.getElementById('dialogModal');
    if (dialogModal) {
        dialogModal.addEventListener('click', (e) => {
            if (e.target === dialogModal) closeDialog(null);
        });
        document.getElementById('dialogOkBtn').addEventListener('click', () => closeDialog(true));
        document.getElementById('dialogCancelBtn').addEventListener('click', () => closeDialog(false));
        document.getElementById('dialogInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); closeDialog(true); }
        });
    }

    const zoneModal = document.getElementById('zoneModal');
    if (zoneModal) {
        zoneModal.addEventListener('click', (e) => {
            if (e.target === zoneModal) closeZoneModal();
        });
    }

    const searchModal = document.getElementById('searchModal');
    if (searchModal) {
        searchModal.addEventListener('click', (e) => {
            if (e.target === searchModal) closeSearchModal();
        });
    }

    const tagModal = document.getElementById('tagModal');
    if (tagModal) {
        tagModal.addEventListener('click', (e) => {
            if (e.target === tagModal) closeTagModal();
        });
    }

    // 入力内容は少し待ってから自動保存する
    let autosaveTimer = null;
    ['deckInput', 'candidateInput'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', () => {
            clearTimeout(autosaveTimer);
            autosaveTimer = setTimeout(saveDecksToStorage, 600);
        });
    });

    // 別のタブがカード情報のキャッシュを書き換えたら、覚えている内容を捨てて読み直す
    window.addEventListener('storage', (e) => {
        if (e.key === null || e.key === CARD_CACHE_KEY) dropCardCacheMemo();
    });

    initHoverPreview();
    initPriceSearch();

    setupPlayDragAndDrop();
    // 手札の扇形は幅から計算しているので、ウィンドウの大きさが変わったら並べ直す
    window.addEventListener('resize', layoutHandFan);
    window.addEventListener('resize', fitBattlefieldRows);
    // キー操作の一覧は、外側をクリックしたら閉じる
    document.addEventListener('click', handleShortcutHelpOutsideClick);

    // 保存済みのデッキをそのまま表示する
    const initialList = (document.getElementById('deckInput') || {}).value || '';
    const showOwnDeck = () => { if (initialList.trim()) loadDeckData({ silent: true }); };

    // 共有 URL（#deck=...）で開かれたら、自分のデッキの代わりに共有デッキを見るだけの表示で開く
    if (readDeckShareCode(location.hash)) {
        openSharedDeckFromUrl().then(opened => { if (!opened) showOwnDeck(); });
    } else {
        showOwnDeck();
    }
    // 開いたままのタブで共有 URL を貼られた・外されたときは、読み込み直して表示を切り替える
    window.addEventListener('hashchange', () => {
        if (!sharedDeckViewActive && !readDeckShareCode(location.hash)) return;
        // 自動保存の待ち時間中に読み込み直すと、直前の入力が消えるので先に保存する
        if (!sharedDeckViewActive) saveDecksToStorage();
        location.reload();
    });
});
