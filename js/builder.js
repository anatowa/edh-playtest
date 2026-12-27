// デッキ構築画面。
// デッキリストの読み込み、カード一覧の表示、絞り込み、役割タグの編集、候補カードとの入れ替え。

// 入れ替えの小窓。外すカードを選ぶと、入れ替えた後の変化を先に見せ、「入れ替える」で実行する
let swapPreviewTarget = null;
let swapPreviewSeq = 0;

function openSwapModal(candidateName) {
    currentCandidateToSwap = candidateName;
    swapPreviewTarget = null;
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

    const title = document.getElementById('swapModalTitle');
    if (title) title.innerText = '🔄 「' + candidateName + '」と入れ替えるカード';
    const container = document.getElementById('swapCardListContainer');
    if (!container) return;
    container.innerHTML = '';
    renderSwapPreview();

    if (mainCardNames.length === 0) {
        container.innerHTML = '<span class="status-text">メインデッキにカードがありません。</span>';
    } else {
        // 候補カードと同じ枠（シナジー枠を除く）のカードを先に並べる。入れ替える相手になりやすいため
        const candidate = (candidateDeck || []).find(c => c.name === candidateName);
        const keyRoles = candidate && Array.isArray(candidate.roles) ? candidate.roles.filter(r => r !== 'synergy') : [];
        const cardOf = (name) => (masterDeck || []).find(c => c.name === name) || null;
        const sharesRole = (name) => { const c = cardOf(name); return !!c && Array.isArray(c.roles) && c.roles.some(r => keyRoles.includes(r)); };
        const groups = [['同じ枠のカード', mainCardNames.filter(sharesRole)], [keyRoles.length ? 'そのほかのカード' : '', mainCardNames.filter(n => !sharesRole(n))]];
        // おすすめは計算に少し時間がかかることがある（5色デッキなど）ので、一覧を出してから足す
        const suggestBox = document.createElement('div');
        suggestBox.id = 'swapSuggest';
        suggestBox.className = 'swap-suggest';
        suggestBox.innerHTML = '<div class="swap-group">⭐ おすすめ</div><div class="swap-suggest-empty">計算中…</div>';
        container.appendChild(suggestBox);
        const seq = ++swapSuggestSeq;
        setTimeout(() => { if (seq === swapSuggestSeq) renderSwapSuggestions(candidateName); }, 30);
        groups.forEach(([label, names]) => {
            if (names.length === 0) return;
            if (label) {
                const head = document.createElement('div');
                head.className = 'swap-group';
                head.innerText = label + '（' + names.length + '）';
                container.appendChild(head);
            }
            names.forEach(name => {
                const card = cardOf(name);
                const roles = card && Array.isArray(card.roles) ? card.roles.filter(r => roleMeta[r]) : [];
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'list-btn swap-item';
                btn.dataset.name = name;
                btn.innerHTML = '<b>' + escapeHtml(name) + '</b><span class="swap-roles" title="' + escapeHtml(roles.map(r => archetypeConfig[r] ? archetypeConfig[r].label : r).join('・')) + '">' +
                    roles.map(r => roleMeta[r].icon).join('') + '</span>';
                btn.addEventListener('click', () => selectSwapTarget(name));
                btn.addEventListener('dblclick', () => executeSwap(name));
                container.appendChild(btn);
            });
        });
    }

    const modal = document.getElementById('swapModal');
    if (modal) modal.classList.add('show');
}

// 入れ替え相手のおすすめ（数値が良くなる順に上位だけ）。押すと下の一覧と同じく、入れ替えた後の変化を出す
const SWAP_SUGGEST_COUNT = 5;
let swapSuggestSeq = 0;
function renderSwapSuggestions(candidateName) {
    const box = document.getElementById('swapSuggest');
    if (!box) return;
    // 小窓を開いたあとにカード情報が届くことがあるので、計算するときに候補カードを探し直す
    const candidate = (candidateDeck || []).find(c => c.name === candidateName);
    const head = '<div class="swap-group" title="枠の推奨範囲・キープの条件を満たす初手の確率・平均マナ総量・ブラケットの目安から点数を付けています">⭐ おすすめ（数値が良くなる順）</div>';
    if (!candidate || !hasCardData(candidate)) {
        box.innerHTML = head + '<div class="swap-suggest-empty">候補カードの情報が無いため、おすすめを計算できません</div>';
        return;
    }
    const issue = candidateRuleIssueText(candidate);
    if (issue) {
        box.innerHTML = head + '<div class="swap-suggest-empty">このカードは入れると「' + escapeHtml(issue) + '」になるため、おすすめを出しません</div>';
        return;
    }
    const ranked = rankSwapTargets(masterCommander, masterDeck, candidate, { keepConditions: getKeepConditions(), gameChangerList: getGameChangerList() })
        .filter(r => r.score > 0.01).slice(0, SWAP_SUGGEST_COUNT);
    if (ranked.length === 0) {
        box.innerHTML = head + '<div class="swap-suggest-empty">数値が良くなる入れ替えは見つかりませんでした。下の一覧から選んでください</div>';
        return;
    }
    box.innerHTML = head;
    ranked.forEach((r, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'list-btn swap-item swap-suggest-item' + (r.name === swapPreviewTarget ? ' active' : '');
        btn.dataset.name = r.name;
        btn.innerHTML = '<span class="swap-rank">' + (i + 1) + '</span><b>' + escapeHtml(r.name) + '</b><span class="swap-chips">' +
            r.changes.map(c => '<i class="' + (c.good === true ? 'good' : (c.good === false ? 'bad' : '')) + '">' + escapeHtml(c.label) + ' ' +
                COMPARE_ROW_TEXT[c.format](c.before) + '→' + COMPARE_ROW_TEXT[c.format](c.after) + '</i>').join('') + '</span>';
        btn.addEventListener('click', () => selectSwapTarget(r.name));
        btn.addEventListener('dblclick', () => executeSwap(r.name));
        box.appendChild(btn);
    });
}

function selectSwapTarget(name) {
    swapPreviewTarget = name;
    document.querySelectorAll('#swapCardListContainer .swap-item').forEach(btn => btn.classList.toggle('active', btn.dataset.name === name));
    renderSwapPreview();
}

function confirmSwap() {
    if (swapPreviewTarget) executeSwap(swapPreviewTarget);
}

// 入れ替えた後の変化。すぐ計算できるものを先に出し、ターン別の出せるマナは後から足す（計算に少し時間がかかるため）
function renderSwapPreview() {
    const box = document.getElementById('swapPreview');
    if (!box) return;
    const seq = ++swapPreviewSeq;
    const candidateName = currentCandidateToSwap;
    const candidate = (candidateDeck || []).find(c => c.name === candidateName);
    if (!swapPreviewTarget) {
        box.innerHTML = '<div class="swap-preview-empty">外すカードを選ぶと、入れ替えた後の変化がここに出ます（ダブルクリックですぐ入れ替え）</div>';
        return;
    }
    const after = swapDeckCard(masterDeck, swapPreviewTarget, candidate);
    const head = '<div class="swap-preview-head"><span><b>' + escapeHtml(swapPreviewTarget) + '</b> を外して <b>' + escapeHtml(candidateName) + '</b> を入れる</span>' +
        '<button type="button" class="primary-btn swap-confirm" onclick="confirmSwap()">🔄 入れ替える</button></div>';
    if (!after) {
        box.innerHTML = head + '<div class="swap-preview-empty">カードの情報が無いため、変化を計算できません（デッキを適用・分析すると出ます）</div>';
        return;
    }
    const rows = buildSwapPreview(masterCommander, masterDeck, after);
    let html = compareRowsHtml(rows);
    if (!rows.some(r => r.format === 'count')) html = '<tr><th colspan="4" class="swap-same">枠の枚数は変わりません</th></tr>' + html;
    box.innerHTML = head + '<table class="swap-table"><thead><tr><th></th><th>今</th><th></th><th>入れ替え後</th></tr></thead><tbody>' + html +
        '<tr class="swap-sim"><th colspan="4">ターン別の出せるマナを計算中…</th></tr></tbody></table>';

    setTimeout(() => {
        if (seq !== swapPreviewSeq) return;
        const simRow = box.querySelector('.swap-sim');
        if (simRow) simRow.outerHTML = compareSimRowsHtml(getManaSimResult(), getManaSimResultFor(masterCommander, after));
    }, 30);
}

// 前と後を比べる表（入れ替えの小窓と、デッキの版の比較で使う）。行は buildSwapPreview と同じ形
const COMPARE_ROW_TEXT = {
    percent: (v) => percentText(v), decimal: (v) => v.toFixed(2), decimal1: (v) => v.toFixed(1),
    turn: (v) => (v ? v + 'ターン目' : MANA_SIM_TURNS + 'T 以降'), count: (v) => String(v), bracket: (v) => bracketLabelOf(v)
};
function compareRowHtml(label, before, after, format, better, status) {
    const text = COMPARE_ROW_TEXT[format] || COMPARE_ROW_TEXT.count;
    const same = text(before) === text(after);
    // 「届かない」ターン（0）は、いちばん遅いものとして比べる
    const value = (v) => (format === 'turn' && !v ? MANA_SIM_TURNS + 1 : v);
    let cls = '';
    if (status) cls = status;
    else if (!same && better) cls = ((value(after) > value(before)) === (better === 'high')) ? 'better' : 'worse';
    return '<tr><th>' + label + '</th><td>' + text(before) + '</td><td class="arrow">→</td><td class="' + cls + '">' + text(after) + '</td></tr>';
}

function compareRowsHtml(rows) {
    return rows.map(r => compareRowHtml(r.label, r.before, r.after, r.format, r.better, r.status)).join('');
}

// ターン別の出せるマナと、統率者を唱えられるターンの行
function compareSimRowsHtml(simBefore, simAfter) {
    if (simBefore.reason || simAfter.reason) {
        return '<tr><th colspan="4">ターン別の出せるマナ: ' + escapeHtml(simAfter.reason || simBefore.reason) + '</th></tr>';
    }
    let html = [5, 10].map(tn => compareRowHtml(tn + 'ターン目の出せるマナ', simBefore.averages[tn - 1], simAfter.averages[tn - 1], 'decimal1', 'high')).join('');
    if (Array.isArray(simBefore.castBy) && Array.isArray(simAfter.castBy)) {
        html += compareRowHtml('👑 統率者を唱えられる <small>半分以上</small>', commanderCastTurn(simBefore.castBy), commanderCastTurn(simAfter.castBy), 'turn', 'low') +
            compareRowHtml('👑 4ターン目までに唱えられる', simBefore.castBy[3], simAfter.castBy[3], 'percent', 'high');
    }
    return html;
}

function closeSwapModal() {
    swapPreviewSeq++;
    swapSuggestSeq++;
    const modal = document.getElementById('swapModal');
    if (modal) modal.classList.remove('show');
    currentCandidateToSwap = null;
    swapPreviewTarget = null;
}

function executeSwap(targetMainName) {
    if (!currentCandidateToSwap) return;
    let candidateName = currentCandidateToSwap;
    closeSwapModal();

    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!deckInput || !candidateInput) return;

    lastDeckEdit = { deckId: currentDeckId, deck: deckInput.value, candidate: candidateInput.value };
    // メインから外したカードを候補枠へ、候補枠のカードをメインへ、1枚ずつ動かす（1行目は統率者なので対象にしない）
    let mainText = changeDeckListCount(deckInput.value, targetMainName, -1, true).text;
    let candText = changeDeckListCount(candidateInput.value, candidateName, -1, false).text;
    deckInput.value = changeDeckListCount(mainText, candidateName, 1, true).text;
    candidateInput.value = changeDeckListCount(candText, targetMainName, 1, false).text;

    reloadDeckKeepingScroll();
    // 取り消せるようにする（おすすめから1回の操作で入れ替えられるので）
    showDeckUndoBar('「' + targetMainName + '」を外し、「' + candidateName + '」に入れ替えました');
}

// -------------------------------------------------------------------------
// 候補カード全体の入れ替えのおすすめ。候補カードごとに、外すと数値がいちばん良くなるメインのカードを出し、良い順に並べる
// -------------------------------------------------------------------------
let candidateSuggestSeq = 0;
let candidateSuggestRows = [];

function openCandidateSuggest() {
    if (sharedDeckViewActive) return;
    const modal = document.getElementById('candidateSuggestModal');
    if (!modal) return;
    modal.classList.add('show');
    computeCandidateSuggest();
}

function closeCandidateSuggest() {
    candidateSuggestSeq++;
    const modal = document.getElementById('candidateSuggestModal');
    if (modal) modal.classList.remove('show');
}

// 1枚ずつ計算して、そのつど並べ直す（候補が多いと時間がかかり、まとめて計算すると画面が固まるため）
function computeCandidateSuggest() {
    const seq = ++candidateSuggestSeq;
    const seen = new Set();
    const candidates = (candidateDeck || []).filter(c => {
        if (seen.has(c.name)) return false;
        seen.add(c.name);
        return true;
    });
    candidateSuggestRows = [];
    const opts = { keepConditions: getKeepConditions(), gameChangerList: getGameChangerList() };
    const step = (i) => {
        if (seq !== candidateSuggestSeq) return;
        if (i >= candidates.length) { renderCandidateSuggest(candidates.length, candidates.length); return; }
        const c = candidates[i];
        const issue = candidateRuleIssueText(c);
        const best = hasCardData(c) && !issue ? rankSwapTargets(masterCommander, masterDeck, c, opts)[0] : null;
        candidateSuggestRows.push({ candidate: c.name, best: best || null, noData: !hasCardData(c), issue: issue });
        renderCandidateSuggest(i + 1, candidates.length);
        setTimeout(() => step(i + 1), 0);
    };
    renderCandidateSuggest(0, candidates.length);
    setTimeout(() => step(0), 0);
}

function renderCandidateSuggest(done, total) {
    const body = document.getElementById('candidateSuggestBody');
    const sub = document.getElementById('candidateSuggestSub');
    if (!body) return;
    if (sub) sub.innerText = done < total ? '計算中… ' + done + ' / ' + total + '枚' : '候補 ' + total + '枚';
    const good = candidateSuggestRows.filter(r => r.best && r.best.score > 0.01).sort((a, b) => b.best.score - a.best.score);
    const rest = candidateSuggestRows.filter(r => !good.includes(r));
    const chipsHtml = (changes) => '<span class="swap-chips">' + changes.map(c => '<i class="' + (c.good === true ? 'good' : (c.good === false ? 'bad' : '')) + '">' +
        escapeHtml(c.label) + ' ' + COMPARE_ROW_TEXT[c.format](c.before) + '→' + COMPARE_ROW_TEXT[c.format](c.after) + '</i>').join('') + '</span>';
    let html = '';
    if (good.length > 0) {
        html += good.map((r, i) => '<div class="cand-row">' +
            '<span class="swap-rank">' + (i + 1) + '</span>' +
            '<div class="cand-pair"><span class="cand-in">＋ ' + escapeHtml(r.candidate) + '</span><span class="cand-out">− ' + escapeHtml(r.best.name) + '</span></div>' +
            chipsHtml(r.best.changes) +
            '<div class="cand-actions">' +
            '<button type="button" class="secondary-btn" data-act="preview" data-cand="' + escapeHtml(r.candidate) + '" data-out="' + escapeHtml(r.best.name) + '" title="入れ替えの小窓で、出せるマナなども含めた変化を見る">比べる</button>' +
            '<button type="button" class="primary-btn" data-act="swap" data-cand="' + escapeHtml(r.candidate) + '" data-out="' + escapeHtml(r.best.name) + '" title="入れ替える（あとで取り消せます）">入れ替える</button>' +
            '</div></div>').join('');
    } else if (done >= total) {
        html += '<div class="ver-empty">数値が良くなる入れ替えは見つかりませんでした。</div>';
    }
    if (rest.length > 0) {
        html += '<div class="swap-group">おすすめが無い候補</div><div class="cand-rest">' +
            rest.map(r => '<span class="ver-card">' + escapeHtml(r.candidate) + (r.issue ? ' <small class="cand-issue">' + escapeHtml(r.issue) + '</small>' : (r.noData ? ' <small>カード情報なし</small>' : '')) + '</span>').join('') + '</div>';
    }
    if (done < total) html += '<div class="ver-empty">計算中…</div>';
    body.innerHTML = html;
    body.querySelectorAll('button[data-act]').forEach(btn => {
        const cand = btn.getAttribute('data-cand');
        const out = btn.getAttribute('data-out');
        btn.addEventListener('click', () => (btn.getAttribute('data-act') === 'swap' ? swapFromCandidateSuggest(cand, out) : previewFromCandidateSuggest(cand, out)));
    });
}

// 候補カードをメインに入れると決まりごとに合わなくなるなら、その呼び名（固有色外・禁止カード・同名が複数など）。合うなら空文字
function candidateRuleIssueText(candidate) {
    if (!candidate) return '';
    return ruleIssueLabelOf(findDeckRuleIssues(masterCommander, (masterDeck || []).concat([candidate])), candidate.name);
}

function previewFromCandidateSuggest(candidateName, targetName) {
    closeCandidateSuggest();
    openSwapModal(candidateName);
    selectSwapTarget(targetName);
}

function swapFromCandidateSuggest(candidateName, targetName) {
    closeCandidateSuggest();
    currentCandidateToSwap = candidateName;
    executeSwap(targetName);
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
    // 右のリストは、左のカードと同じなので数えない
    return [...document.querySelectorAll('#previewScrollArea .card-wrapper, #previewScrollArea .deck-row')]
        .filter(el => el.dataset.viewerImg && !el.closest('.deck-split-list'))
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

    const deckEntry = decksData[currentDeckId];
    const migrateRoles = !!deckEntry && (deckEntry.rolesRuleVersion || 1) < ROLE_RULE_VERSION;

    const applyCustomToCard = (cardObj, nameKey) => applySavedCardData(cardObj, nameKey, savedCustomData, migrateRoles);

    try {
        const loadCards = (names) => names.map(name => {
            const safeCard = fetchCardData(name);
            applyCustomToCard(safeCard, name);
            return safeCard;
        });
        // 初めて見るカード名はキャッシュに仮登録される。その書き込みは1回にまとめる
        withCardCacheBatch(() => {
            masterCommander = fetchCardData(commanderLine);
            masterCommander.isCommander = true;
            applyCustomToCard(masterCommander, masterCommander.name);
            masterDeck = loadCards(expandedDeck);
            candidateDeck = loadCards(expandedCandidate);
        });

        currentFilterType = 'all';
        currentTagFilter = 'all';
        // 前に適用したリストから大きく変わっていたら、変わる前のリストを版に残す
        noteAppliedDeckList(currentDeckId, rawText, rawCandidateText);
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
        currentCmcFilter !== 'all' || currentColorFilter !== 'all' || currentIssueFilter || currentOwnedFilter !== 'all';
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
    currentViewMode = mode === 'stacksplit' ? 'stacksplit' : 'split';
    renderBuilderPreview();
}

// 右のリストの1行。クリックで拡大、カーソルを置くとカード画像を出す
// count: 同じ名前のカードをまとめた枚数（2 枚以上のときだけ「×枚数」を出す）
function createDeckRowElement(safeCard, issueText, count) {
    const row = document.createElement('div');
    row.className = 'deck-row' + (issueText ? ' rule-issue' : '');
    const costHtml = manaCostSymbols(safeCard.manaCost).map(sym => '<i class="ms ms-' + sym + ' ms-cost"></i>').join('');
    row.innerHTML = (ownedCheckMode ? ownedMarkHtml(safeCard.name) : ownedFlagHtml(safeCard.name)) + '<span class="deck-row-name" title="' + escapeHtml(safeCard.name + (issueText ? '（' + issueText + '）' : '')) + '">' +
        (issueText ? '⚠ ' : '') + escapeHtml(safeCard.name) + '</span>' +
        (count > 1 ? '<span class="deck-row-count">×' + count + '</span>' : '') +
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
    if (ownedCheckMode) attachOwnedMark(row, safeCard.name);
    row.addEventListener('click', () => {
        hideHoverPreview();
        // 所持チェック中は、行のどこを押しても印を切り替える
        if (ownedCheckMode) { toggleCardOwned(safeCard.name); return; }
        const items = collectBuilderViewerItems();
        // 右のリストの行は一覧に入っていないので、左の同じ名前のカードから始める
        let idx = items.findIndex(it => it.el === row);
        if (idx < 0) idx = items.findIndex(it => it.name === safeCard.name && it.el.closest('#mainPreviewGrid'));
        if (idx >= 0) openCardViewer(items, idx);
        else openTagModal(safeCard.uid);
    });
    return row;
}

// 「重ねる」: カードにカーソルを置いたままにすると、横に大きく出す。両面カードの裏面と、出すトークンも並べる。
// トークンは「トークン一覧」を開いて取得済みのときだけ並べる（カーソルを置くたびに Scryfall へ問い合わせないため）
const STACK_HOVER_DELAY_MS = 350;
const STACK_HOVER_EXTRA_MAX = 3;
function attachStackHoverPreview(el, card) {
    const safeCard = createSafeCardObject(card);
    if (!safeCard.imageUrl) return;
    let timer = null;
    el.addEventListener('mouseenter', () => {
        // タッチ操作では、押したときに拡大表示が開くので出さない
        if (!window.matchMedia('(hover: hover)').matches) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
            if (!el.isConnected || !el.matches(':hover')) return;
            const extras = [];
            if (safeCard.backFace && safeCard.backFace.imageUrl) extras.push(safeCard.backFace.imageUrl);
            tokensForCard(getDeckTokenList(), safeCard.name).forEach(t => extras.push(t.imageUrl));
            showHoverPreviewFor(el, safeCard.imageUrl, { large: true, extras: extras.slice(0, STACK_HOVER_EXTRA_MAX) });
        }, STACK_HOVER_DELAY_MS);
    });
    el.addEventListener('mouseleave', () => {
        clearTimeout(timer);
        hideHoverPreview();
    });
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
    currentOwnedFilter = 'all';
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
    updateOwnedBar();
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
        let cType = classifyCardType(card.typeLine);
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
    if (masterCommander) {
        let passType = (currentFilterType === 'all') || (classifyCardType(masterCommander.typeLine) === currentFilterType);
        let passTag = (currentTagFilter === 'all') || (Array.isArray(masterCommander.roles) && masterCommander.roles.includes(currentTagFilter));
        if (passType && passTag) showCommander = masterCommander;
    }

    const deckFilters = { type: currentFilterType, tag: currentTagFilter, name: currentNameFilter, cmc: currentCmcFilter, color: currentColorFilter };
    let displayMainCards = sortDeckCards(filterDeckCards(masterDeck, deckFilters), currentSortMode);
    // 禁止カード・固有色外・同名の重複など
    const ruleIssues = findDeckRuleIssues(masterCommander, masterDeck);
    const issueTextOf = (c) => ruleIssueLabelOf(ruleIssues, c.name);
    const issueCount = masterDeck.concat(masterCommander ? [masterCommander] : []).filter(c => issueTextOf(c)).length;
    if (issueCount === 0) currentIssueFilter = false;
    if (currentIssueFilter) displayMainCards = displayMainCards.filter(c => issueTextOf(c));
    // 所持チェック中の「持ってる／持ってない」の絞り込み
    if (currentOwnedFilter !== 'all') displayMainCards = displayMainCards.filter(c => isCardOwned(c.name) === (currentOwnedFilter === 'owned'));
    const warnEl = document.getElementById('deckRuleWarn');
    if (warnEl) {
        warnEl.hidden = issueCount === 0;
        warnEl.classList.toggle('active', currentIssueFilter);
        warnEl.innerText = '⚠ ' + summarizeRuleIssues(ruleIssues, '種').join(' ／ ');
    }


    // 分析パネルは絞り込み中も常に表示する（統率者カードだけ絞り込みに従う）
    if (masterCommander) {
        const cmdSection = document.createElement('div');
        cmdSection.innerHTML = '<div class="preview-section-title"><span>' + (showCommander ? '👑 統率者' : '📊 デッキ分析') + '</span></div>' +
            '<div class="commander-row">' +
            '<div id="commanderPreviewGrid"></div>' +
            // 分析はタブで切り替える。全部を縦に並べると、カード一覧が何画面も下になるため
            '<div class="analysis-area">' + analysisTabsHtml() +
            // 「すべて」のタブでは2列の格子に並べる。左は「何が何枚あり、どれくらい引けるか」、右は「マナが足りるか」。
            // ターン別の出せるマナは表が多く縦に長いので、いちばん下に横長に置き、グラフと表を横に並べる
            '<div class="analysis-layout" id="analysisLayout">' + analysisOverviewHtml() +
            // ブラケットの目安は短いので、いちばん上に横長に置く
            '<div id="bracketPanel" class="analysis-panel full">' +
            analysisTitleHtml('bracketPanel', '🏷️ ブラケットの目安', '', 'Game Changer の枚数などから、このデッキが入れる最低のブラケット（統率者戦のパワー帯）を見積もります') +
            '<div id="bracketBody" class="bracket-body"></div>' +
            '</div>' +
            '<div id="archetypeCheckerPanel" class="analysis-panel">' +
            analysisTitleHtml('archetypeCheckerPanel', '📊 アーキタイプ枠チェッカー', '<span id="archetypeTotalInfo"></span>') +
            '<div id="archetypeGrid" class="analysis-grid"></div>' +
            '</div>' +
            '<div id="manabaseCheckerPanel" class="analysis-panel">' +
            analysisTitleHtml('manabaseCheckerPanel', '🧪 マナベース適合チェッカー') +
            '<div id="manabaseGrid" class="analysis-grid"></div>' +
            '</div>' +
            '<div id="drawOddsPanel" class="analysis-panel">' +
            analysisTitleHtml('drawOddsPanel', '🎯 引ける確率', '<span class="odds-controls"><span class="odds-by-group" title="行の分け方">' +
            '<button type="button" class="odds-by-btn" data-by="role" onclick="setDrawOddsBy(\'role\')" title="役割の枠（土地・マナ加速・ドローなど）で分ける">枠ごと</button>' +
            '<button type="button" class="odds-by-btn" data-by="type" onclick="setDrawOddsBy(\'type\')" title="カードの種別（クリーチャー・インスタントなど）で分ける">種別ごと</button></span>' +
            '<select id="drawOddsAtLeast" class="odds-select" onchange="setDrawOddsAtLeast(this.value)" title="何枚以上引けている確率を出すか">' +
            '<option value="1">1枚以上</option><option value="2">2枚以上</option><option value="3">3枚以上</option></select></span>',
                '山札から、初手7枚と毎ターンの1枚で引ける確率です。マリガンや追加のドローは含めません') +
            '<div id="drawOddsTable" class="odds-table"></div>' +
            '<div id="drawOddsNote" class="odds-note"></div>' +
            '</div>' +
            '<div id="manaCurvePanel" class="analysis-panel">' +
            analysisTitleHtml('manaCurvePanel', '📈 マナカーブ（土地除く）') +
            '<div id="manaCurveBars"></div>' +
            '<div id="manaCurveNote"></div>' +
            '</div>' +
            '<div id="manaSimPanel" class="analysis-panel wide">' +
            analysisTitleHtml('manaSimPanel', '⚡ ターン別の出せるマナ', '<button type="button" class="info-btn" onclick="openManaSimInfo()" title="前提条件と補足を見る" aria-label="前提条件と補足を見る">?</button>',
                '初手7枚から20ターン目まで、土地を置きマナ加速を最優先で唱えた場合に、各ターンで出せるマナの平均です') +
            '<div class="sim-body"><div id="manaSimChart"></div><div id="manaSimNote"></div></div>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '</div>';
        scrollArea.appendChild(cmdSection);
        const cmdGrid = cmdSection.querySelector('#commanderPreviewGrid');
        if (showCommander) cmdGrid.appendChild(createCardWrapperElement(showCommander, false, issueTextOf(showCommander)));
        else cmdGrid.style.display = 'none';
        
        applyAnalysisTab();
        renderBracketChecker();
        renderArchetypeChecker();
        renderManabaseChecker(masterDeck);
        renderDrawOdds();
        renderManaCurve(manaCurve);
        renderManaSimChart();
    }

    const mainSection = document.createElement('div');
    const isFiltered = isDeckFiltered();
    updateDeckToolsRow();
    mainSection.innerHTML = '<div class="preview-section-title' + (isFiltered ? ' filtered' : '') + '"><span>メインデッキ (' + displayMainCards.length + '枚)</span>' +
        (isFiltered ? '<small>絞り込み中（' + displayMainCards.length + ' / ' + masterDeck.length + '枚）</small>' +
            '<button type="button" class="filter-clear-btn" onclick="clearDeckFilters()">✕ 絞り込みを解除</button>' : '') + '</div>' +
        '<div class="preview-grid" id="mainPreviewGrid"></div>';
    scrollArea.appendChild(mainSection);

    const mainGrid = mainSection.querySelector('#mainPreviewGrid');
    if (displayMainCards.length === 0) {
        mainGrid.innerHTML = '<span class="status-text">該当するカードはありません。</span>';
    } else {
        // どちらの表示も、左にカード、右に名前とマナ・コストだけのリストを並べる。
        // カードを見ながら、デッキ全体の中身と枚数をリストで追えるようにするため
        mainGrid.className = 'deck-split-view';
        const cardArea = document.createElement('div');
        if (currentViewMode === 'stacksplit') {
            // 「重ねる」: まとまりごとの列に、カードを名前の帯だけ見えるように重ねる。デッキ全体を一画面で見渡すため。
            // 並び順が「タイプ順」のときだけタイプごと、それ以外はマナ総量ごとの列にする
            cardArea.className = 'deck-stack-view';
            groupDeckCards(displayMainCards, currentSortMode === 'type' ? 'type' : 'cmc').forEach(group => {
                const col = document.createElement('div');
                col.className = 'deck-stack-col';
                col.innerHTML = '<div class="deck-stack-head"><span>' + escapeHtml(group.label) + '</span><b>' + group.cards.length + '</b></div>';
                // 列の中は、色マナ・シンボルの少ない順（色拘束の軽いカードが上）
                stackSameNameCards(sortByColoredSymbols(group.cards)).forEach(entry => {
                    const el = createCountedCardElement(entry, issueTextOf(entry.card));
                    attachStackHoverPreview(el, entry.card);
                    col.appendChild(el);
                });
                cardArea.appendChild(col);
            });
        } else {
            // 「並べる」: カード画像を並べる
            cardArea.className = 'preview-grid';
            stackSameNameCards(displayMainCards).forEach(entry => cardArea.appendChild(createCountedCardElement(entry, issueTextOf(entry.card))));
        }
        // 同じ名前のカード（基本土地など）は、カードもリストも 1 つにまとめて枚数を出す
        const listArea = document.createElement('div');
        listArea.className = 'deck-split-list';
        groupDeckCards(displayMainCards, currentSortMode).forEach(group => {
            const head = document.createElement('div');
            head.className = 'deck-list-head';
            head.innerHTML = '<span>' + escapeHtml(group.label) + '</span><b>' + group.cards.length + '</b>';
            listArea.appendChild(head);
            // まとまりの中は、マナ・コストの順（マナ総量 → 色）。並び順で「名前順」を選んだときだけ名前順のまま
            const ordered = currentSortMode === 'name' ? group.cards : sortByManaCost(group.cards);
            stackSameNameCards(ordered).forEach(entry => listArea.appendChild(createDeckRowElement(entry.card, issueTextOf(entry.card), entry.count)));
        });
        mainGrid.appendChild(cardArea);
        mainGrid.appendChild(listArea);
    }

    if (candidateDeck.length > 0) {
        const candidateSection = document.createElement('div');
        candidateSection.innerHTML = '<div class="preview-section-title candidate">' +
            '<span>📌 候補カード枠・検証用 (' + candidateDeck.length + '枚)</span>' +
            '<small>マナカーブやチェッカー、一人回しには含まれません</small>' +
            (sharedDeckViewActive ? '' : '<button type="button" class="candidate-suggest-btn" onclick="openCandidateSuggest()" title="候補カードそれぞれについて、メインのどのカードと入れ替えると数値が良くなるかを計算し、良い順に並べます">⭐ 入れ替えのおすすめ</button>') +
            '</div>' +
            '<div class="preview-grid" id="candidatePreviewGrid"></div>';
        scrollArea.appendChild(candidateSection);

        const candGrid = candidateSection.querySelector('#candidatePreviewGrid');
        candidateDeck.forEach(card => candGrid.appendChild(createCardWrapperElement(card, true)));
    }
    scrollArea.scrollTop = prevScrollTop;
    // カードを並べ終えてから枚数を数える
    updateViewerOpenButton();
}

// 同じ名前のカードをまとめた 1 枚（メインデッキ用）。2 枚以上なら「×枚数」の札を付ける
function createCountedCardElement(entry, issueText) {
    const el = createCardWrapperElement(entry.card, false, issueText);
    if (entry.count > 1) {
        const badge = document.createElement('span');
        badge.className = 'deck-stack-count';
        badge.innerText = '×' + entry.count;
        el.querySelector('.card-frame').appendChild(badge);
    }
    return el;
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
        badgesHtml += '<span class="role-icon-badge" style="background:rgba(240, 180, 41, 0.2); color:var(--act-yellow);" title="両面カード（裏面: ' + escapeHtml(safeCard.backFace.name) + '）">🔄</span>';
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
    let swapBtnHtml = isCandidate ? '<div class="card-mini-actions"><button class="mini-btn" style="background:var(--act-blue);" onclick="openSwapModal(\'' + escapedName + '\')">🔄 メインと入替</button></div>' : '';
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
        // 所持チェック中は、画像の上に印をかぶせる（拡大表示やボタンの代わりに、押すと印が切り替わる）
        // ふだんは、押せない小さな印だけを出す
        (ownedCheckMode ? ownedMarkHtml(safeCard.name) : ownedFlagHtml(safeCard.name)) +
        '</div>' +
        '<div class="card-tags-row">' +
        '<div class="card-icon-badges">' + badgesHtml + '</div>' +
        '</div>' +
        '<div class="card-name" title="' + escapeHtml(safeCard.name) + '">' + escapeHtml(safeCard.name) + '</div>';
    
    if (ownedCheckMode) attachOwnedMark(wrapper, safeCard.name);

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
    updateDeckTokensButton();
    updateDeckTutorsButton();
    const btn = document.getElementById('viewerOpenBtn');
    if (!btn) return;
    const count = collectBuilderViewerItems().length;
    btn.style.display = count > 0 ? '' : 'none';
    btn.innerText = '🔍 1枚ずつ見る (' + count + '枚)';
}
