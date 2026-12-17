// デッキの比較。保存してある複数のデッキを、色分けした見出し・重ねたグラフ・項目ごとの表で見比べる。
// 開いていないデッキは、保存済みの設定とカード情報のキャッシュだけで組み立てる（比較のために Scryfall へ問い合わせない）。

const DECK_COMPARE_MAX = 6;
// デッキごとの色（見出し・グラフの線・表の列で同じ色を使い、どの値がどのデッキか迷わないようにする）。暗い背景で見分けやすいもの
const DECK_COMPARE_COLORS = ['#5b8cff', '#f0a23b', '#4fc38a', '#e06bd0', '#e5533d', '#3cc4d6'];
// 詳しく見る欄の引ける確率で並べるターン（DRAW_ODDS_TURNS の一部。列が多いと1デッキ分の幅に収まらない）
const DECK_COMPARE_ODDS_TURNS = [0, 2, 4, 6];
// 表に出すターン別の出せるマナ
const DECK_COMPARE_SIM_TURNS = [3, 5, 7, 10];
let deckCompareSelected = [];
// 比較中のデッキと、ターン別の出せるマナの結果（設定を切り替えたときに、計算し直さずに描き直すために持っておく）
let deckCompareDecks = [];
let deckCompareSims = [];
// 引ける確率の行の分け方（'role' は枠ごと、'type' は種別ごと）、何枚以上で数えるか、表に出すターン。全デッキで共通にする
let deckCompareOddsBy = 'role';
let deckCompareOddsAtLeast = 1;
let deckCompareOddsTurn = 4;
// 描き直したら、前の描画で始めたターン別の出せるマナの計算は反映しない
let deckCompareRenderSeq = 0;

// 上部の「デッキ比較」ボタンは、比べる相手のデッキが無い（2つ未満）ときと共有デッキの表示中は押せなくする
function updateDeckCompareButton() {
    const btn = document.getElementById('deckCompareTabBtn');
    if (!btn) return;
    const count = Object.keys(decksData || {}).length;
    btn.disabled = sharedDeckViewActive || count < 2;
    btn.title = sharedDeckViewActive ? '共有デッキの表示中は比較できません' :
        (count < 2 ? 'デッキが2つ以上あると比較できます' : '保存してあるデッキを並べて比較します');
}

function openDeckCompare() {
    if (sharedDeckViewActive) { showToast('共有デッキの表示中は比較できません', 'warn'); return; }
    closeDeckLibrary();
    const ids = Object.keys(decksData);
    deckCompareSelected = deckCompareSelected.filter(id => decksData[id]);
    if (deckCompareSelected.length === 0) {
        // 初めて開いたときは、今のデッキとほかのデッキを合わせて3つまで選んでおく
        deckCompareSelected = [currentDeckId].concat(ids.filter(id => id !== currentDeckId)).filter(id => decksData[id]).slice(0, 3);
    }
    const modal = document.getElementById('deckCompareModal');
    if (modal) modal.classList.add('show');
    renderDeckCompare();
}

function closeDeckCompare() {
    deckCompareRenderSeq++;
    const modal = document.getElementById('deckCompareModal');
    if (modal) modal.classList.remove('show');
}

function toggleDeckCompareDeck(id) {
    const idx = deckCompareSelected.indexOf(id);
    if (idx !== -1) deckCompareSelected.splice(idx, 1);
    else if (deckCompareSelected.length >= DECK_COMPARE_MAX) { showToast('比較できるのは ' + DECK_COMPARE_MAX + ' 個までです', 'warn'); return; }
    else deckCompareSelected.push(id);
    renderDeckCompare();
}

function setDeckCompareOddsBy(value) {
    deckCompareOddsBy = value === 'type' ? 'type' : 'role';
    renderDeckCompareOdds();
}

function setDeckCompareOddsAtLeast(value) {
    deckCompareOddsAtLeast = Math.max(1, Math.min(3, parseInt(value, 10) || 1));
    renderDeckCompareOdds();
}

function setDeckCompareOddsTurn(value) {
    const turn = parseInt(value, 10);
    deckCompareOddsTurn = DRAW_ODDS_TURNS.includes(turn) ? turn : 4;
    renderDeckCompareOdds();
}

// 引ける確率の設定が変わったときに、表と詳しく見る欄の引ける確率だけを描き直す（ターン別の出せるマナは計算し直さない）
function renderDeckCompareOdds() {
    syncDeckCompareControls();
    if (deckCompareDecks.length === 0) return;
    const tables = deckCompareOddsTables(deckCompareDecks);
    document.querySelectorAll('#deckCompareGrid [data-odds]').forEach(cell => {
        const i = parseInt(cell.getAttribute('data-odds'), 10);
        if (deckCompareDecks[i]) cell.innerHTML = deckCompareOddsHtml(deckCompareDecks[i], tables[i]);
    });
    renderDeckCompareTable();
}

// 上の帯の引ける確率の切り替えを、今の設定に合わせる
function syncDeckCompareControls() {
    document.querySelectorAll('#deckCompareOddsBy .odds-by-btn').forEach(btn => { btn.classList.toggle('active', btn.dataset.by === deckCompareOddsBy); });
    const atLeast = document.getElementById('deckCompareOddsAtLeast');
    if (atLeast) atLeast.value = String(deckCompareOddsAtLeast);
    const turn = document.getElementById('deckCompareOddsTurn');
    if (turn) turn.value = String(deckCompareOddsTurn);
}

// 各デッキの引ける確率の表。行をデッキ同士でそろえる（あるデッキにだけ「その他」があれば、ほかのデッキにも 0枚の行を足す）
function deckCompareOddsTables(decks) {
    const tables = decks.map(d => buildDrawOddsTable(d.cards, deckCompareOddsAtLeast, deckCompareOddsBy));
    const keys = [];
    tables.forEach(t => t.forEach(row => { if (!keys.includes(row.key)) keys.push(row.key); }));
    return tables.map(t => keys.map(key => t.find(row => row.key === key) || { key: key, count: 0, odds: DRAW_ODDS_TURNS.map(() => 0) }));
}

// 比較の見出しから、そのデッキを開く
function openDeckFromCompare(id) {
    closeDeckCompare();
    if (!decksData[id] || id === currentDeckId) return;
    const selector = document.getElementById('deckSelector');
    if (!selector) return;
    selector.value = id;
    switchSelectedDeck();
}

// 今開いているデッキは、画面に読み込んだ内容（適用前の入力は含まない）を使う
function deckCompareCardsOf(id) {
    if (id === currentDeckId && masterCommander) return { commander: masterCommander, cards: masterDeck || [] };
    return buildSavedDeckCards(decksData[id], getCardCache());
}

function deckCompareColorOf(i) {
    return DECK_COMPARE_COLORS[i % DECK_COMPARE_COLORS.length];
}

function renderDeckCompare() {
    const picker = document.getElementById('deckComparePicker');
    const body = document.getElementById('deckCompareBody');
    const empty = document.getElementById('deckCompareEmpty');
    if (!picker || !body) return;
    const seq = ++deckCompareRenderSeq;

    picker.innerHTML = '';
    Object.keys(decksData).forEach(id => {
        const pos = deckCompareSelected.indexOf(id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cmp-pick' + (pos !== -1 ? ' active' : '');
        if (pos !== -1) btn.style.setProperty('--deck-color', deckCompareColorOf(pos));
        btn.innerHTML = (pos !== -1 ? '<i class="cmp-dot"></i>' : '') + escapeHtml(decksData[id].name);
        btn.addEventListener('click', () => toggleDeckCompareDeck(id));
        picker.appendChild(btn);
    });
    syncDeckCompareControls();
    const sub = document.getElementById('deckCompareSub');
    if (sub) sub.innerText = deckCompareSelected.length + ' 個を比較中（最大 ' + DECK_COMPARE_MAX + ' 個）';

    const decks = deckCompareSelected.filter(id => decksData[id]).map((id, i) => {
        const built = deckCompareCardsOf(id);
        return { id: id, name: decksData[id].name, color: deckCompareColorOf(i), commander: built.commander, cards: built.cards, curve: buildManaCurve(built.cards) };
    });
    deckCompareDecks = decks;
    deckCompareSims = decks.map(() => null);
    body.hidden = decks.length === 0;
    if (empty) empty.hidden = decks.length > 0;
    if (decks.length === 0) return;

    const head = document.getElementById('deckCompareDecks');
    if (head) {
        head.innerHTML = decks.map(deckCompareCardHtml).join('');
        head.querySelectorAll('[data-open-deck]').forEach(btn => {
            btn.addEventListener('click', () => openDeckFromCompare(btn.getAttribute('data-open-deck')));
        });
    }
    renderDeckCompareCurveChart();
    renderDeckCompareSimChart();
    renderDeckCompareTable();
    renderDeckCompareDetails();

    // ターン別の出せるマナは1デッキずつ計算し、そのつど画面に返す（まとめて計算すると画面が固まるため）
    const step = (i) => {
        if (seq !== deckCompareRenderSeq || i >= decks.length) return;
        deckCompareSims[i] = getManaSimResultFor(decks[i].commander, decks[i].cards);
        renderDeckCompareSimChart();
        renderDeckCompareTable();
        setTimeout(() => step(i + 1), 0);
    };
    setTimeout(() => step(0), 0);
}

// 見出し: 色の帯、統率者の小さな画像、デッキ名、統率者名、固有色、枚数、注意
function deckCompareCardHtml(d) {
    const cmd = d.commander;
    const total = (cmd ? 1 : 0) + d.cards.length;
    const colors = cmd && hasCardData(cmd) ? cardColorIdentity(cmd) : null;
    const colorsHtml = colors === null ? '' : (colors.length ? colors : ['C']).map(c => '<i class="ms ms-' + c.toLowerCase() + ' ms-cost"></i>').join('');
    const unknown = d.cards.filter(c => !hasCardData(c)).length + (cmd && !hasCardData(cmd) ? 1 : 0);
    const issues = findDeckRuleIssues(cmd, d.cards);
    const warn = [
        issues.banned.length ? '禁止カード ' + issues.banned.length : '',
        issues.notLegal.length ? '使用不可 ' + issues.notLegal.length : '',
        issues.offColor.length ? '固有色外 ' + issues.offColor.length : '',
        issues.duplicates.length ? '同名が複数 ' + issues.duplicates.length : '',
        unknown > 0 ? 'カード情報が未取得 ' + unknown + '枚（デッキを開くと取得します）' : ''
    ].filter(Boolean).join(' ／ ');
    return '<div class="cmp-deck" style="--deck-color:' + d.color + ';">' +
        '<div class="cmp-deck-art">' + (cmd && cmd.imageUrl ? '<img src="' + escapeHtml(cmd.imageUrl) + '" alt="' + escapeHtml(cmd.name) + '" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
        '<div class="cmp-deck-body">' +
        '<b class="cmp-deck-name" title="' + escapeHtml(d.name) + '"><i class="cmp-dot"></i>' + escapeHtml(d.name) + (d.id === currentDeckId ? ' <small>表示中</small>' : '') + '</b>' +
        '<span class="cmp-deck-commander" title="' + escapeHtml(cmd ? cmd.name : '') + '">' + escapeHtml(cmd ? cmd.name : '（統率者なし）') + '</span>' +
        '<span class="cmp-meta"><span class="deck-tile-colors">' + colorsHtml + '</span>' +
        '<span class="deck-tile-count' + (total === 100 ? ' ok' : '') + '">' + total + ' / 100枚</span>' +
        (d.id === currentDeckId ? '' : '<button type="button" class="cmp-open" data-open-deck="' + escapeHtml(d.id) + '">開く</button>') + '</span>' +
        (warn ? '<span class="cmp-warn">⚠ ' + escapeHtml(warn) + '</span>' : '') +
        '</div></div>';
}

// グラフの下に置く凡例（デッキの色と名前）
function deckCompareLegendHtml(extra) {
    return '<div class="cmp-legend">' + deckCompareDecks.map((d, i) =>
        '<span style="--deck-color:' + d.color + ';"><i class="cmp-dot"></i>' + escapeHtml(d.name) + (extra ? extra(i) : '') + '</span>').join('') + '</div>';
}

// ターン別の出せるマナを1枚のグラフに重ねる
function renderDeckCompareSimChart() {
    const box = document.getElementById('deckCompareSimChart');
    if (!box) return;
    const W = 560, H = 210, L = 26, R = 10, T = 8, B = 20;
    const turns = MANA_SIM_TURNS;
    const done = deckCompareSims.filter(r => r && !r.reason);
    const maxY = Math.ceil(Math.max(turns, ...done.map(r => Math.max(...r.averages))) / 5) * 5;
    const x = (k) => L + (W - L - R) * (k / (turns - 1));
    const y = (v) => T + (H - T - B) * (1 - v / maxY);
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="ターン別の出せるマナの平均（デッキごと）">';
    for (let v = 0; v <= maxY; v += 5) {
        svg += '<line class="ms-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/>' +
            '<text class="ms-axis" x="' + (L - 4) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v + '</text>';
    }
    [1, 3, 5, 7, 10, 15, 20].filter(tn => tn <= turns).forEach(tn => {
        svg += '<text class="ms-axis" x="' + x(tn - 1).toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle">' + tn + '</text>';
    });
    svg += '<line class="ms-ref" x1="' + x(0).toFixed(1) + '" y1="' + y(1).toFixed(1) + '" x2="' + x(turns - 1).toFixed(1) + '" y2="' + y(turns).toFixed(1) + '"/>';
    deckCompareSims.forEach((r, i) => {
        if (!r || r.reason) return;
        const color = deckCompareDecks[i].color;
        svg += '<polyline class="cmp-sim-line" style="stroke:' + color + ';" points="' + r.averages.map((v, k) => x(k).toFixed(1) + ',' + y(v).toFixed(1)).join(' ') + '">' +
            '<title>' + escapeHtml(deckCompareDecks[i].name) + '</title></polyline>';
        r.averages.forEach((v, k) => {
            svg += '<circle class="cmp-sim-dot" style="stroke:' + color + ';" cx="' + x(k).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="2">' +
                '<title>' + escapeHtml(deckCompareDecks[i].name) + ' ' + (k + 1) + 'ターン目: 平均 ' + v.toFixed(2) + ' マナ</title></circle>';
        });
    });
    svg += '</svg>';
    const pending = deckCompareSims.filter(r => r === null).length;
    box.innerHTML = svg + deckCompareLegendHtml(i => {
        const r = deckCompareSims[i];
        if (r === null) return ' <small>計算中…</small>';
        if (r.reason) return ' <small class="cmp-na" title="' + escapeHtml(r.reason) + '">計算できません</small>';
        return '';
    }) + (pending === 0 ? '<div class="cmp-chart-note">点線は毎ターン土地を1枚置いた場合。点にカーソルを置くと値が出ます</div>' : '');
}

// マナカーブを、マナ総量ごとにデッキの棒を横に並べた1枚のグラフにする
function renderDeckCompareCurveChart() {
    const box = document.getElementById('deckCompareCurveChart');
    if (!box) return;
    const keys = ['0', '1', '2', '3', '4', '5', '6+'];
    const W = 560, H = 210, L = 26, R = 10, T = 14, B = 20;
    const totalOf = (curve, k) => curve[k].creature + curve[k].other;
    const max = Math.max(1, ...deckCompareDecks.map(d => Math.max(...keys.map(k => totalOf(d.curve, k)))));
    const step = max <= 10 ? 2 : (max <= 25 ? 5 : 10);
    const maxY = Math.ceil(max / step) * step;
    const y = (v) => T + (H - T - B) * (1 - v / maxY);
    const groupW = (W - L - R) / keys.length;
    const n = deckCompareDecks.length;
    const barW = Math.min(18, (groupW - 8) / n);
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="マナカーブ（デッキごと）">';
    for (let v = 0; v <= maxY; v += step) {
        svg += '<line class="ms-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/>' +
            '<text class="ms-axis" x="' + (L - 4) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v + '</text>';
    }
    keys.forEach((k, g) => {
        const center = L + groupW * (g + 0.5);
        svg += '<text class="ms-axis" x="' + center.toFixed(1) + '" y="' + (H - 5) + '" text-anchor="middle">' + k + '</text>';
        deckCompareDecks.forEach((d, i) => {
            const cnt = totalOf(d.curve, k);
            const bx = center - (barW * n) / 2 + barW * i;
            svg += '<rect x="' + (bx + 1).toFixed(1) + '" y="' + y(cnt).toFixed(1) + '" width="' + Math.max(1, barW - 2).toFixed(1) + '" height="' + Math.max(0, y(0) - y(cnt)).toFixed(1) + '" rx="2" style="fill:' + d.color + ';">' +
                '<title>' + escapeHtml(d.name) + ' マナ総量 ' + k + ': ' + cnt + '枚（クリーチャー ' + d.curve[k].creature + '）</title></rect>';
        });
    });
    svg += '</svg>';
    box.innerHTML = svg + deckCompareLegendHtml() + '<div class="cmp-chart-note">棒にカーソルを置くと枚数が出ます</div>';
}

// 項目ごとの比較表。行が項目、列がデッキ。良し悪しのある行は、いちばん良い値を緑、いちばん悪い値を赤にする
function renderDeckCompareTable() {
    const table = document.getElementById('deckCompareTable');
    if (!table) return;
    const decks = deckCompareDecks;
    const percent = (p) => (p >= 0.995 && p < 1 ? 99 : Math.round(p * 100));
    const rows = [];
    const section = (label) => rows.push({ section: label });
    // better: 'high'（大きいほど良い）/ 'low'（小さいほど良い）/ なし。range があれば推奨の範囲に入っているかで色を付ける
    const add = (label, values, opts) => rows.push(Object.assign({ label: label, values: values }, opts || {}));

    section('基本');
    add('枚数', decks.map(d => ({ v: (d.commander ? 1 : 0) + d.cards.length, text: ((d.commander ? 1 : 0) + d.cards.length) + '枚' })));

    section('アーキタイプ枠（推奨の範囲）');
    Object.keys(archetypeConfig).forEach(key => {
        const conf = archetypeConfig[key];
        add(roleMeta[key].icon + ' ' + conf.label + ' <small>' + conf.min + '-' + conf.max + '</small>', decks.map(d => {
            const cnt = (d.commander ? [d.commander] : []).concat(d.cards).filter(c => Array.isArray(c.roles) && c.roles.includes(key)).length;
            return { v: cnt, text: String(cnt) };
        }), { range: conf });
    });

    const turnIdx = DRAW_ODDS_TURNS.indexOf(deckCompareOddsTurn);
    const turnLabel = deckCompareOddsTurn === 0 ? '初手7枚' : deckCompareOddsTurn + 'ターン目まで';
    section('引ける確率（' + turnLabel + '・' + deckCompareOddsAtLeast + '枚以上）');
    const tables = deckCompareOddsTables(decks);
    (tables[0] || []).forEach((row, r) => {
        const label = deckCompareOddsBy === 'type' ? DECK_GROUP_TYPE_LABELS[row.key] : roleMeta[row.key].icon + ' ' + archetypeConfig[row.key].label;
        add(label, tables.map(t => ({ v: percent(t[r].odds[turnIdx]), text: percent(t[r].odds[turnIdx]) + '%', sub: t[r].count + '枚' })), { better: 'high' });
    });

    section('初手7枚の土地');
    const landDist = decks.map(d => buildHitDistribution(d.cards.length, d.cards.filter(c => Array.isArray(c.roles) && c.roles.includes('land')).length, 7));
    add('2〜4枚（ちょうどよい）', landDist.map(dist => { const p = percent(dist.slice(2, 5).reduce((a, b) => a + b, 0)); return { v: p, text: p + '%' }; }), { better: 'high' });
    add('0〜1枚（少なすぎ）', landDist.map(dist => { const p = percent((dist[0] || 0) + (dist[1] || 0)); return { v: p, text: p + '%' }; }), { better: 'low' });
    add('5枚以上（多すぎ）', landDist.map(dist => { const p = percent(dist.slice(5).reduce((a, b) => a + b, 0)); return { v: p, text: p + '%' }; }), { better: 'low' });

    section('マナカーブ（土地除く）');
    const nonLandsOf = (d) => d.cards.filter(c => classifyCardType(c.typeLine) !== 'land');
    add('平均マナ総量', decks.map(d => {
        const list = nonLandsOf(d);
        const avg = list.length ? list.reduce((sum, c) => sum + (c.cmc || 0), 0) / list.length : 0;
        return { v: Math.round(avg * 100) / 100, text: avg.toFixed(2) };
    }));
    add('クリーチャー', decks.map(d => { const n = nonLandsOf(d).filter(c => classifyCardType(c.typeLine) === 'creature').length; return { v: n, text: n + '枚' }; }));
    add('マナ総量 2 以下', decks.map(d => { const n = nonLandsOf(d).filter(c => (c.cmc || 0) <= 2).length; return { v: n, text: n + '枚' }; }));
    add('マナ総量 6 以上', decks.map(d => { const n = nonLandsOf(d).filter(c => (c.cmc || 0) >= 6).length; return { v: n, text: n + '枚' }; }));

    section('ターン別の出せるマナ（平均）');
    DECK_COMPARE_SIM_TURNS.forEach(tn => {
        add(tn + 'ターン目', deckCompareSims.map(r => {
            if (r === null) return { v: null, text: '…' };
            if (r.reason) return { v: null, text: '―', title: r.reason };
            const v = Math.round(r.averages[tn - 1] * 10) / 10;
            return { v: v, text: v.toFixed(1) };
        }), { better: 'high' });
    });

    let html = '<thead><tr><th></th>' + decks.map(d => '<th style="--deck-color:' + d.color + ';"><i class="cmp-dot"></i>' + escapeHtml(d.name) + '</th>').join('') + '</tr></thead><tbody>';
    rows.forEach(row => {
        if (row.section) {
            html += '<tr class="cmp-sec"><th colspan="' + (decks.length + 1) + '">' + escapeHtml(row.section) + '</th></tr>';
            return;
        }
        // 2デッキのときは赤を付けない（片方が緑ならもう片方は必ず赤になり、どの行も赤だらけになるため）
        const marks = row.better ? markBestValues(row.values.map(c => c.v), row.better).map(m => (m === 'worst' && decks.length < 3 ? '' : m)) : row.values.map(() => '');
        html += '<tr><th>' + row.label + '</th>' + row.values.map((c, i) => {
            let cls = marks[i];
            if (row.range && typeof c.v === 'number') cls = c.v < row.range.min ? 'under' : (c.v > row.range.max ? 'over' : 'ok');
            return '<td class="' + cls + '"' + (c.title ? ' title="' + escapeHtml(c.title) + '"' : '') + '>' + escapeHtml(c.text) + (c.sub ? '<small>' + escapeHtml(c.sub) + '</small>' : '') + '</td>';
        }).join('') + '</tr>';
    });
    table.innerHTML = html + '</tbody>';
}

// 詳しく見る欄: デッキごとの列に、枠の棒・引ける確率（複数のターン）・マナカーブを並べる
function renderDeckCompareDetails() {
    const grid = document.getElementById('deckCompareGrid');
    if (!grid) return;
    const decks = deckCompareDecks;
    const curveMax = Math.max(1, ...decks.map(d => Math.max(...Object.keys(d.curve).map(k => d.curve[k].creature + d.curve[k].other))));
    const oddsTables = deckCompareOddsTables(decks);
    grid.innerHTML = '';
    grid.style.gridTemplateRows = 'repeat(4, auto)';
    decks.forEach((d, i) => {
        ['<b class="cmp-col-name" style="--deck-color:' + d.color + ';"><i class="cmp-dot"></i>' + escapeHtml(d.name) + '</b>',
            deckCompareArchetypeHtml(d), deckCompareOddsHtml(d, oddsTables[i]), deckCompareCurveHtml(d, d.curve, curveMax)
        ].forEach((html, row) => {
            const cell = document.createElement('div');
            cell.className = 'cmp-cell' + (row === 0 ? ' name' : '');
            if (row === 0) cell.style.setProperty('--deck-color', d.color);
            if (row === 2) cell.setAttribute('data-odds', String(i));
            cell.innerHTML = html;
            grid.appendChild(cell);
        });
    });
}

function deckCompareArchetypeHtml(d) {
    const counts = {};
    Object.keys(archetypeConfig).forEach(k => { counts[k] = 0; });
    (d.commander ? [d.commander] : []).concat(d.cards).forEach(c => {
        (Array.isArray(c.roles) ? c.roles : []).forEach(r => { if (counts[r] !== undefined) counts[r]++; });
    });
    let html = '<div class="cmp-title">📊 アーキタイプ枠</div>';
    Object.keys(archetypeConfig).forEach(key => {
        const conf = archetypeConfig[key];
        const cnt = counts[key];
        const color = cnt < conf.min ? 'var(--danger)' : (cnt > conf.max ? 'var(--warn)' : 'var(--success)');
        html += '<div class="cmp-arch-row" title="' + conf.label + ': ' + cnt + '枚（推奨 ' + conf.min + '〜' + conf.max + '枚）">' +
            '<span class="l">' + roleMeta[key].icon + ' ' + conf.label + '</span>' +
            '<span class="bar"><i style="width:' + Math.min(100, Math.round(cnt / conf.max * 100)) + '%; background:' + color + ';"></i></span>' +
            '<b style="color:' + color + ';">' + cnt + '</b><span class="rec">' + conf.min + '-' + conf.max + '</span></div>';
    });
    return html;
}

function deckCompareOddsHtml(d, rows) {
    const deck = d.cards;
    const byType = deckCompareOddsBy === 'type';
    const percent = (p) => (p >= 0.995 && p < 1 ? '99' : Math.round(p * 100)) + '%';
    const cols = DECK_COMPARE_ODDS_TURNS.map(t => DRAW_ODDS_TURNS.indexOf(t));
    let html = '<div class="cmp-title">🎯 引ける確率（' + (byType ? '種別ごと・' : '') + deckCompareOddsAtLeast + '枚以上）</div><div class="cmp-odds">' +
        '<span class="h"></span>' + DECK_COMPARE_ODDS_TURNS.map(t => '<span class="h">' + (t === 0 ? '初手' : t + 'T') + '</span>').join('');
    rows.forEach(row => {
        const label = byType ? DECK_GROUP_TYPE_LABELS[row.key] : archetypeConfig[row.key].label;
        html += '<span class="l" title="' + label + ' ' + row.count + '枚"><em>' + (byType ? '' : roleMeta[row.key].icon + ' ') + label + '</em><b>' + row.count + '</b></span>' +
            cols.map(i => {
                const p = row.odds[i];
                return '<span class="v' + (p >= 0.8 ? ' high' : (p < 0.5 ? ' low' : '')) + '">' + percent(p) + '</span>';
            }).join('');
    });
    html += '</div>';
    // 初手の土地: ちょうどよい枚数と、少なすぎて事故になる確率
    const lands = deck.filter(c => Array.isArray(c.roles) && c.roles.includes('land')).length;
    const dist = buildHitDistribution(deck.length, lands, 7);
    const fine = (p) => (p < 0.0995 ? (p * 100).toFixed(1) : Math.round(p * 100)) + '%';
    html += '<div class="cmp-land">初手の土地 2〜4枚 <b>' + percent(dist.slice(2, 5).reduce((a, b) => a + b, 0)) + '</b>' +
        '　0〜1枚 <b class="bad">' + fine((dist[0] || 0) + (dist[1] || 0)) + '</b></div>';
    return html;
}

function deckCompareCurveHtml(d, curve, curveMax) {
    const keys = ['0', '1', '2', '3', '4', '5', '6+'];
    let html = '<div class="cmp-title">📈 マナカーブ（土地除く）</div><div class="cmp-curve">';
    keys.forEach(k => {
        const cnt = curve[k].creature + curve[k].other;
        const creaturePercent = cnt > 0 ? curve[k].creature / cnt * 100 : 0;
        html += '<div class="cmp-curve-col" title="マナ総量 ' + k + ': ' + cnt + '枚（クリーチャー ' + curve[k].creature + '）">' +
            '<span class="n">' + (cnt || '') + '</span>' +
            '<span class="area"><span class="bar" style="height:' + Math.round(cnt / curveMax * 100) + '%;">' +
            '<i class="other" style="height:' + (100 - creaturePercent) + '%;"></i><i class="creature" style="height:' + creaturePercent + '%;"></i></span></span>' +
            '<span class="k">' + k + '</span></div>';
    });
    const nonLands = d.cards.filter(c => classifyCardType(c.typeLine) !== 'land');
    const avg = nonLands.length ? nonLands.reduce((sum, c) => sum + (c.cmc || 0), 0) / nonLands.length : 0;
    const creatures = nonLands.filter(c => classifyCardType(c.typeLine) === 'creature').length;
    html += '</div><div class="cmp-curve-note"><span class="curve-legend creature"></span>クリーチャー <b>' + creatures + '</b>　' +
        '<span class="curve-legend other"></span>それ以外 <b>' + (nonLands.length - creatures) + '</b>　平均 <b>' + avg.toFixed(2) + '</b></div>';
    return html;
}
