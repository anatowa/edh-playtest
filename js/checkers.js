// デッキの診断表示。
// マナベース、アーキタイプ別の役割枚数、引ける確率、マナカーブ。

function renderManabaseChecker(allCards) {
    const panel = document.getElementById('manabaseCheckerPanel');
    const grid = document.getElementById('manabaseGrid');
    if (!panel || !grid) return;
    grid.innerHTML = '';

    if (!masterCommander) {
        panel.style.display = 'none';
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

    for (let c in colorLabels) {
        let cmdReq = cmdColors[c];
        let srcCount = sourceCounts[c];
        let symCount = symbolCounts[c];

        if (cmdReq === 0 && symCount === 0) continue;

        displayedCount++;
        let targetRecommended = 12;
        let isOk = srcCount >= targetRecommended;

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

    if (displayedCount === 0) panel.style.display = 'none';
    else panel.style.display = 'flex';
}

function renderArchetypeChecker() {
    const panel = document.getElementById('archetypeCheckerPanel');
    const grid = document.getElementById('archetypeGrid');
    if (!panel || !grid) return;
    grid.innerHTML = '';

    let counts = { land: 0, ramp: 0, draw: 0, removal_single: 0, removal_board: 0, wincon: 0, synergy: 0 };
    // 土地枠のうち、第1面が呪文の両面カードの枚数
    let spellLandCount = 0;
    
    if (masterCommander) {
        let cmd = createSafeCardObject(masterCommander);
        let cmdRoles = Array.isArray(cmd.roles) ? cmd.roles : [];
        cmdRoles.forEach(r => { if (counts[r] !== undefined) counts[r]++; });
    }
    (masterDeck || []).forEach(c => {
        let safeC = createSafeCardObject(c);
        let cRoles = Array.isArray(safeC.roles) ? safeC.roles : [];
        cRoles.forEach(r => { if (counts[r] !== undefined) counts[r]++; });
        if (cRoles.includes('land') && classifyCardType(safeC.typeLine) !== 'land') spellLandCount++;
    });

    let totalCards = (masterCommander ? 1 : 0) + (masterDeck || []).length;
    const infoEl = document.getElementById('archetypeTotalInfo');
    if (infoEl) infoEl.innerText = '自動推定 ― 🏷️タグで修正できます ／ 総枚数: ' + totalCards + '枚';

    for (let key in archetypeConfig) {
        let conf = archetypeConfig[key];
        let cnt = counts[key] || 0;
        let percent = Math.min(Math.round((cnt / conf.max) * 100), 100);

        let statusText = cnt < conf.min ? '不足' : (cnt > conf.max ? '多め' : '適正');
        let extraNote = (key === 'land' && spellLandCount > 0) ? ' <span class="archetype-note">うち両面 ' + spellLandCount + '</span>' : '';

        let item = document.createElement('div');
        item.className = 'archetype-item clickable' + (currentTagFilter === key ? ' active' : '');
        item.title = conf.label + ': ' + cnt + '枚（推奨 ' + conf.min + '〜' + conf.max + '枚・' + statusText + '）。クリックでこの枠のカードだけ表示';
        item.addEventListener('click', () => filterByTag(key));
        item.innerHTML = '<div class="archetype-item-top">' +
            '<span>' + roleMeta[key].icon + ' ' + conf.label + extraNote + '</span>' +
            '<span class="archetype-item-count">' + cnt + ' <span style="font-size:9px; color:#888;">(推奨：' + conf.min + '-' + conf.max + '枚)</span></span>' +
            '</div>' +
            '<div class="archetype-progress">' +
            '<div class="archetype-progress-fill" style="width: ' + percent + '%; background: ' + (cnt < conf.min ? 'var(--danger)' : (cnt > conf.max ? 'var(--warn)' : 'var(--success)')) + ';"></div>' +
            '</div>';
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

    const percent = (p) => (p >= 0.995 && p < 1 ? '99' : Math.round(p * 100)) + '%';
    let html = '<div class="odds-head label">' + (byType ? '種別' : '枠') + '（枚数）</div>' +
        DRAW_ODDS_TURNS.map(t => '<div class="odds-head">' + (t === 0 ? '初手' : t + 'T') + '</div>').join('');
    buildDrawOddsTable(deck, drawOddsAtLeast, drawOddsBy).forEach(row => {
        const label = byType ? DECK_GROUP_TYPE_LABELS[row.key] : archetypeConfig[row.key].label;
        const active = byType ? currentFilterType === row.key : currentTagFilter === row.key;
        const average = (7 * row.count / deck.length).toFixed(2);
        html += '<div class="odds-label' + (active ? ' active' : '') + '" onclick="' + (byType ? 'filterCardType' : 'filterByTag') + '(\'' + row.key + '\')" title="' + label + ' ' + row.count + '枚（初手7枚に平均 ' + average + '枚）。クリックでこの' + (byType ? '種別' : '枠') + 'のカードだけ表示">' +
            '<em>' + (byType ? '' : roleMeta[row.key].icon + ' ') + label + '</em><span>' + row.count + '</span></div>' +
            row.odds.map((p, i) => '<div class="odds-cell' + (p >= 0.8 ? ' high' : (p < 0.5 ? ' low' : '')) + '" title="' +
                (DRAW_ODDS_TURNS[i] === 0 ? '初手7枚' : DRAW_ODDS_TURNS[i] + 'ターン目まで（' + (7 + DRAW_ODDS_TURNS[i]) + '枚）') + 'に' + label + 'が' + drawOddsAtLeast + '枚以上ある確率">' + percent(p) + '</div>').join('');
    });
    table.innerHTML = html;

    // 初手の土地は、少なすぎても多すぎても困るので、ちょうどよい枚数に収まる確率を出す
    const note = document.getElementById('drawOddsNote');
    if (note) {
        const lands = deck.filter(c => Array.isArray(c.roles) && c.roles.includes('land')).length;
        // 小さい確率は丸めると 0% になって事故率が読めないので、10% 未満は小数1桁まで出す
        const fine = (p) => (p < 0.0995 ? (p * 100).toFixed(1) : Math.round(p * 100)) + '%';
        const dist = buildHitDistribution(deck.length, lands, 7);
        note.innerHTML = '<div class="odds-note-line">初手7枚の土地の枚数　2〜4枚: <b>' + percent(drawOdds(deck.length, lands, 7, 2, 4)) + '</b></div>' +
            '<div class="odds-dist">' + dist.map((p, i) => '<div class="odds-dist-col' + (i >= 2 && i <= 4 ? ' good' : '') + '" title="初手7枚に土地がちょうど' + i + '枚ある確率">' +
                '<span class="l">' + i + '枚</span><span class="v">' + fine(p) + '</span></div>').join('') + '</div>' +
            '<span>山札 ' + deck.length + '枚 ／ T はそのターンまで（毎ターン1枚引く）</span>';
    }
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
        const nonLands = (masterDeck || []).map(c => createSafeCardObject(c)).filter(c => classifyCardType(c.typeLine) !== 'land');
        const avg = nonLands.length ? nonLands.reduce((sum, c) => sum + (c.cmc || 0), 0) / nonLands.length : 0;
        const creatures = nonLands.filter(c => classifyCardType(c.typeLine) === 'creature').length;
        note.innerHTML = '<span class="curve-legend creature"></span>クリーチャー <b>' + creatures + '</b>　' +
            '<span class="curve-legend other"></span>それ以外 <b>' + (nonLands.length - creatures) + '</b>　平均 <b>' + avg.toFixed(2) + '</b>マナ';
    }
    panel.style.display = 'flex';
}
