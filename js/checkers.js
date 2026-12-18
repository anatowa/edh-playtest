// デッキの診断表示。
// ブラケットの目安、マナベース、アーキタイプ別の役割枚数、引ける確率、マナカーブ。
// パネルはタブで切り替えて見る（縦に全部並べるとカード一覧が遠くなるため）。「すべて」のタブでは全部を並べ、見出しのクリックで開閉できる。

// 開閉できる分析パネル。閉じたパネルは localStorage に覚えておき、描き直しや次に開いたときも閉じたままにする
const ANALYSIS_PANEL_IDS = ['bracketPanel', 'archetypeCheckerPanel', 'drawOddsPanel', 'manabaseCheckerPanel', 'manaCurvePanel', 'manaSimPanel'];
const ANALYSIS_COLLAPSED_KEY = 'edh_analysis_collapsed';
let analysisCollapsed = null;

// 分析のタブ。概要は各パネルの要点だけを並べる。all は全パネルを並べる
const ANALYSIS_TABS = [
    { key: 'overview', label: '概要', title: '各パネルの要点だけを並べます' },
    { key: 'roles', label: 'ブラケット・枠', title: 'ブラケットの目安と、アーキタイプ枠チェッカー' },
    { key: 'odds', label: '引ける確率', title: '枠や種別ごとの引ける確率と、初手の土地・キープの確率' },
    { key: 'mana', label: 'マナ', title: 'マナベース、マナカーブ、ターン別の出せるマナ' },
    { key: 'all', label: 'すべて', title: 'すべてのパネルを並べます（見出しのクリックで開閉できます）' }
];
// パネルがどのタブに入るか
const ANALYSIS_PANEL_TAB = {
    bracketPanel: 'roles', archetypeCheckerPanel: 'roles', drawOddsPanel: 'odds',
    manabaseCheckerPanel: 'mana', manaCurvePanel: 'mana', manaSimPanel: 'mana'
};
// 概要に並べる順と呼び名
const ANALYSIS_OVERVIEW_ROWS = [
    ['bracketPanel', '🏷️ ブラケット'], ['archetypeCheckerPanel', '📊 枠'], ['drawOddsPanel', '🎯 引ける確率'],
    ['manabaseCheckerPanel', '🧪 マナベース'], ['manaCurvePanel', '📈 マナカーブ'], ['manaSimPanel', '⚡ 出せるマナ']
];
const ANALYSIS_TAB_KEY = 'edh_analysis_tab';
let analysisTab = null;

function getAnalysisTab() {
    if (analysisTab) return analysisTab;
    let saved = '';
    try { saved = localStorage.getItem(ANALYSIS_TAB_KEY) || ''; } catch (e) { saved = ''; }
    analysisTab = ANALYSIS_TABS.some(t => t.key === saved) ? saved : 'overview';
    return analysisTab;
}

function setAnalysisTab(key) {
    if (!ANALYSIS_TABS.some(t => t.key === key)) return;
    analysisTab = key;
    try { localStorage.setItem(ANALYSIS_TAB_KEY, key); } catch (e) { /* 保存できなくても切り替えはできる */ }
    applyAnalysisTab();
}

function analysisTabsHtml() {
    return '<div class="analysis-tabs" id="analysisTabs" role="tablist" aria-label="分析の表示">' +
        ANALYSIS_TABS.map(t => '<button type="button" class="analysis-tab" role="tab" data-tab="' + t.key + '" title="' + t.title + '" onclick="setAnalysisTab(\'' + t.key + '\')">' + t.label + '</button>').join('') +
        '</div>';
}

// 概要の箱。行を押すと、そのパネルのあるタブに移る。中身は setAnalysisSummary が入れる
function analysisOverviewHtml() {
    return '<div id="analysisOverview" class="analysis-panel analysis-overview">' +
        ANALYSIS_OVERVIEW_ROWS.map(row => '<button type="button" class="overview-row" data-overview-for="' + row[0] + '" title="クリックで詳しく見る" onclick="setAnalysisTab(\'' + ANALYSIS_PANEL_TAB[row[0]] + '\')">' +
            '<b>' + row[1] + '</b><span></span><i>›</i></button>').join('') +
        '</div>';
}

function applyAnalysisTab() {
    const tab = getAnalysisTab();
    const layout = document.getElementById('analysisLayout');
    if (layout) layout.dataset.tab = tab;
    document.querySelectorAll('#analysisTabs .analysis-tab').forEach(btn => {
        const on = btn.dataset.tab === tab;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    applyAnalysisCollapse();
}

function getAnalysisCollapsed() {
    if (analysisCollapsed) return analysisCollapsed;
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(ANALYSIS_COLLAPSED_KEY) || '[]'); } catch (e) { saved = []; }
    analysisCollapsed = new Set((Array.isArray(saved) ? saved : []).filter(id => ANALYSIS_PANEL_IDS.includes(id)));
    return analysisCollapsed;
}

// パネルの見出し。クリックで開閉し、閉じているときは summary 欄に要点を出す
function analysisTitleHtml(panelId, labelHtml, extraHtml, labelTitle) {
    const call = 'toggleAnalysisPanel(event, \'' + panelId + '\')';
    return '<div class="analysis-title toggle" role="button" tabindex="0" aria-expanded="true" title="クリックで開閉" onclick="' + call + '" ' +
        'onkeydown="if (event.key === \'Enter\' || event.key === \' \') ' + call + '">' +
        '<span' + (labelTitle ? ' title="' + labelTitle + '"' : '') + '><i class="analysis-chevron"></i>' + labelHtml + '</span>' +
        '<i class="analysis-summary" data-summary-for="' + panelId + '"></i>' + (extraHtml || '') + '</div>';
}

function toggleAnalysisPanel(event, panelId) {
    // 開閉できるのは、全部を並べる「すべて」のタブだけ
    if (getAnalysisTab() !== 'all') return;
    // 見出しの中のボタンや選択欄の操作では開閉しない
    if (event && event.target && event.target.closest && event.target.closest('button, select, a')) return;
    if (event && event.type === 'keydown') event.preventDefault();
    const collapsed = getAnalysisCollapsed();
    if (collapsed.has(panelId)) collapsed.delete(panelId);
    else collapsed.add(panelId);
    try { localStorage.setItem(ANALYSIS_COLLAPSED_KEY, JSON.stringify([...collapsed])); } catch (e) { /* 保存できなくても開閉はできる */ }
    applyAnalysisCollapse();
}

function applyAnalysisCollapse() {
    const collapsed = getAnalysisCollapsed();
    // タブで1つずつ見ているときは、閉じたパネルも開いて見せる
    const canCollapse = getAnalysisTab() === 'all';
    ANALYSIS_PANEL_IDS.forEach(id => {
        const panel = document.getElementById(id);
        if (!panel) return;
        const closed = canCollapse && collapsed.has(id);
        panel.classList.toggle('collapsed', closed);
        const title = panel.querySelector('.analysis-title.toggle');
        if (!title) return;
        title.setAttribute('aria-expanded', closed ? 'false' : 'true');
        title.title = canCollapse ? 'クリックで開閉' : '';
        title.tabIndex = canCollapse ? 0 : -1;
    });
}

// 閉じたときに見出しの横に出す要点。概要のタブにも同じ文を出す。
// tone が 'warn' なら概要で目立たせる。text が空なら、概要の行ごと隠す（そのパネルが出ないデッキ）
function setAnalysisSummary(panelId, text, tone) {
    const el = document.querySelector('[data-summary-for="' + panelId + '"]');
    if (el) el.innerText = text;
    const row = document.querySelector('[data-overview-for="' + panelId + '"]');
    if (!row) return;
    row.hidden = !text;
    row.classList.toggle('warn', tone === 'warn');
    row.querySelector('span').innerText = text;
}

function renderManabaseChecker(allCards) {
    const panel = document.getElementById('manabaseCheckerPanel');
    const grid = document.getElementById('manabaseGrid');
    if (!panel || !grid) return;
    grid.innerHTML = '';

    if (!masterCommander) {
        panel.style.display = 'none';
        setAnalysisSummary('manabaseCheckerPanel', '');
        return;
    }

    let cmd = createSafeCardObject(masterCommander);
    let commanderManaCost = cmd.manaCost || '';
    let cmdColors = { w: 0, u: 0, b: 0, r: 0, g: 0 };
    let cmdMatches = commanderManaCost.toLowerCase().match(/\{([wubrgc])\}/g);
    if (cmdMatches) {
        cmdMatches.forEach(m => {
            let c = m.replace(/[\{\}]/g, '');
            if (cmdColors[c] !== undefined) cmdColors[c]++;
        });
    }

    let symbolCounts = { w: 0, u: 0, b: 0, r: 0, g: 0 };
    let sourceCounts = { w: 0, u: 0, b: 0, r: 0, g: 0 };
    let allDeckCards = [cmd, ...((allCards || []).map(c => createSafeCardObject(c)))];

    allDeckCards.forEach(c => {
        let safeC = createSafeCardObject(c);

        // カードのマナコスト文字列から各色シンボル数を集計
        let costStr = String(safeC.manaCost || '').toLowerCase();
        let symMatches = costStr.match(/\{[^}]+\}/g);
        if (symMatches) {
            symMatches.forEach(token => {
                ['w', 'u', 'b', 'r', 'g'].forEach(colorKey => {
                    // {u}, {2/u}, {u/p} などの色要素を含むシンボルをカウント
                    const re = new RegExp('(^|[^a-z])' + colorKey + '([^a-z]|$)');
                    if (re.test(token.replace(/[\{\}]/g, ''))) {
                        symbolCounts[colorKey]++;
                    }
                });
            });
        }

        // マナソース枚数の集計
        if (Array.isArray(safeC.manaSources)) {
            if (safeC.manaSources.includes('source_w')) sourceCounts.w++;
            if (safeC.manaSources.includes('source_u')) sourceCounts.u++;
            if (safeC.manaSources.includes('source_b')) sourceCounts.b++;
            if (safeC.manaSources.includes('source_r')) sourceCounts.r++;
            if (safeC.manaSources.includes('source_g')) sourceCounts.g++;
        }
    });

    const colorLabels = { w: '白 (W)', u: '青 (U)', b: '黒 (B)', r: '赤 (R)', g: '緑 (G)' };
    let displayedCount = 0;
    const shortColors = [];

    for (let c in colorLabels) {
        let cmdReq = cmdColors[c];
        let srcCount = sourceCounts[c];
        let symCount = symbolCounts[c];

        if (cmdReq === 0 && symCount === 0) continue;

        displayedCount++;
        let targetRecommended = 12;
        let isOk = srcCount >= targetRecommended;
        if (!isOk) shortColors.push(colorLabels[c].charAt(0));

        let item = document.createElement('div');
        item.className = 'manabase-item';
        item.innerHTML = '<div class="manabase-item-top">' +
            '<span style="font-weight:bold; color:#fff;">' + colorLabels[c] + '</span>' +
            '<span style="color: ' + (isOk ? 'var(--success)' : 'var(--danger)') + '; font-weight:bold;">' + (isOk ? '✅ 適正' : '⚠️ 要ソース') + '</span>' +
            '</div>' +
            '<div style="font-size:10.5px; color:var(--text-dim); line-height:1.4; margin-top:3px;">' +
            'シンボル: <b>' + symCount + '個</b> ／ ソース: <b>' + srcCount + '枚</b> <span style="color:#888;">(推奨:' + targetRecommended + '~)</span>' +
            '</div>';
        grid.appendChild(item);
    }

    setAnalysisSummary('manabaseCheckerPanel', shortColors.length ? '要ソース: ' + shortColors.join('・') : 'すべて適正', shortColors.length ? 'warn' : '');
    if (displayedCount === 0) {
        panel.style.display = 'none';
        setAnalysisSummary('manabaseCheckerPanel', '');
    }
    else panel.style.display = 'flex';
}

// 枠の枚数の状態ごとの色（不足は赤、多めはオレンジ、適正は緑）
const ARCHETYPE_STATUS_COLORS = { under: 'var(--danger)', over: 'var(--warn)', ok: 'var(--success)' };
const ARCHETYPE_STATUS_TEXTS = { under: '不足', over: '多め', ok: '適正' };

function renderArchetypeChecker() {
    const panel = document.getElementById('archetypeCheckerPanel');
    const grid = document.getElementById('archetypeGrid');
    if (!panel || !grid) return;
    grid.innerHTML = '';

    const counts = countDeckRoles(masterCommander, masterDeck);
    // 土地枠のうち、第1面が呪文の両面カードの枚数
    const spellLandCount = countRole((masterDeck || []).filter(c => classifyCardType(c.typeLine) !== 'land'), 'land');

    let totalCards = (masterCommander ? 1 : 0) + (masterDeck || []).length;
    const infoEl = document.getElementById('archetypeTotalInfo');
    if (infoEl) infoEl.innerText = '自動推定 ― 🏷️タグで修正できます ／ 総枚数: ' + totalCards + '枚';

    const statuses = Object.keys(archetypeConfig).map(key => archetypeStatus(counts[key] || 0, archetypeConfig[key]));
    // 要点には、どの枠が足りないか・多いかを名前で出す
    const namesOf = (want) => Object.keys(archetypeConfig).filter((key, i) => statuses[i] === want).map(key => archetypeConfig[key].label);
    const under = namesOf('under');
    const over = namesOf('over');
    setAnalysisSummary('archetypeCheckerPanel', under.length + over.length === 0 ? 'すべて適正'
        : [under.length ? '不足: ' + under.join('・') : '', over.length ? '多め: ' + over.join('・') : ''].filter(Boolean).join(' ／ '),
        under.length ? 'warn' : '');

    for (let key in archetypeConfig) {
        let conf = archetypeConfig[key];
        let cnt = counts[key] || 0;
        let percent = Math.min(Math.round((cnt / conf.max) * 100), 100);

        const status = archetypeStatus(cnt, conf);
        let extraNote = (key === 'land' && spellLandCount > 0) ? ' <span class="archetype-note">うち両面 ' + spellLandCount + '</span>' : '';

        let item = document.createElement('div');
        item.className = 'archetype-item clickable' + (currentTagFilter === key ? ' active' : '');
        item.title = conf.label + ': ' + cnt + '枚（推奨 ' + conf.min + '〜' + conf.max + '枚・' + ARCHETYPE_STATUS_TEXTS[status] + '）。クリックでこの枠のカードだけ表示';
        item.addEventListener('click', () => filterByTag(key));
        // 足りない枠には、その枠の定番カードを探すボタンを付ける（シナジー枠はデッキごとに違うので付けない）
        const findBtn = status === 'under' && ROLE_SEARCH_QUERIES[key] && !sharedDeckViewActive
            ? '<button type="button" class="archetype-find-btn" data-role="' + key + '" title="統率者の固有色に収まる' + conf.label + 'のカードを Scryfall で探して、候補カード枠やメインに入れられます">🔍 候補を探す</button>' : '';
        item.innerHTML = '<div class="archetype-item-top">' +
            '<span>' + roleMeta[key].icon + ' ' + conf.label + extraNote + '</span>' +
            '<span class="archetype-item-count">' + cnt + ' <span style="font-size:9px; color:#888;">(推奨：' + conf.min + '-' + conf.max + '枚)</span></span>' +
            '</div>' +
            '<div class="archetype-progress">' +
            '<div class="archetype-progress-fill" style="width: ' + percent + '%; background: ' + ARCHETYPE_STATUS_COLORS[status] + ';"></div>' +
            '</div>' + findBtn;
        const find = item.querySelector('.archetype-find-btn');
        if (find) find.addEventListener('click', (e) => { e.stopPropagation(); openRoleSearch(key); });
        grid.appendChild(item);
    }
    panel.style.display = 'flex';
}

// 「引ける確率」で、何枚以上引けている確率を出すか
let drawOddsAtLeast = 1;

// 「引ける確率」の行の分け方。'role' は枠ごと、'type' はカードの種別ごと
let drawOddsBy = 'role';

function setDrawOddsBy(value) {
    drawOddsBy = value === 'type' ? 'type' : 'role';
    renderDrawOdds();
}

function setDrawOddsAtLeast(value) {
    drawOddsAtLeast = Math.max(1, Math.min(3, parseInt(value, 10) || 1));
    renderDrawOdds();
}

// 枠ごと（または種別ごと）に、初手とターンごとの引ける確率を表にする。統率者は山札に無いので数えない
function renderDrawOdds() {
    const panel = document.getElementById('drawOddsPanel');
    const table = document.getElementById('drawOddsTable');
    if (!panel || !table) return;
    const deck = masterDeck || [];
    if (deck.length === 0) { panel.style.display = 'none'; return; }
    panel.style.display = 'flex';
    const select = document.getElementById('drawOddsAtLeast');
    if (select) select.value = String(drawOddsAtLeast);
    panel.querySelectorAll('.odds-by-btn').forEach(btn => { btn.classList.toggle('active', btn.dataset.by === drawOddsBy); });
    const byType = drawOddsBy === 'type';

    let html = '<div class="odds-head label">' + (byType ? '種別' : '枠') + '（枚数）</div>' +
        DRAW_ODDS_TURNS.map(t => '<div class="odds-head">' + (t === 0 ? '初手' : t + 'T') + '</div>').join('');
    buildDrawOddsTable(deck, drawOddsAtLeast, drawOddsBy).forEach(row => {
        const label = byType ? DECK_GROUP_TYPE_LABELS[row.key] : archetypeConfig[row.key].label;
        const active = byType ? currentFilterType === row.key : currentTagFilter === row.key;
        const average = (7 * row.count / deck.length).toFixed(2);
        html += '<div class="odds-label' + (active ? ' active' : '') + '" onclick="' + (byType ? 'filterCardType' : 'filterByTag') + '(\'' + row.key + '\')" title="' + label + ' ' + row.count + '枚（初手7枚に平均 ' + average + '枚）。クリックでこの' + (byType ? '種別' : '枠') + 'のカードだけ表示">' +
            '<em>' + (byType ? '' : roleMeta[row.key].icon + ' ') + label + '</em><span>' + row.count + '</span></div>' +
            row.odds.map((p, i) => '<div class="odds-cell' + (p >= 0.8 ? ' high' : (p < 0.5 ? ' low' : '')) + '" title="' +
                (DRAW_ODDS_TURNS[i] === 0 ? '初手7枚' : DRAW_ODDS_TURNS[i] + 'ターン目まで（' + (7 + DRAW_ODDS_TURNS[i]) + '枚）') + 'に' + label + 'が' + drawOddsAtLeast + '枚以上ある確率">' + percentText(p) + '</div>').join('');
    });
    table.innerHTML = html;

    // 初手の土地は、少なすぎても多すぎても困るので、ちょうどよい枚数に収まる確率を出す
    const note = document.getElementById('drawOddsNote');
    if (note) {
        const lands = countRole(deck, 'land');
        const dist = buildHitDistribution(deck.length, lands, 7);
        const keepConds = getKeepConditions();
        setAnalysisSummary('drawOddsPanel', '初手の土地 2〜4枚 ' + percentText(drawOdds(deck.length, lands, 7, 2, 4)) +
            (keepConds.length ? ' ／ キープできる初手 ' + percentText(buildKeepChances(deck, keepConds, colorIdentityMaskOf(masterCommander))[0].cumulative) : ''));
        note.innerHTML = '<div class="odds-note-line">初手7枚の土地の枚数　2〜4枚: <b>' + percentText(drawOdds(deck.length, lands, 7, 2, 4)) + '</b></div>' +
            '<div class="odds-dist">' + dist.map((p, i) => '<div class="odds-dist-col' + (i >= 2 && i <= 4 ? ' good' : '') + '" title="初手7枚に土地がちょうど' + i + '枚ある確率">' +
                '<span class="l">' + i + '枚</span><span class="v">' + finePercentText(p) + '</span></div>').join('') + '</div>' +
            keepOddsLineHtml(deck) +
            '<span>山札 ' + deck.length + '枚 ／ T はそのターンまで（毎ターン1枚引く）</span>';
    }
}

// キープの条件（初手7枚の小窓で変えられる）を満たす初手になる確率。条件を変えるボタンで初手7枚の小窓を開く
function keepOddsLineHtml(deck) {
    const conds = getKeepConditions();
    if (conds.length === 0) return '';
    const steps = buildKeepChances(deck, conds, colorIdentityMaskOf(masterCommander));
    return '<div class="odds-note-line keep-line">✋ キープの条件（' + escapeHtml(conds.map(keepConditionLabel).join('・')) + '）を満たす初手: <b>' + percentText(steps[0].cumulative) + '</b>' +
        '<span class="keep-line-sub">無料マリガンまでに ' + percentText(steps[1].cumulative) + '</span>' +
        '<button type="button" class="keep-line-btn" onclick="openOpeningHand()" title="初手7枚の小窓で、条件を変えたり、マリガンを含めた確率を見たりできます">条件を変える</button></div>';
}

function renderManaCurve(curve) {
    const panel = document.getElementById('manaCurvePanel');
    const barsContainer = document.getElementById('manaCurveBars');
    if (!panel || !barsContainer) return;
    barsContainer.innerHTML = '';

    const keys = ['0', '1', '2', '3', '4', '5', '6+'];
    const totalOf = (k) => curve[k].creature + curve[k].other;
    const maxCount = Math.max(...keys.map(totalOf), 1);

    keys.forEach(k => {
        const cnt = totalOf(k);
        // 棒の高さは枠の高さに対する割合で決める（枠が伸びれば棒も伸びる）。中をクリーチャーとそれ以外に分ける
        const heightPercent = Math.round((cnt / maxCount) * 100);
        const creaturePercent = cnt > 0 ? (curve[k].creature / cnt) * 100 : 0;

        const col = document.createElement('div');
        col.className = 'curve-bar-col' + (currentCmcFilter === k ? ' active' : '');
        col.title = 'マナ総量 ' + k + ': ' + cnt + '枚（クリーチャー ' + curve[k].creature + ' / それ以外 ' + curve[k].other + '）。クリックでこのマナ総量のカードだけ表示';
        col.addEventListener('click', () => filterByCmc(k));
        col.innerHTML = '<div class="curve-count">' + (cnt > 0 ? cnt : '') + '</div>' +
            '<div class="curve-bar-area"><div class="curve-bar" style="height: ' + heightPercent + '%;">' +
            '<div class="curve-seg other" style="height: ' + (100 - creaturePercent) + '%;"></div>' +
            '<div class="curve-seg creature" style="height: ' + creaturePercent + '%;"></div>' +
            '</div></div>' +
            '<div class="curve-label">' + k + '</div>';
        barsContainer.appendChild(col);
    });

    // 土地以外の枚数と平均マナ総量
    const note = document.getElementById('manaCurveNote');
    if (note) {
        const s = summarizeNonLands(masterDeck);
        setAnalysisSummary('manaCurvePanel', '平均 ' + s.averageCmc.toFixed(2) + 'マナ');
        note.innerHTML = '<span class="curve-legend creature"></span>クリーチャー <b>' + s.creatures + '</b>　' +
            '<span class="curve-legend other"></span>それ以外 <b>' + (s.count - s.creatures) + '</b>　平均 <b>' + s.averageCmc.toFixed(2) + '</b>マナ';
    }
    panel.style.display = 'flex';
}

// -------------------------------------------------------------------------
// ブラケットの目安
// -------------------------------------------------------------------------
// Game Changer の一覧は Scryfall の is:gamechanger から取り、localStorage に覚えておく（一覧は改定で変わるため、
// 1週間たったら取り直す）。1回の問い合わせで済み、デッキの内容は送らない
const GAME_CHANGER_LIST_KEY = 'edh_game_changers';
const GAME_CHANGER_LIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let gameChangerListMemo = null;
let gameChangerListLoading = false;
let gameChangerListFailed = false;

// 覚えている一覧。{ fetchedAt, cards: [{ name, oracleText, typeLine }] }。無ければ null
function getStoredGameChangerList() {
    if (gameChangerListMemo) return gameChangerListMemo;
    try {
        const saved = JSON.parse(localStorage.getItem(GAME_CHANGER_LIST_KEY) || 'null');
        // タイプが入っていない一覧は、ルール文だけで探すと別のカードを拾うので取り直す
        if (saved && Array.isArray(saved.cards) && saved.cards.length > 0 && saved.cards.every(c => c && typeof c.typeLine === 'string')) gameChangerListMemo = saved;
    } catch (e) { /* 壊れていたら取り直す */ }
    return gameChangerListMemo;
}

// 使える一覧（古くても使い、裏で取り直す）。まだ無ければ null
function getGameChangerList() {
    const stored = getStoredGameChangerList();
    if (!stored || Date.now() - (stored.fetchedAt || 0) > GAME_CHANGER_LIST_MAX_AGE_MS) refreshGameChangerList(false);
    return stored ? stored.cards : null;
}

async function refreshGameChangerList(force) {
    if (gameChangerListLoading || (gameChangerListFailed && !force)) return;
    gameChangerListLoading = true;
    gameChangerListFailed = false;
    const res = await scryfallSearch('is:gamechanger', { unique: 'cards' });
    gameChangerListLoading = false;
    if (!res.ok || res.data.length === 0) {
        gameChangerListFailed = true;
    } else {
        const cards = res.data.map(c => ({
            name: c.name,
            oracleText: c.oracle_text || (c.card_faces ? c.card_faces.map(f => f.oracle_text).join(' ') : ''),
            typeLine: c.type_line || (c.card_faces && c.card_faces[0] ? c.card_faces[0].type_line : '') || ''
        }));
        gameChangerListMemo = { fetchedAt: Date.now(), cards: cards };
        try { localStorage.setItem(GAME_CHANGER_LIST_KEY, JSON.stringify(gameChangerListMemo)); } catch (e) { /* 覚えられなくても今回は使える */ }
    }
    renderBracketChecker();
    if (isModalOpen('deckCompareModal')) renderDeckCompareTable();
    if (isModalOpen('deckVersionModal')) renderDeckVersionDiff();
}

function retryGameChangerList() {
    refreshGameChangerList(true);
    renderBracketChecker();
}

function renderBracketChecker() {
    const panel = document.getElementById('bracketPanel');
    const body = document.getElementById('bracketBody');
    if (!panel || !body) return;
    const r = estimateBracket(masterCommander, masterDeck, getGameChangerList());
    const label = bracketLabelOf(r.min);
    const name = r.min <= 2 ? COMMANDER_BRACKET_NAMES[1] + ' / ' + COMMANDER_BRACKET_NAMES[2] : COMMANDER_BRACKET_NAMES[r.min];
    setAnalysisSummary('bracketPanel', label + '（' + name + '）' + (r.listReady ? ' ／ Game Changer ' + r.gameChangers.length + '枚' : ' ／ Game Changer 未確認'));

    const namesHtml = (names) => '<span class="bracket-names">' + names.map(escapeHtml).join('、') + '</span>';
    let reasons = r.reasons.map(x => '<div class="bracket-reason"><span class="bracket-lv lv' + x.level + '">' + bracketLabelOf(x.level) + '</span>' +
        '<span>' + escapeHtml(x.text) + '：' + namesHtml(x.names) + '</span></div>').join('');
    if (r.extraTurns.length === 1) {
        reasons += '<div class="bracket-reason info"><span class="bracket-lv">参考</span><span>追加ターンのカード 1枚（1枚だけなら 3 以下でも入れられます）：' + namesHtml(r.extraTurns) + '</span></div>';
    }
    if (!reasons) reasons = '<div class="bracket-reason info"><span>Game Changer・大量の土地破壊・複数の追加ターンは見つかりませんでした</span></div>';

    const stored = getStoredGameChangerList();
    let listNote;
    if (r.listReady) {
        const d = new Date(stored.fetchedAt || Date.now());
        listNote = 'Game Changer の一覧: Scryfall（' + (d.getMonth() + 1) + '/' + d.getDate() + ' 取得・' + stored.cards.length + '枚）';
    } else if (gameChangerListFailed) {
        listNote = '<span class="bracket-warn">Game Changer の一覧を取得できませんでした</span> <button type="button" class="bracket-retry" onclick="retryGameChangerList()">もう一度取得</button>';
    } else {
        listNote = 'Game Changer の一覧を取得しています…';
    }
    const notes = ['2枚コンボと、デッキの狙いは判定していません（2枚コンボを入れるなら 4 以上）', BRACKET_RULES_DATE + 'の改定に基づく目安です', listNote];
    if (r.listReady && r.unknown > 0) notes.push('<span class="bracket-warn">ルール文が未取得のカード ' + r.unknown + '枚は判定できていません</span>');

    body.innerHTML = '<div class="bracket-badge lv' + r.min + '"><small>ブラケット</small><b>' + label + '</b><span>' + name + '</span></div>' +
        '<div class="bracket-detail"><div class="bracket-reasons">' + reasons + '</div>' +
        '<div class="bracket-note">' + notes.join(' ／ ') + '</div></div>';
    panel.style.display = 'flex';
}
