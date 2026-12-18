// デッキの版。今のデッキのリストに名前を付けて残しておき、あとで今のリストと比べたり、その版に戻したりする。
// 適用したときにリストが大きく変わっていたら、変わる前のリストを自動で版に残す。
// 版は edh_deck_versions に、デッキの id ごとに新しい順で保存する（デッキ一覧 edh_decks_data の形式は変えない）。
// 版: { id, name, savedAt, list, candidate, tags: { カード名: { roles, manaSources } }, auto（自動で残した版なら true） }

const DECK_VERSIONS_KEY = 'edh_deck_versions';
// 版にはリストとタグしか入れないので1つ数 KB だが、際限なく増えないように上限を設ける
const DECK_VERSIONS_MAX = 20;
let deckVersionSelectedId = null;
let deckVersionDiffSeq = 0;

function loadAllDeckVersions() {
    try {
        const saved = JSON.parse(localStorage.getItem(DECK_VERSIONS_KEY) || '{}');
        return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch (e) {
        return {};
    }
}

function getDeckVersions(deckId) {
    const list = loadAllDeckVersions()[deckId];
    return Array.isArray(list) ? list.filter(v => v && typeof v === 'object' && v.id && typeof v.list === 'string') : [];
}

// 書けなかったら false（保存領域がいっぱいなど）
function storeDeckVersions(deckId, versions) {
    const all = loadAllDeckVersions();
    if (versions.length > 0) all[deckId] = versions;
    else delete all[deckId];
    try {
        localStorage.setItem(DECK_VERSIONS_KEY, JSON.stringify(all));
        return true;
    } catch (e) {
        showToast('版を保存できませんでした（ブラウザの保存領域がいっぱいです）', 'warn');
        return false;
    }
}

// デッキを削除したときに、そのデッキの版も消す
function removeDeckVersions(deckId) {
    if (getDeckVersions(deckId).length > 0) storeDeckVersions(deckId, []);
}

function openDeckVersions() {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は版を使えません', 'warn'); return; }
    if (!currentDeckId || !decksData[currentDeckId]) return;
    // 入力中のリストも「今」に含める（自動保存の待ち時間中でも食い違わないように）
    saveDecksToStorage();
    const versions = getDeckVersions(currentDeckId);
    if (!versions.some(v => v.id === deckVersionSelectedId)) deckVersionSelectedId = versions.length ? versions[0].id : null;
    renderDeckVersions();
    const modal = document.getElementById('deckVersionModal');
    if (modal) modal.classList.add('show');
}

function closeDeckVersions() {
    deckVersionDiffSeq++;
    const modal = document.getElementById('deckVersionModal');
    if (modal) modal.classList.remove('show');
}

function formatVersionDate(ms) {
    const d = new Date(ms || 0);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

async function saveDeckVersion() {
    if (sharedDeckViewActive || !currentDeckId || !decksData[currentDeckId]) return;
    saveDecksToStorage();
    const deck = decksData[currentDeckId];
    if (!String(deck.list || '').trim()) { showToast('デッキリストが空です', 'warn'); return; }
    const versions = getDeckVersions(currentDeckId);
    if (versions.length >= DECK_VERSIONS_MAX) {
        showToast('版は ' + DECK_VERSIONS_MAX + ' 個まで保存できます。いらない版を削除してください', 'warn');
        return;
    }
    const defaultName = formatVersionDate(Date.now()) + ' の版';
    const input = await uiPrompt('今のデッキを版として保存', 'あとで見分けるための名前（例: 調整前、土地を減らす前）', defaultName);
    if (input === null) return;
    const version = makeDeckVersion(deck, deck.list, deck.candidate, String(input).trim() || defaultName, false);
    if (!storeDeckVersions(currentDeckId, [version].concat(versions))) return;
    deckVersionSelectedId = version.id;
    renderDeckVersions();
    showToast('「' + version.name + '」を保存しました');
}

// 版を作る。タグは手で直していることがあるので、リストに入っているカードの分だけ一緒に残す
function makeDeckVersion(deck, list, candidate, name, auto) {
    const built = buildSavedDeckCards({ list: list, customCardData: deck.customCardData, rolesRuleVersion: deck.rolesRuleVersion }, getCardCache());
    const custom = deck.customCardData || {};
    const tags = {};
    (built.commander ? [built.commander] : []).concat(built.cards).forEach(c => {
        const saved = custom[c.name];
        if (tags[c.name] || !saved) return;
        tags[c.name] = { roles: Array.isArray(saved.roles) ? [...saved.roles] : undefined, manaSources: Array.isArray(saved.manaSources) ? [...saved.manaSources] : undefined };
    });
    const version = {
        id: 'v_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: name,
        savedAt: Date.now(),
        list: list,
        candidate: candidate || '',
        tags: tags
    };
    if (auto) version.auto = true;
    return version;
}

// -------------------------------------------------------------------------
// 版の自動保存
// -------------------------------------------------------------------------
// 最後に適用したリスト（デッキごと。このページを開いている間だけ覚える）
const deckAppliedLists = new Map();
// 一度にこの枚数以上（入れた・抜いたの多いほう）変わったら、変わる前のリストを残す
const DECK_VERSION_AUTO_THRESHOLD = 5;
// 自動で残す版はデッキごとにこの数まで。超えたら古い自動の版から消す（手で保存した版は消さない）
const DECK_VERSIONS_AUTO_MAX = 5;

// デッキを適用したときに呼ぶ。前に適用したリストから大きく変わっていたら、前のリストを版に残す
function noteAppliedDeckList(deckId, list, candidate) {
    if (sharedDeckViewActive || !deckId || !decksData[deckId]) return;
    const prev = deckAppliedLists.get(deckId);
    deckAppliedLists.set(deckId, { list: list, candidate: candidate });
    if (!prev || prev.list === list) return;
    const changed = deckListChangeCount(prev.list, list);
    if (changed < DECK_VERSION_AUTO_THRESHOLD) return;
    autoSaveDeckVersion(deckId, prev, changed);
}

function autoSaveDeckVersion(deckId, prev, changed) {
    const deck = decksData[deckId];
    let versions = getDeckVersions(deckId);
    // 同じリストの版がもうあれば残さない（版に戻して「元に戻す」を押したときなどに、同じ版が増えないように）
    if (versions.some(v => v.list === prev.list)) return;
    const autos = versions.filter(v => v.auto);
    if (autos.length >= DECK_VERSIONS_AUTO_MAX) {
        const oldest = autos[autos.length - 1];
        versions = versions.filter(v => v.id !== oldest.id);
    }
    if (versions.length >= DECK_VERSIONS_MAX) return;
    const name = '自動: ' + changed + '枚変わる前（' + formatVersionDate(Date.now()) + '）';
    if (!storeDeckVersions(deckId, [makeDeckVersion(deck, prev.list, prev.candidate, name, true)].concat(versions))) return;
    showToast('リストが ' + changed + '枚変わったので、変わる前のリストを版に残しました（「🕘 版」から比べたり戻したりできます）');
}

async function deleteDeckVersion(id) {
    const versions = getDeckVersions(currentDeckId);
    const v = versions.find(x => x.id === id);
    if (!v) return;
    const ok = await uiConfirm('版の削除', '版「' + v.name + '」を削除します。この操作は取り消せません。', '削除する', true);
    if (!ok) return;
    if (!storeDeckVersions(currentDeckId, versions.filter(x => x.id !== id))) return;
    if (deckVersionSelectedId === id) deckVersionSelectedId = null;
    const rest = getDeckVersions(currentDeckId);
    if (!deckVersionSelectedId && rest.length) deckVersionSelectedId = rest[0].id;
    renderDeckVersions();
    showToast('「' + v.name + '」を削除しました');
}

// 版のリストに戻す。今のリストは「元に戻す」で取り消せるようにする
async function restoreDeckVersion(id) {
    const v = getDeckVersions(currentDeckId).find(x => x.id === id);
    const deckInput = document.getElementById('deckInput');
    const candidateInput = document.getElementById('candidateInput');
    if (!v || !deckInput || !candidateInput) return;
    const ok = await uiConfirm('この版に戻す', '「' + v.name + '」のリスト（メインと候補）に戻します。戻したあとに出る「元に戻す」で、今のリストに戻せます。', '戻す');
    if (!ok) return;
    lastDeckEdit = { deckId: currentDeckId, deck: deckInput.value, candidate: candidateInput.value };
    // 版に残したタグは、今のデッキに設定が無いカードの分だけ戻す（今のタグは上書きしない）
    const deck = decksData[currentDeckId];
    if (deck) {
        if (!deck.customCardData) deck.customCardData = {};
        Object.keys(v.tags || {}).forEach(name => {
            if (deck.customCardData[name]) return;
            const t = v.tags[name] || {};
            deck.customCardData[name] = {};
            if (Array.isArray(t.roles)) deck.customCardData[name].roles = [...t.roles];
            if (Array.isArray(t.manaSources)) deck.customCardData[name].manaSources = [...t.manaSources];
        });
    }
    deckInput.value = v.list;
    candidateInput.value = v.candidate || '';
    closeDeckVersions();
    reloadDeckKeepingScroll();
    showDeckUndoBar('「' + v.name + '」に戻しました');
}

function selectDeckVersion(id) {
    deckVersionSelectedId = id;
    renderDeckVersions();
}

// 版のカード。版に残したタグを、今のデッキの設定に重ねて使う
function deckVersionCardsOf(v) {
    const deck = decksData[currentDeckId] || {};
    const custom = Object.assign({}, deck.customCardData || {});
    Object.keys(v.tags || {}).forEach(name => {
        const t = v.tags[name] || {};
        const merged = Object.assign({}, custom[name] || {});
        if (Array.isArray(t.roles)) merged.roles = t.roles;
        if (Array.isArray(t.manaSources)) merged.manaSources = t.manaSources;
        custom[name] = merged;
    });
    return buildSavedDeckCards({ list: v.list, customCardData: custom, rolesRuleVersion: deck.rolesRuleVersion }, getCardCache());
}

function deckVersionNowCards() {
    return buildSavedDeckCards(decksData[currentDeckId], getCardCache());
}

function renderDeckVersions() {
    const listEl = document.getElementById('deckVersionList');
    const sub = document.getElementById('deckVersionSub');
    if (!listEl) return;
    const versions = getDeckVersions(currentDeckId);
    const deck = decksData[currentDeckId];
    if (sub) sub.innerText = (deck ? deck.name : '') + ' ― ' + versions.length + ' / ' + DECK_VERSIONS_MAX + ' 個';
    if (versions.length === 0) {
        listEl.innerHTML = '<div class="ver-empty">まだ版がありません。<br>「📌 今のデッキを保存」で今のリストを残しておくと、調整したあとに比べたり戻したりできます。</div>';
    } else {
        const now = deckVersionNowCards();
        listEl.innerHTML = versions.map(v => {
            const built = deckVersionCardsOf(v);
            const diff = diffDeckCards((built.commander ? [built.commander] : []).concat(built.cards), (now.commander ? [now.commander] : []).concat(now.cards));
            const add = diff.added.reduce((n, x) => n + x.count, 0);
            const rem = diff.removed.reduce((n, x) => n + x.count, 0);
            const delta = add + rem === 0 ? '<span class="ver-same">今と同じ</span>'
                : '今と比べて <i class="ver-add">+' + add + '</i> <i class="ver-rem">−' + rem + '</i>';
            return '<div class="ver-item' + (v.id === deckVersionSelectedId ? ' active' : '') + '" data-id="' + escapeHtml(v.id) + '">' +
                '<button type="button" class="ver-main" title="今のリストと比べる">' +
                '<b>' + (v.auto ? '<span class="ver-auto" title="大きく変わる前のリストを自動で残した版です">自動</span>' : '') + escapeHtml(v.name.replace(/^自動: /, '')) + '</b>' +
                '<small>' + formatVersionDate(v.savedAt) + ' ・ ' + ((built.commander ? 1 : 0) + built.cards.length) + '枚</small>' +
                '<span class="ver-delta">' + delta + '</span></button>' +
                '<div class="ver-actions">' +
                '<button type="button" class="secondary-btn" data-act="restore" title="この版のリストに戻す（あとで取り消せます）">↩ 戻す</button>' +
                '<button type="button" class="icon-btn" data-act="delete" title="この版を削除">🗑️</button>' +
                '</div></div>';
        }).join('');
        listEl.querySelectorAll('.ver-item').forEach(item => {
            const id = item.dataset.id;
            item.querySelector('.ver-main').addEventListener('click', () => selectDeckVersion(id));
            item.querySelector('[data-act="restore"]').addEventListener('click', () => restoreDeckVersion(id));
            item.querySelector('[data-act="delete"]').addEventListener('click', () => deleteDeckVersion(id));
        });
    }
    renderDeckVersionDiff();
}

// 選んだ版と今のリストの違い。入れた・抜いたカードと、枠の枚数や引ける確率などの変化を出す
function renderDeckVersionDiff() {
    const box = document.getElementById('deckVersionDiff');
    if (!box) return;
    const seq = ++deckVersionDiffSeq;
    const v = getDeckVersions(currentDeckId).find(x => x.id === deckVersionSelectedId);
    if (!v) {
        box.innerHTML = '<div class="ver-empty">版を選ぶと、その版から今のリストまでの違いがここに出ます。</div>';
        return;
    }
    const before = deckVersionCardsOf(v);
    const now = deckVersionNowCards();
    const diff = diffDeckCards(before.cards, now.cards);
    const commanderChanged = (before.commander && before.commander.name) !== (now.commander && now.commander.name);
    let html = '<div class="ver-diff-head"><b>' + escapeHtml(v.name) + '</b><span class="arrow">→</span><b>今のリスト</b></div>';
    if (!commanderChanged && diff.added.length === 0 && diff.removed.length === 0) {
        box.innerHTML = html + '<div class="ver-empty">メインデッキは今のリストと同じです。</div>';
        return;
    }
    if (commanderChanged) {
        html += '<div class="ver-commander">👑 統率者: ' + escapeHtml(before.commander ? before.commander.name : 'なし') + ' → <b>' + escapeHtml(now.commander ? now.commander.name : 'なし') + '</b></div>';
    }
    const cardList = (items, cls) => items.length === 0 ? '<span class="ver-none">なし</span>'
        : items.map(x => '<span class="ver-card ' + cls + '">' + escapeHtml(x.name) + (x.count > 1 ? ' <small>×' + x.count + '</small>' : '') + '</span>').join('');
    const total = (items) => items.reduce((n, x) => n + x.count, 0);
    html += '<div class="ver-cards">' +
        '<div><div class="ver-cards-title add">➕ 入れたカード（' + total(diff.added) + '）</div>' + cardList(diff.added, 'add') + '</div>' +
        '<div><div class="ver-cards-title rem">➖ 抜いたカード（' + total(diff.removed) + '）</div>' + cardList(diff.removed, 'rem') + '</div>' +
        '</div>';

    const rows = buildSwapPreview(before.commander, before.cards, now.cards, now.commander);
    const gcList = getGameChangerList();
    let rowsHtml = '';
    if (gcList) {
        rowsHtml += compareRowHtml('🏷️ ブラケットの目安', estimateBracket(before.commander, before.cards, gcList).min, estimateBracket(now.commander, now.cards, gcList).min, 'bracket', '');
    }
    rowsHtml += compareRowHtml('枚数', (before.commander ? 1 : 0) + before.cards.length, (now.commander ? 1 : 0) + now.cards.length, 'count', '');
    rowsHtml += compareRowsHtml(rows);
    html += '<table class="swap-table ver-table"><thead><tr><th></th><th>この版</th><th></th><th>今</th></tr></thead><tbody>' + rowsHtml +
        '<tr class="swap-sim"><th colspan="4">ターン別の出せるマナを計算中…</th></tr></tbody></table>';
    box.innerHTML = html;

    setTimeout(() => {
        if (seq !== deckVersionDiffSeq) return;
        const simRow = box.querySelector('.swap-sim');
        if (simRow) simRow.outerHTML = compareSimRowsHtml(getManaSimResultFor(before.commander, before.cards), getManaSimResultFor(now.commander, now.cards));
    }, 30);
}
