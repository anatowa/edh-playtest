// 全データのバックアップと復元。
// デッキ（リスト・候補・カードごとのタグ）、デッキの版、キープの条件などの設定、カード情報のキャッシュを1つのファイルに書き出し、
// 別のブラウザや PC で読み込めるようにする。復元は「足す」だけで、今あるデッキは消さない・書き換えない。

function exportBackup() {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中はバックアップできません', 'warn'); return; }
    // 入力中のリストも入るように、先に保存する
    saveDecksToStorage();
    const stored = {};
    BACKUP_KEYS.forEach(key => { try { stored[key] = localStorage.getItem(key); } catch (e) { stored[key] = null; } });
    const backup = buildBackupObject(stored, Date.now());
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const fileName = 'edh-backup-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('全データを「' + fileName + '」に書き出しました（デッキ ' + Object.keys(decksData).length + '個）');
}

function importBackupFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        event.target.value = '';
        restoreBackupText(String(e.target.result || ''), file.name);
    };
    reader.readAsText(file);
}

async function restoreBackupText(text, fileName) {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は復元できません', 'warn'); return; }
    const parsed = parseBackupText(text);
    if (!parsed.ok) { showToast(parsed.error, 'warn'); return; }
    const data = parsed.data;
    saveDecksToStorage();
    const merged = mergeBackupDecks(decksData, data.edh_decks_data);
    const fileDecks = Object.keys(merged.idMap).length;
    if (fileDecks === 0) { showToast('バックアップにデッキが入っていません', 'warn'); return; }
    const when = parsed.savedAt ? formatVersionDate(parsed.savedAt) + ' に書き出した' : '';
    const ok = await uiConfirm('全データの復元',
        '「' + fileName + '」（' + when + 'バックアップ・デッキ ' + fileDecks + '個）を読み込みます。\n\n' +
        '・今あるデッキは消えません。バックアップにだけあるデッキ ' + merged.added + '個を足します' +
        (merged.same > 0 ? '（' + merged.same + '個は今と同じなので足しません）' : '') + '\n' +
        '・同じデッキで内容が違うものは「（復元）」と付けて別に足します\n' +
        '・デッキの版とカード情報は、今無いものだけ足します\n' +
        '・キープの条件などの設定は、バックアップの内容に置き換わります', '復元する');
    if (!ok) return;

    decksData = merged.decks;
    persistDecksData();
    const versions = mergeBackupVersions(loadAllDeckVersions(), data.edh_deck_versions, merged.idMap, DECK_VERSIONS_MAX);
    const cache = mergeBackupCardCache(getCardCache(), data.edh_card_data_cache_v1);
    try {
        localStorage.setItem(DECK_VERSIONS_KEY, JSON.stringify(versions.versions));
        if (Array.isArray(data.edh_keep_conditions)) localStorage.setItem(KEEP_CONDITIONS_KEY, JSON.stringify(normalizeKeepConditions(data.edh_keep_conditions)));
        if (Array.isArray(data.edh_analysis_collapsed)) localStorage.setItem(ANALYSIS_COLLAPSED_KEY, JSON.stringify(data.edh_analysis_collapsed.filter(id => ANALYSIS_PANEL_IDS.includes(id))));
        if (ANALYSIS_TABS.some(t => t.key === data.edh_analysis_tab)) localStorage.setItem(ANALYSIS_TAB_KEY, data.edh_analysis_tab);
    } catch (e) {
        showToast('一部を保存できませんでした（ブラウザの保存領域がいっぱいです）', 'warn');
    }
    saveCardCache(cache.cache);
    // 覚えている設定を捨てて、読み直させる
    keepConditions = null;
    analysisCollapsed = null;
    analysisTab = null;
    if (data.edh_card_search_mode === 'name' || data.edh_card_search_mode === 'text') setCardSearchMode(data.edh_card_search_mode);

    updateDeckSelectorOptions(currentDeckId);
    loadDeckData({ silent: true });
    showToast('復元しました: デッキ ' + merged.added + '個、版 ' + versions.added + '個、カード情報 ' + cache.added + '枚を足しました');
}
